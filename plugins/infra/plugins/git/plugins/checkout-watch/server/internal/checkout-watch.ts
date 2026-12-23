import {
  readFile,
  readdir,
  stat,
} from "@plugins/packages/plugins/timed-fs/core";
import { resolve } from "node:path";
import { acquireDirWatch } from "@plugins/infra/plugins/file-watcher/server";
import {
  GitError,
  runGit,
  tryRunGit,
  WorktreeGoneError,
} from "@plugins/primitives/plugins/commit-list/server";
import {
  createCheckoutWatchHub,
  type CheckoutBranch,
  type CheckoutLocation,
  type CheckoutWatchRelease,
  type CheckoutWatchRequest,
  type GitWriteProbe,
} from "./hub";
import { ignoredPaths } from "./ignored-paths";
import { refreshIndexIfUntrusted } from "@plugins/infra/plugins/git/plugins/index-refresh/server";

export type {
  CheckoutChange,
  CheckoutRefs,
  CheckoutWatchRelease,
  CheckoutWatchRequest,
} from "./hub";

/**
 * A main checkout keeps its git dir at `root/.git`, inside the working-tree
 * watch; a linked worktree keeps it in the main repo's `.git/worktrees/<name>`,
 * and its refs (shared by every worktree) in the common dir's `refs/`, beside
 * the `config`, `packed-refs` and `info/exclude` every worktree reads.
 */
async function locate(root: string): Promise<CheckoutLocation> {
  const out = await runGit(
    ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"],
    root,
  );
  const [gitDir = "", commonDir = ""] = out.split("\n");
  if (gitDir === "" || commonDir === "") {
    throw new Error(`[checkout-watch] no git dir for ${root}: ${out}`);
  }
  const common = resolve(commonDir);
  return {
    gitDir,
    commonDir: common,
    infoDir: await dirOrNull(`${common}/info`),
  };
}

/** `dir` when it is a directory, null when nothing is there. */
async function dirOrNull(dir: string): Promise<string | null> {
  try {
    return (await stat(dir)).isDirectory() ? dir : null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * HEAD's target (null when detached) and its upstream (null when it has
 * none). A checkout reaped while watched is on no branch: its readers hear
 * the removal itself.
 */
export async function readBranch(root: string): Promise<CheckoutBranch> {
  try {
    const head = await tryRunGit(["symbolic-ref", "-q", "HEAD"], root);
    if (!head.ok) return { own: null, upstream: null };
    const own = head.stdout.trim();
    // Asked first, one file read: `for-each-ref` of ONE ref reads every loose
    // ref beside it (2,159 agent branches in one folder: 0.2–0.65 s of each
    // watch's open, 2026-12-23), and hardly any agent branch has an upstream.
    // Not `rev-parse @{upstream}`: it says "none" for one whose ref is gone,
    // and that ref coming back must be heard.
    const args = [
      "config",
      "--get-all",
      `branch.${own.replace(/^refs\/heads\//, "")}.merge`,
    ];
    const merge = await tryRunGit(args, root);
    if (!merge.ok) {
      // 1: not set.
      if (merge.exitCode === 1) return { own, upstream: null };
      throw new GitError({ args, cwd: root, ...merge });
    }
    const upstream = (
      await runGit(["for-each-ref", "--format=%(upstream)", own], root)
    ).trim();
    return { own, upstream: upstream === "" ? null : upstream };
  } catch (err) {
    if (err instanceof WorktreeGoneError) return { own: null, upstream: null };
    throw err;
  }
}

/**
 * Refresh the checkout's index when git could not trust it. A checkout
 * reaped while watched has no index to keep: its readers hear the removal.
 */
async function refreshIndex(
  root: string,
  indexFile: string,
  commonDir: string,
): Promise<void> {
  try {
    await refreshIndexIfUntrusted(root, indexFile, commonDir);
  } catch (err) {
    if ((await dirOrNull(root)) === null) return;
    throw err;
  }
}

/**
 * Which of `relPaths` git ignores. A checkout reaped while watched ignores
 * nothing: its readers hear the removal itself.
 */
async function ignored(
  root: string,
  relPaths: readonly string[],
): Promise<ReadonlySet<string>> {
  try {
    return await ignoredPaths(root, relPaths);
  } catch (err) {
    if (err instanceof WorktreeGoneError) return new Set();
    throw err;
  }
}

/** A repo's config file; none is an empty config, as git reads it. */
async function readConfig(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw err;
  }
}

/** The dirs a multi-step git command keeps in the git dir while it runs. */
const SEQUENCE_DIRS = ["rebase-merge", "rebase-apply", "sequencer"];

/**
 * Whether git is writing the checkout: one listing of its git dir, and the
 * index lock's identity when there is one. A git dir gone (the checkout
 * reaped) is no write: its readers hear the removal.
 */
async function probeGitWrite(gitDir: string): Promise<GitWriteProbe> {
  let entries: string[];
  try {
    entries = await readdir(gitDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { lock: null, sequence: false };
    }
    throw err;
  }
  const sequence = entries.some((e) => SEQUENCE_DIRS.includes(e));
  if (!entries.includes("index.lock")) return { lock: null, sequence };
  try {
    const lock = await stat(`${gitDir}/index.lock`);
    return { lock: `${lock.ino}:${lock.birthtimeMs}`, sequence };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { lock: null, sequence };
    }
    throw err;
  }
}

const hub = createCheckoutWatchHub({
  locate,
  readBranch,
  ignored,
  acquireDirWatch,
  refreshIndex,
  readConfig,
  probeGitWrite,
});

/**
 * Hear every change that can move the git checkout at `root` (its toplevel):
 * its working tree, and its git dir — HEAD, the index, and the refs `refs`
 * names (its own branch always) — wherever they live; working-tree paths git
 * ignores are dropped. Each change is tagged `worktree` or `git`. Readers of one checkout share one watch; the last
 * release stops it. Return the reaction's promise from `onChange`: one runs at
 * a time per reader, and batches landing meanwhile fold into one trailing
 * call. Resolves once the watch is live; rejects when `root` is not a
 * checkout that can be watched.
 *
 * ```ts
 * whileSubscribed: async ({ root }, notify) =>
 *   acquireCheckoutWatch(root, { refs: { also: [] }, onChange: () => notify() }),
 * ```
 */
export function acquireCheckoutWatch(
  root: string,
  request: CheckoutWatchRequest,
): Promise<CheckoutWatchRelease> {
  return hub.acquire(root, request);
}

/**
 * The checkouts someone reads now: a watch on each is open or opening in this
 * process, keyed by the root its readers passed (not normalized — match on
 * what names the checkout, e.g. its basename). Per-checkout state whose
 * lifetime follows its readers (git's fsmonitor daemon —
 * `conversations/workspace/worktree`) asks this before it lets one go.
 */
export function watchedCheckoutRoots(): string[] {
  return hub.roots();
}

/**
 * Hear every checkout whose first reader came (its watch opened), from now
 * until the returned function runs — and, at once, every checkout already
 * watched. A checkout's later readers share its watch and are not heard
 * again; one whose readers all left and came back is. The listener runs
 * inside the watch's open: a throw fails that open (its readers' acquires
 * reject), so keep it to queueing work.
 */
export function onCheckoutWatchOpened(
  listener: (root: string) => void,
): () => void {
  return hub.onOpened(listener);
}
