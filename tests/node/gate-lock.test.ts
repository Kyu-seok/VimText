import { afterEach, describe, expect, it } from "vitest";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repoPath } from "./repo";

/**
 * The lock that keeps two gates from running at once on one machine, observed
 * as pre-push uses it: a child process in a throwaway repository with two
 * worktrees, through what the commands it runs record and its exit code.
 */

const script = repoPath("tools/gate-lock.mjs");

/**
 * No inherited GIT_* variable or user git config (see tests/node/package.test.ts), and not
 * the lock of the gate these tests may be running under.
 */
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_") && key !== "VIMTEXT_GATE_LOCK"),
  ),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  VIMTEXT_GATE_LOCK_POLL_MS: "50",
};

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A repository and a second worktree of it: the two places a gate can start from. */
function worktrees(): [string, string] {
  const root = mkdtempSync(join(tmpdir(), "vimtext-lock-"));
  roots.push(root);
  const main = join(root, "main");
  const other = join(root, "other");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: main, env });
  execFileSync("git", ["init", "-q", main], { env });
  writeFileSync(join(main, "file.txt"), "one\n");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  git("worktree", "add", "-q", other);
  return [main, other];
}

/** A command that appends `<name> start <ms>` and, `ms` later, `<name> end <ms>` to `log`. */
const recorder = (log: string, name: string, ms: number) => [
  "node",
  "-e",
  `const fs=require("fs");fs.appendFileSync(${JSON.stringify(log)},"${name} start "+Date.now()+"\\n");` +
    `setTimeout(()=>fs.appendFileSync(${JSON.stringify(log)},"${name} end "+Date.now()+"\\n"),${ms})`,
];

function runLocked(cwd: string, command: string[], extraEnv: Record<string, string> = {}) {
  const child = spawn("node", [script, ...command], { cwd, env: { ...env, ...extraEnv } });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  return new Promise<{ code: number | null; stderr: string }>((done) =>
    child.on("exit", (code) => done({ code, stderr })),
  );
}

describe("one gate at a time across a clone's worktrees", () => {
  it("two runs started at once from two worktrees run one after the other", async () => {
    const [main, other] = worktrees();
    const log = join(main, "..", "log.txt");
    const [a, b] = await Promise.all([
      runLocked(main, recorder(log, "a", 400)),
      runLocked(other, recorder(log, "b", 400)),
    ]);
    expect([a.code, b.code]).toEqual([0, 0]);
    const events = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((l) => l.split(" "));
    // Whichever took the lock first ended before the other started.
    expect(events.map(([name, what]) => `${name} ${what}`)).toSatisfy(
      (e: string[]) =>
        e.join(",") === "a start,a end,b start,b end" || e.join(",") === "b start,b end,a start,a end",
    );
    expect(Number(events[2]![2])).toBeGreaterThanOrEqual(Number(events[1]![2]));
    expect(a.stderr + b.stderr).toContain("gate-lock: waiting for");
  });

  it("a lock whose holder is gone is taken over", async () => {
    const [main] = worktrees();
    const gone = spawnSync("node", ["-e", "console.log(process.pid)"], { encoding: "utf8" });
    const lock = join(main, ".git", "gate.lock");
    writeFileSync(
      lock,
      JSON.stringify({
        pid: Number(gone.stdout.trim()),
        worktree: "/elsewhere",
        command: "npm run check",
        since: "then",
      }),
    );
    const result = await runLocked(main, ["node", "-e", ""]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("took over from /elsewhere (npm run check)");
  });

  it("the command's exit code is the run's, and the lock is released after a failure", async () => {
    const [main, other] = worktrees();
    expect((await runLocked(main, ["node", "-e", "process.exit(3)"])).code).toBe(3);
    const next = await runLocked(other, ["node", "-e", ""]);
    expect(next.code).toBe(0);
    expect(next.stderr).not.toContain("waiting for");
  });

  it("a run started under the lock does not wait on it", async () => {
    const [main] = worktrees();
    const lock = join(main, ".git", "gate.lock");
    writeFileSync(
      lock,
      JSON.stringify({ pid: process.pid, worktree: main, command: "git push", since: "now" }),
    );
    const nested = await runLocked(main, ["node", "-e", ""], { VIMTEXT_GATE_LOCK: "held" });
    expect(nested.code).toBe(0);
    expect(nested.stderr).not.toContain("waiting for");
    expect(readFileSync(lock, "utf8")).toContain('"git push"');
  });
});
