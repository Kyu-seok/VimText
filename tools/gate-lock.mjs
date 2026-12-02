// Runs a command while holding the one gate lock every worktree of this clone shares, so
// two gates never run at once on the machine.
//
//   node tools/gate-lock.mjs npm run check
//
// Parallel gates across worktrees overloaded an 8-core machine (load average 25 to 43,
// 2026-11-30): browser launches and page loads timed out, and the e2e suite reported the
// load as test failures, three PRs' runs among them. One gate at a time took no longer in
// total and gave no such failures.
//
// The lock is a file in the git dir the worktrees share (`git rev-parse --git-common-dir`)
// naming its holder: the pid of this script, its worktree, its command and when it took
// the lock. A run that finds it waits, and takes it over once that pid is gone (a holder
// killed outright never releases it). The command runs with VIMTEXT_GATE_LOCK set, and a
// gate-lock started under it runs its command at once: `gate-lock.mjs git push` holds the
// lock through the pre-push hook's own gate-lock runs instead of waiting on itself.
//
// Exits with the command's exit code.
import { execFileSync, spawn } from "node:child_process";
import { openSync, readFileSync, unlinkSync, writeSync, closeSync } from "node:fs";
import { join, resolve } from "node:path";

const command = process.argv.slice(2);
if (command.length === 0) {
  console.error("usage: node tools/gate-lock.mjs <command> [args...]");
  process.exit(2);
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const lockFile = join(resolve(git("rev-parse", "--git-common-dir")), "gate.lock");
const worktree = git("rev-parse", "--show-toplevel");
const label = command.join(" ");
const POLL_MS = Number(process.env.VIMTEXT_GATE_LOCK_POLL_MS ?? 2000);

/** Whether a process with this pid exists (EPERM: it does, owned by someone else). */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

function readHolder() {
  try {
    return JSON.parse(readFileSync(lockFile, "utf8"));
  } catch {
    return null;
  }
}

/** Creates the lock file, or returns false when one exists. */
function tryTake() {
  try {
    const fd = openSync(lockFile, "wx");
    writeSync(
      fd,
      JSON.stringify({ pid: process.pid, worktree, command: label, since: new Date().toISOString() }),
    );
    closeSync(fd);
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}

function release() {
  if (readHolder()?.pid === process.pid) unlinkSync(lockFile);
}

async function take() {
  let waitingFor = null;
  for (;;) {
    if (tryTake()) return;
    const holder = readHolder();
    // A file with no readable holder is one being written this instant: wait a poll.
    if (holder && !alive(holder.pid)) {
      // Take it over only if it still names that holder: another waiter may have already.
      if (readHolder()?.pid === holder.pid) unlinkSync(lockFile);
      console.error(
        `gate-lock: took over from ${holder.worktree} (${holder.command}), pid ${holder.pid} is gone`,
      );
      continue;
    }
    if (holder && holder.pid !== waitingFor) {
      waitingFor = holder.pid;
      console.error(
        `gate-lock: waiting for ${holder.worktree} (${holder.command}), running since ${holder.since}`,
      );
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

function run() {
  const child = spawn(command[0], command.slice(1), {
    stdio: "inherit",
    env: { ...process.env, VIMTEXT_GATE_LOCK: "held" },
  });
  const forward = (signal) => child.kill(signal);
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
  return new Promise((done) => child.on("exit", (code, signal) => done(code ?? (signal ? 1 : 0))));
}

if (process.env.VIMTEXT_GATE_LOCK === "held") process.exit(await run());

await take();
const started = Date.now();
console.error(`gate-lock: ${new Date(started).toISOString()} ${worktree} runs ${label}`);
let code = 1;
try {
  code = await run();
} finally {
  release();
  console.error(
    `gate-lock: ${new Date().toISOString()} ${worktree} released after ${Math.round((Date.now() - started) / 1000)} s`,
  );
}
process.exit(code);
