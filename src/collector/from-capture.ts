/**
 * Build PlayerSeason rows and team metrics from captured pages (roster / hitting /
 * pitching table HTML saved by a browser session that accepted the site's terms).
 *
 *   bun src/collector/from-capture.ts <capture-dir> <out-prefix>
 *
 * Capture files: JSON {year, teamId, name, roster, hitting, pitching}.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mergeNcaa, type PlayerSeason } from "./normalize";
import { parseRoster, parseStatTables } from "./stats-ncaa";
import { teamMetrics } from "./metrics";

const [dir, outPrefix = "out/capture"] = process.argv.slice(2);
const bySchoolYear = new Map<string, PlayerSeason[]>();
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  const c = JSON.parse(readFileSync(join(dir, f), "utf8"));
  const st = parseStatTables([c.hitting, c.pitching].filter(Boolean));
  const rows = mergeNcaa({
    division: "D1", season: String(c.year), schoolId: String(c.teamId), school: c.name, conference: "",
    roster: parseRoster(c.roster), hitting: st.hitting, pitching: st.pitching,
  });
  bySchoolYear.set(`${c.name}|${c.year}`, rows);
}
const all = [...bySchoolYear.values()].flat();
writeFileSync(`${outPrefix}_players.jsonl`, all.map((x) => JSON.stringify(x)).join("\n") + "\n");
const metrics = [...bySchoolYear.entries()]
  .filter(([k]) => k.endsWith("|2026"))
  .map(([k, cur]) => teamMetrics(cur, bySchoolYear.get(k.replace("|2026", "|2025")) ?? null));
writeFileSync(`${outPrefix}_teams.json`, JSON.stringify(metrics, null, 1));
console.log(`${all.length} player-seasons, ${metrics.length} teams`);
for (const m of metrics.sort((a, b) => (b.frPa ?? -1) - (a.frPa ?? -1))) {
  console.log(m.school.padEnd(18), m.model.padEnd(15), "FrPA", m.frPa, "TrPA", m.transferPa, "RetPA", m.returningPa, "OFopen", m.ofOpening);
}
