// The put-back guard of one `./equin deps upgrade` run (`../cli/internal/put-back.ts`).
//
// argv: start|watch <checkout root> <upgrade lock> <put-back journal> <run pid> -- <sync command…>
//
// `start` (what the run spawns, in a session of its own) starts the `watch`
// role, detached the same way, and exits: the watcher's parent is gone, so it
// is re-parented to launchd and no kill that walks the run's process tree, nor
// any signal to the run's group, reaches it.
//
// `watch` blocks on the run's upgrade lock — off its event loop, in a
// `flock-wait` child — so the kernel wakes it the instant the run ends,
// however it ends (SIGKILL, an OOM kill, a crash included). Then, HOLDING the
// lock (no new run starts meanwhile):
//   - no journal, or another run's: nothing to do;
//   - the run's journal: put its bytes back with plain fs, before anything
//     boots on the tree — the candidate's tree, a moved Bun and bun.lock, may
//     be what broke. Moved nothing, or no install to re-sync: close the
//     receipt, remove the journal, done. Otherwise mark the journal `restored`,
//     release the lock, and run the sync command (`./equin deps upgrade
//     --put-back`: each updater's `sync`, the receipt closed, the journal
//     removed) on the restored tree.
//
// Its output goes to `deps-upgrade.put-back.log` in the worktree data dir: the
// run that started it is gone by then.
import { UNRECORDED } from "@plugins/packages/plugins/wait-record/core";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { waitForFlock } from "@plugins/packages/plugins/flock/core";
import {
  closeReceipt,
  readJournal,
  restoreJournalFiles,
  writeAtomic,
} from "../cli/internal/journal-files";

const [role, root, lockPath, journalPath, runPid, sep, cmd, ...cmdArgs] =
  process.argv.slice(2);
if (
  (role !== "start" && role !== "watch") ||
  root === undefined ||
  lockPath === undefined ||
  journalPath === undefined ||
  runPid === undefined ||
  sep !== "--" ||
  cmd === undefined
)
  throw new Error(
    "usage: put-back-guard.ts start|watch <checkout root> <upgrade lock> <put-back journal> <run pid> -- <sync command…>",
  );

const say = (line: string) =>
  console.log(
    `${new Date().toISOString()} put-back guard (pid ${process.pid}, run ${runPid}): ${line}`,
  );

if (role === "start") {
  const self =
    process.platform === "linux" ? "/proc/self/exe" : process.execPath;
  const watcher = spawn(
    self,
    [process.argv[1]!, "watch", ...process.argv.slice(3)],
    {
      argv0: process.execPath,
      cwd: root,
      env: process.env,
      detached: true,
      stdio: "inherit",
    },
  );
  await new Promise<void>((resolve, reject) => {
    watcher.on("error", reject);
    watcher.on("spawn", resolve);
  });
  watcher.unref();
  process.exit(0);
}

// It only watches: nothing of the upgrade is held up by this wait.
const held = await waitForFlock(lockPath, { within: UNRECORDED });
const journal = readJournal(journalPath);
if (journal === null || String(journal.pid) !== runPid) {
  await held.release();
  say("the upgrade ended with nothing to put back.");
  process.exit(0);
}

const files = restoreJournalFiles(root, journal);
if (files.length === 0 || journal.updaters.length === 0) {
  closeReceipt(journal);
  rmSync(journalPath, { force: true });
  await held.release();
  say(
    files.length === 0
      ? "the upgrade died with no moves in place; its receipt is closed if it was still running."
      : `the upgrade died with its moves in place; put back ${files.join(", ")}.`,
  );
  process.exit(0);
}
writeAtomic(journalPath, { ...journal, restored: true });
await held.release();
say(
  `the upgrade died with its moves in place; put back ${files.join(", ")} — re-syncing the installs (${journal.updaters.join(", ")}).`,
);
const code = await new Promise<number>((resolve, reject) => {
  const child = spawn(cmd, cmdArgs, {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  });
  child.on("error", reject);
  child.on("exit", (c, signal) => resolve(c ?? (signal === null ? 1 : 129)));
});
say(`\`${[cmd, ...cmdArgs].join(" ")}\` exited ${code}.`);
process.exit(code);
