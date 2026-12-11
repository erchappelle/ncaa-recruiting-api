import { expect, test } from "bun:test";
import { tables, col } from "../src/collector/stats-ncaa";
import { mergeNcaa, parseClass, nameKey } from "../src/collector/normalize";

const rosterHtml = `<table><thead><tr><th>GP</th><th>GS</th><th>Jersey</th><th>Name</th><th>Class</th><th>Position</th><th>Hometown</th><th>High School</th></tr></thead>
<tbody><tr><td>40</td><td>38</td><td>7</td><td><a href="/players/123">Smith, John</a></td><td>So</td><td>OF</td><td>Dalton, GA</td><td>Dalton HS</td></tr>
<tr><td>12</td><td>4</td><td>22</td><td><a href="/players/124">Lee, Max</a></td><td>R-Fr.</td><td>RHP</td><td></td><td>Tufts University</td></tr></tbody></table>`;
const hitHtml = `<table><thead><tr><th>Player</th><th>Yr</th><th>Pos</th><th>GP</th><th>GS</th><th>AB</th><th>BB</th><th>HBP</th><th>SF</th><th>SH</th></tr></thead>
<tbody><tr><td>Smith, John</td><td>So</td><td>OF</td><td>40</td><td>38</td><td>150</td><td>20</td><td>3</td><td>2</td><td>1</td></tr><tr><td>Totals</td><td></td><td></td><td>40</td><td></td><td>1300</td><td>150</td><td>20</td><td>10</td><td>5</td></tr></tbody></table>`;
const pitHtml = `<table><thead><tr><th>Player</th><th>App</th><th>GS</th><th>IP</th></tr></thead><tbody><tr><td>Lee, Max</td><td>12</td><td>4</td><td>30.2</td></tr></tbody></table>`;

test("header-based parsing and merge", () => {
  const [rt] = tables(rosterHtml);
  expect(col(rt.headers, "Name")).toBe(3);
  const roster = rt.rows.map((r, i) => ({ name: r[3], number: r[2], cls: r[4], pos: r[5], gp: +r[0], gs: +r[1], hometown: r[6], highSchool: r[7], playerId: rt.links[i] }));
  const toRows = (t: ReturnType<typeof tables>[0]) => t.rows.map((r) => ({ ...Object.fromEntries(t.headers.map((h, i) => [h, r[i]])), name: r[0] })).filter((o) => !/^totals/i.test(o.name));
  const out = mergeNcaa({ division: "D1", season: "2026", schoolId: "1", school: "X", conference: "SEC", roster, hitting: toRows(tables(hitHtml)[0]) as any, pitching: toRows(tables(pitHtml)[0]) as any });
  const smith = out.find((p) => p.nameKey === "john smith")!;
  expect(smith.pa).toBe(176);
  expect(smith.cls).toBe("So");
  const lee = out.find((p) => p.nameKey === "max lee")!;
  expect(lee.redshirt).toBe(true);
  expect(lee.cls).toBe("Fr");
  expect(lee.ip).toBeCloseTo(30.667, 2);
  expect(out.length).toBe(2);
});
test("class parsing", () => {
  expect(parseClass("RS-Sophomore")).toEqual({ cls: "So", redshirt: true });
  expect(parseClass("Jr.")).toEqual({ cls: "Jr", redshirt: false });
  expect(nameKey("José García Jr.")).toBe("jose garcia");
});
