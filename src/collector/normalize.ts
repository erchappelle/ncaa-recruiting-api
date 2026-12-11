/**
 * One player-season record, shared by the NJCAA, NAIA and NCAA collectors, so a
 * single analysis runs across levels. Field names match the JUCO pilot output.
 */
import type { RosterRow, StatRow } from "./stats-ncaa";

export type PlayerSeason = {
  level: "NCAA" | "NAIA" | "NJCAA";
  division: string;
  season: string; // spring year, e.g. "2026"
  schoolId: string;
  school: string;
  conference: string;
  name: string;
  nameKey: string;
  cls: "Fr" | "So" | "Jr" | "Sr" | "Gr" | "?";
  redshirt: boolean;
  pos: string;
  gp: number;
  gs: number;
  pa: number;
  ab: number;
  bb: number;
  hbp: number;
  sf: number;
  sh: number;
  ip: number; // decimal innings (5.2 -> 5.667)
  app: number;
  gsPitch: number;
  hometown: string;
  lastSchool: string; // previous college or high school when the source lists it
  source: string;
};

export function nameKey(n: string): string {
  let s = n.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
  const m = s.match(/^([^,]+),\s*(.+)$/); // "Last, First" -> "First Last"
  if (m) s = `${m[2]} ${m[1]}`;
  return s.toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\.?$/, "").replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
}

export function parseClass(c: string): { cls: PlayerSeason["cls"]; redshirt: boolean } {
  const s = (c ?? "").toLowerCase().replace(/[.\-\s]/g, "");
  const redshirt = /^r(s)?(fr|so|jr|sr)|redshirt/.test(s);
  const b = s.replace(/^(rs|r)(?=(fr|so|jr|sr))/, "").replace("redshirt", "");
  const cls: PlayerSeason["cls"] = /^(fr|fresh)/.test(b) ? "Fr" : /^(so|soph)/.test(b) ? "So" : /^(jr|jun)/.test(b) ? "Jr" : /^(sr|sen)/.test(b) ? "Sr" : /^(gr|grad|5th)/.test(b) ? "Gr" : "?";
  return { cls, redshirt };
}

export const ipToDecimal = (x: string | number | undefined) => {
  const [a, b] = String(x ?? "0").split(".");
  return Number(a || 0) + Number(b || 0) / 3;
};
const n = (x: string | undefined) => {
  const v = Number(String(x ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(v) ? v : 0;
};
const pick = (o: Record<string, string> | undefined, ...ks: string[]) => {
  if (!o) return undefined;
  for (const k of ks) if (k in o && o[k] !== "") return o[k];
  return undefined;
};

export function mergeNcaa(args: {
  division: string;
  season: string;
  schoolId: string;
  school: string;
  conference: string;
  roster: RosterRow[];
  hitting: StatRow[];
  pitching: StatRow[];
}): PlayerSeason[] {
  const H = new Map(args.hitting.map((r) => [nameKey(r.name), r]));
  const P = new Map(args.pitching.map((r) => [nameKey(r.name), r]));
  const keys = new Set([...args.roster.map((r) => nameKey(r.name)), ...H.keys(), ...P.keys()]);
  const R = new Map(args.roster.map((r) => [nameKey(r.name), r]));
  return [...keys].filter(Boolean).map((k) => {
    const r = R.get(k), h = H.get(k), p = P.get(k);
    const { cls, redshirt } = parseClass(r?.cls ?? pick(h, "Yr", "Class") ?? "");
    const ab = n(pick(h, "AB")), bb = n(pick(h, "BB")), hbp = n(pick(h, "HBP")), sf = n(pick(h, "SF")), sh = n(pick(h, "SH"));
    const paListed = n(pick(h, "PA"));
    return {
      level: "NCAA",
      division: args.division,
      season: args.season,
      schoolId: args.schoolId,
      school: args.school,
      conference: args.conference,
      name: r?.name ?? h?.name ?? p?.name ?? k,
      nameKey: k,
      cls,
      redshirt,
      pos: r?.pos ?? pick(h, "Pos", "Position") ?? "",
      gp: Math.max(r?.gp ?? 0, n(pick(h, "GP", "G")), n(pick(p, "App", "APP", "GP"))),
      gs: Math.max(r?.gs ?? 0, n(pick(h, "GS"))),
      pa: paListed || ab + bb + hbp + sf + sh,
      ab, bb, hbp, sf, sh,
      ip: ipToDecimal(pick(p, "IP")),
      app: n(pick(p, "App", "APP", "GP")),
      gsPitch: n(pick(p, "GS")),
      hometown: r?.hometown ?? "",
      lastSchool: r?.highSchool ?? "",
      source: "stats.ncaa.org",
    } satisfies PlayerSeason;
  });
}
