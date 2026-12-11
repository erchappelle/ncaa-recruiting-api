/**
 * Team-level recruiting measures from two seasons of PlayerSeason rows.
 * Same definitions as the JUCO pilot, plus a recruiting-model label for four-year programs.
 */
import type { PlayerSeason } from "./normalize";

export type TeamMetrics = {
  school: string; division: string; season: string;
  roster: number; used: number;
  frPa: number | null; frIp: number | null;
  newFr: number; newTransfers: number;
  transferPa: number | null; transferIp: number | null;
  returningPa: number | null;
  ofOpening: number | null;
  model: "Freshman-heavy" | "Mixed" | "Transfer-heavy" | "Unknown";
};

const share = (part: number, whole: number) => (whole > 0 ? Math.round((100 * part) / whole) : null);
const sum = (xs: PlayerSeason[], k: "pa" | "ip") => xs.reduce((a, x) => a + (x[k] || 0), 0);

export function teamMetrics(cur: PlayerSeason[], prev: PlayerSeason[] | null): TeamMetrics {
  const pa = sum(cur, "pa"), ip = sum(cur, "ip");
  const prevKeys = prev ? new Set(prev.map((p) => p.nameKey)) : null;
  const isNew = (p: PlayerSeason) => (prevKeys ? !prevKeys.has(p.nameKey) : false);
  const fr = cur.filter((p) => p.cls === "Fr");
  const newFr = cur.filter((p) => isNew(p) && p.cls === "Fr");
  // Not on last year's roster and not a freshman: arrived by transfer (portal, JUCO or other).
  const transfers = cur.filter((p) => isNew(p) && p.cls !== "Fr" && p.cls !== "?");
  const returning = cur.filter((p) => prevKeys?.has(p.nameKey));
  const of = cur.filter((p) => /OF|LF|CF|RF/i.test(p.pos));
  const ofPa = sum(of, "pa");
  const ofLeaving = sum(of.filter((p) => p.cls === "Sr" || p.cls === "Gr"), "pa");
  const transferPa = prevKeys ? share(sum(transfers, "pa"), pa) : null;
  const frPa = share(sum(fr, "pa"), pa);
  let model: TeamMetrics["model"] = "Unknown";
  if (transferPa !== null && frPa !== null) {
    model = transferPa >= 35 && frPa < 15 ? "Transfer-heavy" : frPa >= 25 && transferPa < 25 ? "Freshman-heavy" : "Mixed";
  }
  return {
    school: cur[0]?.school ?? "", division: cur[0]?.division ?? "", season: cur[0]?.season ?? "",
    roster: cur.length, used: cur.filter((p) => p.pa > 0 || p.ip > 0).length,
    frPa, frIp: share(sum(fr, "ip"), ip),
    newFr: newFr.length, newTransfers: transfers.length,
    transferPa, transferIp: prevKeys ? share(sum(transfers, "ip"), ip) : null,
    returningPa: prevKeys ? share(sum(returning, "pa"), pa) : null,
    ofOpening: ofPa >= 150 ? share(ofLeaving, ofPa) : null,
    model,
  };
}
