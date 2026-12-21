import { cp } from "node:fs/promises";
import { access, stat } from "@plugins/packages/plugins/timed-fs/core";
import type { WorkspaceImpl } from "@plugins/conversations/plugins/workspace/server";
import { databaseForkJob } from "@plugins/database/plugins/fork/server";
import { findNamespaceDatabase } from "@plugins/database/plugins/admin/server";
import { configDir } from "@plugins/config_v2/data-dirs";
import { servedConfigDir } from "@plugins/config_v2/plugins/disk-read/core";
import {
  asNamespace,
  MAIN_WORKTREE_NAME,
} from "@plugins/infra/plugins/namespace/core";
import { attemptBranchName } from "@plugins/infra/plugins/worktree/core";
import { latestSupervisedRun } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import {
  checkoutInstall,
  checkoutState,
  ensureMainWorktreeRoot,
  gitWorktreesDir,
} from "@plugins/infra/plugins/worktree/server";
import { worktreePrepareJob } from "./prepare-job";
import { prepareWorktree } from "./prepare-wait";
import { clockStampNow } from "@plugins/packages/plugins/sleep-clock/core";

// The agent's own git checkout of this repo, at `<repo>/.claude/worktrees/<id>`,
// with a forked DB and config dir of its own.
export const worktreeWorkspace: WorkspaceImpl<"worktree"> = {
  kind: "worktree",

  async root() {
    return gitWorktreesDir(await ensureMainWorktreeRoot());
  },

  // The fork is a detached supervised job: it runs in its own process, so a
  // backend restart mid-fork does not interrupt it (the workflow re-attaches
  // to the running child). The enqueue is a row on the launch's transaction, so
  // it exists iff the attempt does. A failed fork retries, then dead-letters
  // (Debug → Queue) with a deduped fork-error notification; its output is on
  // the `database-fork` log channel (`logs/database-fork.jsonl`).
  //
  // It has no ordering dependency with `prepare`: the session only launches
  // the `claude` CLI, whose first worktree-DB op happens later at MCP/build
  // time, so the checkout and `pg_restore` run in parallel.
  async onCommit(tx, { attemptId }) {
    await databaseForkJob.enqueue(
      { source: MAIN_WORKTREE_NAME, target: attemptId },
      { tx },
    );
  },

  // The checkout is made, locked and installed by the supervised
  // `worktree.prepare` child, which a backend restart does not kill — a
  // resume's existing checkout too; this only requests it and waits, durably
  // (see `prepareWorktree`). Its files come first: once they read complete,
  // `filesReady` starts the agent while the child still installs, and once
  // that install is gated (the checkout's install gate, which every tool
  // call's guard waits on) this returns and the first prompt goes. Nothing
  // here spawns: a child of the backend dies with every restart that
  // overlaps it.
  //
  // `signal` is the spawn dispatch's deadline, bounding the git reads of
  // `checkoutState`.
  async prepare(
    { attemptId, path },
    { signal, step, waitFor, sleep, conversationId, filesReady },
  ) {
    // `conversationId` names the launch record the child marks; the run is
    // still found by its lock (the attempt).
    const input = { attemptId, path, conversationId };
    await prepareWorktree({ step, waitFor, sleep }, attemptId, {
      kindId: worktreePrepareJob.kind.id,
      checkoutState: async () =>
        checkoutState(await ensureMainWorktreeRoot(signal), path, signal),
      latestRun: () => latestSupervisedRun(worktreePrepareJob, input),
      request: async () => {
        await worktreePrepareJob.enqueue(input);
      },
      installState: () => checkoutInstall(path),
      filesReady,
      now: clockStampNow,
    });
  },

  // Copy main's config dir for the new worktree — only after commit, so a
  // rolled-back launch leaves no config dir behind.
  async onFinish({ attemptId }) {
    await forkConfigDir(attemptId);
  },

  // The fork DB lives while the attempt is retained, not as long as its
  // checkout: the hourly worktree sweep drops a finished attempt's database
  // (`debug/worktree-cleanup`, `classifyFinishedDatabase`) and leaves the
  // checkout to the 72 h clean path. Resuming such an attempt forks a fresh one
  // from main, the same durable job a launch enqueues — not awaited, as at
  // launch: the agent's first worktree-DB op comes later (MCP / build).
  async onResume({ attemptId }) {
    const ns = asNamespace(attemptId);
    // In any cluster: one forked before the split (decision D46) is still in
    // the durable cluster, and moves at the worktree's next build.
    if ((await findNamespaceDatabase(ns)) !== null) return;
    await databaseForkJob.enqueue({
      source: MAIN_WORKTREE_NAME,
      target: attemptId,
    });
  },

  // The checkout carries the repo's own `.claude/settings.json` and
  // `.mcp.json`. Its agent runs its OWN checkout's guards, so it can edit and
  // test them — from its own settings, never from hooks the launching backend
  // spells: those name the backend's scripts, which a checkout branched
  // earlier may not have.
  launch() {
    return {
      guards: { from: "checkout" },
      settings: {},
      bashSandboxBySwitch: { pushOutside: true, toolPlaces: [] },
    };
  },

  // A conversation's checkout can be reclaimed underneath it while its branch
  // and transcript survive, and a process started with a missing cwd can
  // end up running somewhere else entirely, e.g. $HOME.
  // Unchecked, resuming such a conversation boots the agent in the user's home
  // directory with a transcript full of repo-relative paths, and the only
  // symptom is a trust prompt for `~`.
  async checkResumable({ attemptId, path }) {
    if (await pathExistsAsync(path)) return { kind: "ok" };
    const branch = attemptBranchName(attemptId);
    return {
      kind: "missing",
      message:
        `This conversation's worktree checkout is gone (${path}), so it cannot be resumed. ` +
        `Its branch ${branch} still exists — recreate the checkout with ` +
        `\`git worktree add ${path} ${branch}\` to bring the conversation back.`,
    };
  },
};

/**
 * Seed a new worktree's user config layer with main's: copy the generation
 * main serves (`servedConfigDir` — its HEAD's) flat into the worktree's config
 * dir. The worktree's backend derives its own generation from that at its
 * first boot, whatever code the branch runs. Main with no config dir yet has
 * nothing to copy.
 */
async function forkConfigDir(targetWorktree: string): Promise<void> {
  const sourceDir = await servedConfigDir(configDir.file(MAIN_WORKTREE_NAME));
  const targetDir = configDir.file(targetWorktree);
  try {
    await stat(sourceDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    return;
  }
  await cp(sourceDir, targetDir, { recursive: true });
}

/** Whether `path` exists, asked off the event loop (a conversation's stored path may sit anywhere). ENOENT is the only "no". */
async function pathExistsAsync(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}
