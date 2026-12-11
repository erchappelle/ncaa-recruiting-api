/**
 * stats.ncaa.org adapter: team list, roster and season-to-date stats for one sport.
 *
 * Parsers read tables by header name, not column position, so a reordered or added
 * column does not break them. URL patterns are kept in one place (URLS) so a site
 * change is a one-line fix. Verify them against live pages before a full run.
 */
import { parseHTML } from "linkedom";
import { get } from "./http";

const BASE = "https://stats.ncaa.org";
export const SPORT = process.env.NCAA_SPORT_CODE ?? "MBA"; // men's baseball

export const URLS = {
  teamList: (year: number, div: number) =>
    `${BASE}/team/inst_team_list?academic_year=${year}&conf_id=-1&division=${div}&sport_code=${SPORT}`,
  roster: (teamId: string) => `${BASE}/teams/${teamId}/roster`,
  seasonStats: (teamId: string) => `${BASE}/teams/${teamId}/season_to_date_stats`,
};

/** A season is final once its year is in the past; final pages are cached forever. */
const ttlFor = (year: number) => (year < currentSpringYear() ? null : 24 * 60 * 60 * 1000);
function currentSpringYear(): number {
  const d = new Date();
  return d.getMonth() >= 6 ? d.getFullYear() + 1 : d.getFullYear();
}

export type Table = { headers: string[]; rows: string[][]; links: (string | null)[] };

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const key = (s: string) => norm(s).toLowerCase().replace(/[^a-z0-9%/]+/g, "");

export function tables(html: string): Table[] {
  const { document } = parseHTML(html);
  return [...document.querySelectorAll("table")].map((t) => {
    const headRow = t.querySelector("thead tr") ?? t.querySelector("tr");
    const headers = headRow ? [...headRow.querySelectorAll("th,td")].map((c) => norm(c.textContent ?? "")) : [];
    const bodyRows = [...t.querySelectorAll("tbody tr")].filter((r) => r !== headRow);
    const rows = bodyRows.map((r) => [...r.querySelectorAll("td,th")].map((c) => norm(c.textContent ?? "")));
    const links = bodyRows.map((r) => r.querySelector("a[href]")?.getAttribute("href") ?? null);
    return { headers, rows, links };
  });
}

/** Find the column index for the first header alias that matches. */
export function col(headers: string[], ...aliases: string[]): number {
  const ks = headers.map(key);
  for (const a of aliases) {
    const i = ks.indexOf(key(a));
    if (i >= 0) return i;
  }
  return -1;
}

export type Team = { teamId: string; name: string; conference: string };

export async function teamList(year: number, div: number): Promise<Team[]> {
  const html = await get(URLS.teamList(year, div), ttlFor(year));
  const { document } = parseHTML(html);
  const out: Team[] = [];
  for (const a of document.querySelectorAll('a[href*="/teams/"]')) {
    const m = a.getAttribute("href")?.match(/\/teams\/(\d+)/);
    if (!m) continue;
    const row = a.closest("tr");
    const cells = row ? [...row.querySelectorAll("td")].map((c) => norm(c.textContent ?? "")) : [];
    out.push({ teamId: m[1], name: norm(a.textContent ?? ""), conference: cells[1] ?? "" });
  }
  return [...new Map(out.map((t) => [t.teamId, t])).values()];
}

export type RosterRow = {
  name: string;
  number: string;
  cls: string;
  pos: string;
  gp: number;
  gs: number;
  hometown: string;
  highSchool: string;
  playerId: string | null;
};

const num = (s: string | undefined) => {
  const n = Number(String(s ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

export async function roster(teamId: string, year: number): Promise<RosterRow[]> {
  return parseRoster(await get(URLS.roster(teamId), ttlFor(year)));
}

export function parseRoster(html: string): RosterRow[] {
  const t = tables(html).find((x) => col(x.headers, "Name", "Player") >= 0 && col(x.headers, "Class", "Yr", "Year") >= 0);
  if (!t) return [];
  const h = t.headers;
  const ci = {
    name: col(h, "Name", "Player"),
    no: col(h, "Jersey", "#", "No"),
    cls: col(h, "Class", "Yr", "Year"),
    pos: col(h, "Position", "Pos"),
    gp: col(h, "GP", "G"),
    gs: col(h, "GS"),
    home: col(h, "Hometown"),
    hs: col(h, "High School", "HighSchool", "Last School"),
  };
  return t.rows.map((r, i) => ({
    name: r[ci.name] ?? "",
    number: ci.no >= 0 ? r[ci.no] : "",
    cls: ci.cls >= 0 ? r[ci.cls] : "",
    pos: ci.pos >= 0 ? r[ci.pos] : "",
    gp: num(r[ci.gp]),
    gs: num(r[ci.gs]),
    hometown: ci.home >= 0 ? r[ci.home] : "",
    highSchool: ci.hs >= 0 ? r[ci.hs] : "",
    playerId: t.links[i]?.match(/players\/(\d+)/)?.[1] ?? null,
  })).filter((r) => r.name && !/^totals?$/i.test(r.name));
}

export type StatRow = Record<string, string> & { name: string };

/**
 * Season-to-date hitting and pitching tables. The page links to its other stat
 * categories; those links are discovered from the page rather than hard-coded.
 */
export async function seasonStats(teamId: string, year: number): Promise<{ hitting: StatRow[]; pitching: StatRow[] }> {
  const ttl = ttlFor(year);
  const first = await get(URLS.seasonStats(teamId), ttl);
  const pages: Record<string, string> = { first };
  const { document } = parseHTML(first);
  for (const a of document.querySelectorAll("a[href]")) {
    const txt = norm(a.textContent ?? "").toLowerCase();
    const href = a.getAttribute("href") ?? "";
    if (/(pitching|hitting|batting)/.test(txt) && /season_to_date_stats|year_stat_category_id/.test(href)) {
      const url = href.startsWith("http") ? href : BASE + href;
      if (!(txt in pages)) pages[txt] = await get(url, ttl);
    }
  }
  return parseStatTables(Object.values(pages));
}

export function parseStatTables(htmls: string[]): { hitting: StatRow[]; pitching: StatRow[] } {
  const all = htmls.flatMap(tables);
  const toRows = (t: Table): StatRow[] =>
    t.rows
      .map((r) => Object.fromEntries(t.headers.map((h, i) => [h, r[i] ?? ""])) as StatRow)
      .map((o) => ({ ...o, name: o.Player ?? o.Name ?? "" }))
      .filter((o) => o.name && !/^(totals?|opponent)/i.test(o.name));
  const hit = all.find((t) => col(t.headers, "AB") >= 0 && col(t.headers, "IP") < 0);
  const pit = all.find((t) => col(t.headers, "IP") >= 0);
  return { hitting: hit ? toRows(hit) : [], pitching: pit ? toRows(pit) : [] };
}
