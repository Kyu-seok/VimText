// Prints the last key sweep's differences from Neovim as a Markdown table: one
// line per row and result, the Field kinds that gave it grouped together. Then
// every row whose keys reached the page's own listener, a row that matched
// Neovim's included. Reads test-results/sweep/*.json, which
// tests/e2e/sweep.spec.ts writes.
//
//   npm run sweep && npm run sweep:table
//   npm run sweep:table -- --unexpected     only the rows no exception names
import { readFileSync, readdirSync } from "node:fs";

const dir = "test-results/sweep";
const onlyUnexpected = process.argv.includes("--unexpected");
const groups = new Map();
let files;
try {
  files = readdirSync(dir).filter((f) => f.endsWith(".json"));
} catch {
  console.error(`no ${dir}: run npm run sweep first`);
  process.exit(1);
}
let rows = 0;
// The engine alone's results where they differ from Neovim's, by row; a row it ran and is absent from here matched Neovim.
const engine = new Map();
let engineRan = false;
const runs = files.map((file) => JSON.parse(readFileSync(`${dir}/${file}`, "utf8")));
for (const run of runs.filter((r) => r.kind === "engine alone")) {
  engineRan = true;
  for (const o of run.differs) engine.set(o.row, o.got);
}
for (const run of runs.filter((r) => r.kind !== "engine alone")) {
  rows += run.rows;
  for (const o of onlyUnexpected ? run.unexpected : run.differs) {
    const key = JSON.stringify([o.row, o.got, o.nvim, o.why ?? ""]);
    const group = groups.get(key) ?? { ...o, kinds: [], pageKeys: new Set() };
    group.kinds.push(o.kind);
    for (const k of o.pageKeys) group.pageKeys.add(k);
    groups.set(key, group);
  }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Whose the difference is, by what the engine alone did with the row. */
function source(g) {
  if (!engineRan) return "";
  const alone = engine.get(g.row) ?? g.nvim;
  if (same(alone, g.got)) return "engine";
  return same(alone, g.nvim) ? "VimText" : `both (engine alone: ${cell(alone)})`;
}
const cell = (r) =>
  `\`${JSON.stringify(r.text.join("\n")).slice(1, -1)}\` @${r.cursor.join(":")}${r.mode ? ` in ${r.mode}` : ""}${r.errors ? `, throws ${r.errors.join("; ")}` : ""}`;
const esc = (s) => s.replace(/\|/g, "\\|");
console.log(`${rows} row runs, ${groups.size} differing results\n`);
console.log("| Row | Kinds | VimText | Neovim | Engine alone gives | Verdict | Page saw |");
console.log("| --- | --- | --- | --- | --- | --- | --- |");
for (const g of [...groups.values()].sort((a, b) => a.row.localeCompare(b.row)))
  console.log(
    `| ${esc(`\`${g.row}\``)} | ${g.kinds.join(", ")} | ${esc(cell(g.got))} | ${esc(cell(g.nvim))} | ${esc(source(g))} | ${esc(g.why || "unexplained")} | ${esc([...g.pageKeys].join(" "))} |`,
  );

// Every row whose keys reached the page, by row and keys, the Field kinds grouped.
const seen = new Map();
for (const run of runs.filter((r) => r.kind !== "engine alone"))
  for (const [row, keys] of Object.entries(run.pageKeys ?? {})) {
    const key = JSON.stringify([row, keys]);
    const group = seen.get(key) ?? { row, keys, kinds: [] };
    group.kinds.push(run.kind);
    seen.set(key, group);
  }
console.log(`\n${seen.size} rows whose keys reached the page\n`);
console.log("| Row | Kinds | Page saw |");
console.log("| --- | --- | --- |");
for (const g of [...seen.values()].sort((a, b) => a.row.localeCompare(b.row)))
  console.log(`| ${esc(`\`${g.row}\``)} | ${g.kinds.join(", ")} | ${esc(g.keys.join(" "))} |`);
