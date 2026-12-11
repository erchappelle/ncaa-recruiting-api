/**
 * Batch collector.
 *
 *   bun src/collector/cli.ts --year 2026 --div 1 [--conf "Southeastern,Sun Belt"] [--team 457] [--limit 5] [--dry]
 *
 * Writes out/ncaa_<div>_<year>.jsonl (one PlayerSeason per line) and out/progress.json.
 * Safe to stop and restart: cached pages are not fetched again.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { counters } from "./http";
import { mergeNcaa } from "./normalize";
import { roster, seasonStats, teamList, URLS } from "./stats-ncaa";

const args = Object.fromEntries(
  process.argv.slice(2).reduce<[string, string][]>((acc, a, i, all) => {
    if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? "true" : all[i + 1]]);
    return acc;
  }, []),
);

const year = Number(args.year ?? 2026);
const div = Number(args.div ?? 1);
const confs = args.conf ? String(args.conf).split(",").map((s) => s.trim().toLowerCase()) : null;
const teamFilter = args.team ? String(args.team).split(",") : null;
const limit = args.limit ? Number(args.limit) : Infinity;

mkdirSync("out", { recursive: true });
const outFile = `out/ncaa_d${div}_${year}.jsonl`;

if (args.dry) {
  console.log("Would fetch:", URLS.teamList(year, div));
  process.exit(0);
}

const teams = (await teamList(year, div))
  .filter((t) => !confs || confs.some((c) => t.conference.toLowerCase().includes(c)))
  .filter((t) => !teamFilter || teamFilter.includes(t.teamId))
  .slice(0, limit);
console.log(`${teams.length} teams to collect (D${div}, ${year})`);

writeFileSync(outFile, "");
const failed: string[] = [];
let done = 0;
for (const t of teams) {
  try {
    const r = await roster(t.teamId, year);
    const s = await seasonStats(t.teamId, year);
    const rows = mergeNcaa({
      division: `D${div}`,
      season: String(year),
      schoolId: t.teamId,
      school: t.name,
      conference: t.conference,
      roster: r,
      hitting: s.hitting,
      pitching: s.pitching,
    });
    appendFileSync(outFile, rows.map((x) => JSON.stringify(x)).join("\n") + (rows.length ? "\n" : ""));
    done++;
    console.log(`[${done}/${teams.length}] ${t.name}: roster ${r.length}, hitters ${s.hitting.length}, pitchers ${s.pitching.length}`);
  } catch (e) {
    failed.push(`${t.teamId} ${t.name}: ${e}`);
    console.warn(`FAILED ${t.name}: ${e}`);
    if (/Terms \/ verification|edge protection/.test(String(e))) break; // stop: a person must accept the terms
  }
  writeFileSync("out/progress.json", JSON.stringify({ year, div, done, total: teams.length, failed, counters }, null, 1));
}
console.log("done", { done, failed: failed.length, counters });
