/**
 * Polite, persistent HTTP layer for batch collection.
 *
 * - One global queue: never more than one upstream request at a time.
 * - Minimum gap between requests (default 3 s) plus random jitter (default 0-1.5 s).
 * - Retries with exponential backoff on 202 (bot challenge), 429 and 5xx; honors Retry-After.
 * - Circuit breaker: after 5 consecutive failures, pauses 10 minutes before trying again.
 * - SQLite cache on disk: a finished season is fetched once and never again (ttlMs = null).
 * - Stops cleanly if a site serves its terms / verification gate instead of data. It never
 *   tries to get past that gate; a person must accept the terms in a browser and supply the
 *   session cookie through NCAA_STATS_COOKIE.
 */
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const CACHE_PATH = process.env.NCAA_CACHE_DB ?? "cache/ncaa-cache.sqlite";
mkdirSync(dirname(CACHE_PATH), { recursive: true });
const db = new Database(CACHE_PATH, { create: true });
db.run(
  "CREATE TABLE IF NOT EXISTS http_cache (url TEXT PRIMARY KEY, status INTEGER, body TEXT, fetched_at INTEGER)",
);

const MIN_GAP_MS = Number(process.env.NCAA_MIN_GAP_MS ?? 3000);
const JITTER_MS = Number(process.env.NCAA_JITTER_MS ?? 1500);
const MAX_TRIES = Number(process.env.NCAA_MAX_TRIES ?? 5);
const UA =
  process.env.NCAA_USER_AGENT ??
  "RecruitingResearch/1.0 (licensed NCAA statistics use; contact: set NCAA_USER_AGENT)";

export const counters = { hits: 0, fetched: 0, retries: 0, failures: 0, gated: 0 };

export class GateError extends Error {}
export class HttpError extends Error {
  constructor(public status: number, public url: string) {
    super(`HTTP ${status} for ${url}`);
  }
}

let last = 0;
let queue: Promise<void> = Promise.resolve();
let consecutiveFailures = 0;

function nextSlot(): Promise<void> {
  queue = queue.then(async () => {
    if (consecutiveFailures >= 5) {
      console.warn("[http] 5 failures in a row; pausing 10 minutes");
      await Bun.sleep(10 * 60 * 1000);
      consecutiveFailures = 0;
    }
    const wait = last + MIN_GAP_MS + Math.random() * JITTER_MS - Date.now();
    if (wait > 0) await Bun.sleep(wait);
    last = Date.now();
  });
  return queue;
}

const GATE_PATTERNS = [/stats_terms/i, /Continue to NCAA Statistics/i, /verify you are human/i, /Access Denied[\s\S]{0,400}edgesuite/i];

function cookieFor(url: string): Record<string, string> {
  if (url.includes("stats.ncaa.org") && process.env.NCAA_STATS_COOKIE) {
    return { cookie: process.env.NCAA_STATS_COOKIE };
  }
  return {};
}

export function cached(url: string): string | null {
  const row = db.query("SELECT body FROM http_cache WHERE url = ?").get(url) as
    | { body: string }
    | null;
  return row?.body ?? null;
}

/**
 * GET a URL as text through the queue and cache.
 * ttlMs: null = keep forever (finished seasons); a number = refetch when older than that.
 */
export async function get(url: string, ttlMs: number | null = null): Promise<string> {
  const row = db.query("SELECT body, fetched_at FROM http_cache WHERE url = ?").get(url) as
    | { body: string; fetched_at: number }
    | null;
  if (row && (ttlMs === null || Date.now() - row.fetched_at < ttlMs)) {
    counters.hits++;
    return row.body;
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    await nextSlot();
    try {
      const res = await fetch(url, {
        headers: { "user-agent": UA, accept: "text/html,application/json", ...cookieFor(url) },
        redirect: "follow",
      });
      if (res.status === 200) {
        const body = await res.text();
        if (GATE_PATTERNS.some((p) => p.test(res.url) || p.test(body.slice(0, 5000)))) {
          counters.gated++;
          throw new GateError(
            `Terms / verification page served for ${url}. Accept the terms in a browser and set NCAA_STATS_COOKIE.`,
          );
        }
        db.query(
          "INSERT OR REPLACE INTO http_cache (url, status, body, fetched_at) VALUES (?, ?, ?, ?)",
        ).run(url, 200, body, Date.now());
        counters.fetched++;
        consecutiveFailures = 0;
        return body;
      }
      if ([202, 429, 500, 502, 503, 504].includes(res.status)) {
        const ra = Number(res.headers.get("retry-after"));
        const backoff = Math.min(120_000, 5000 * 2 ** attempt) + (Number.isFinite(ra) ? ra * 1000 : 0);
        counters.retries++;
        consecutiveFailures++;
        await Bun.sleep(backoff);
        lastErr = new HttpError(res.status, url);
        continue;
      }
      consecutiveFailures++;
      if (res.status === 403) {
        counters.gated++;
        throw new GateError(`403 blocked by the site's edge protection for ${url}. Do not retry from this host.`);
      }
      throw new HttpError(res.status, url);
    } catch (e) {
      if (e instanceof GateError || e instanceof HttpError) {
        if (e instanceof GateError || ![202, 429, 500, 502, 503, 504].includes((e as HttpError).status)) {
          counters.failures++;
          throw e;
        }
      }
      lastErr = e;
      counters.retries++;
      consecutiveFailures++;
      await Bun.sleep(Math.min(120_000, 5000 * 2 ** attempt));
    }
  }
  counters.failures++;
  throw lastErr;
}

export async function getJson<T = unknown>(url: string, ttlMs: number | null = null): Promise<T> {
  return JSON.parse(await get(url, ttlMs)) as T;
}

/** Drop-in replacement for fetch() inside the API routes: same queue and cache, short TTL. */
export async function politeFetch(url: string, ttlMs = 30 * 60 * 1000): Promise<Response> {
  try {
    const body = await get(url, ttlMs);
    return new Response(body, { status: 200 });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 502;
    return new Response(String(e), { status });
  }
}
