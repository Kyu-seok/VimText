// Writes tests/sweep/oracle.json: what Neovim makes of each row of the key
// sweep's case table (tests/sweep/cases.ts), the oracle tests/e2e/sweep.spec.ts
// compares VimText with. The e2e run reads the committed file, so neither the
// gate nor CI needs Neovim; whoever changes the table reruns this.
//
//   npm run sweep:oracle        (NVIM=/path/to/nvim to pick the binary)
//
// One `nvim --headless -u NONE -i NONE -n` per row (tools/sweep-oracle.lua), so
// no register, mark, search or last change carries from one row to the next,
// as none does in the browser, where each row loads a fresh page.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sweepCases } from "../tests/sweep/cases.ts";
import { ORACLE_OPTIONS, type Oracle } from "../tests/sweep/oracle.ts";

const nvim = process.env.NVIM ?? "nvim";
const script = resolve("tools/sweep-oracle.lua");
const dir = mkdtempSync(join(tmpdir(), "vimtext-sweep-"));
const version = spawnSync(nvim, ["--version"], { encoding: "utf8" }).stdout?.split("\n")[0];
if (!version) throw new Error(`no Neovim at "${nvim}": set NVIM to its path`);

const set = `set ${ORACLE_OPTIONS.map((o) => o.option).join(" ")}`;
const oracle: Oracle = { nvim: version, set, cases: {} };
const names = new Set<string>();
for (const c of sweepCases) {
  if (names.has(c.name)) throw new Error(`two rows named "${c.name}"`);
  names.add(c.name);
  const input = join(dir, "case.json");
  const output = join(dir, "result.json");
  const textFile = join(dir, "text.txt");
  rmSync(output, { force: true });
  writeFileSync(textFile, c.text.join("\n") + "\n");
  writeFileSync(input, JSON.stringify({ text: c.text, cursor: c.cursor, keys: c.setup + c.keys }));
  const run = spawnSync(nvim, ["--headless", "-u", "NONE", "-i", "NONE", "-n", "-c", `luafile ${script}`], {
    env: { ...process.env, SWEEP_CASE: input, SWEEP_OUT: output, SWEEP_SET: set, SWEEP_TEXT: textFile },
    encoding: "utf8",
    timeout: 10_000,
  });
  let result: { text: string[]; cursor: [number, number]; mode: string };
  try {
    result = JSON.parse(readFileSync(output, "utf8"));
  } catch {
    throw new Error(`${c.name}: Neovim wrote no result (exit ${run.status}): ${run.stderr}`);
  }
  // Every row ends in Normal: a row that leaves Neovim in another Mode is a row to fix.
  if (result.mode !== "n") throw new Error(`${c.name}: ends in mode "${result.mode}", not Normal`);
  oracle.cases[c.name] = {
    text: c.text,
    cursor: c.cursor,
    keys: c.setup + c.keys,
    result: { text: result.text, cursor: result.cursor },
  };
}
rmSync(dir, { recursive: true, force: true });
writeFileSync("tests/sweep/oracle.json", JSON.stringify(oracle, null, 1) + "\n");
console.log(`${sweepCases.length} rows from ${version} written to tests/sweep/oracle.json`);
