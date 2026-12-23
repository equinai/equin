import { lstat } from "@plugins/packages/plugins/timed-fs/core";
import { resolve } from "node:path";
import {
  committedPaths,
  runGit,
  underOneHead,
} from "@plugins/primitives/plugins/commit-list/server";
import { type DirtyEntry, editedFilesEtag, parsePorcelainZ } from "./edited-files-etag";

// lstat one dirty path for its (mtime, size) — git's stat-cache dirty signal.
// A deleted/vanished path (status "D", or a race) can't be stat'd; ENOENT is the
// expected case there, so we degrade to -1 sentinels (which still flip the ETag on
// a present→deleted transition — the porcelain code changes too). Any OTHER error
// is unexpected and re-thrown so it fails loudly rather than serving a signature
// built on a silent read failure.
async function statEntry(
  worktreePath: string,
  entry: { code: string; path: string },
): Promise<DirtyEntry> {
  try {
    const st = await lstat(resolve(worktreePath, entry.path));
    return { code: entry.code, path: entry.path, mtimeMs: st.mtimeMs, size: st.size };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    return { code: entry.code, path: entry.path, mtimeMs: -1, size: -1 };
  }
}

/**
 * What one `git status` (and the merge-base beside it) says about a worktree —
 * read ONCE per pass and shared: `computeEditedFiles` layers the dirty entries
 * over the branch diff, and `editedFilesSignatureOf` fingerprints them.
 */
export interface EditedFilesFacts {
  /** HEAD's commit, as the read ended. */
  head: string;
  mergeBase: string;
  /**
   * The paths the branch's commits changed: `mergeBase..head`. `"unknown"` when
   * HEAD moved while the facts were read (a commit landing under the status):
   * a change may then be in neither list, so only a whole diff tells.
   */
  committed: readonly string[] | "unknown";
  /** `git status --porcelain --no-renames -uall -z`'s entries: raw paths, never C-quoted. */
  dirty: ReadonlyArray<{ code: string; path: string }>;
}

/**
 * `merge-base main HEAD`: what the edited files are measured against — and the
 * one input of the list that `refs/heads/main` moving can change.
 */
export async function readMergeBase(
  worktreePath: string,
  head = "HEAD",
): Promise<string> {
  return (await runGit(["merge-base", "main", head], worktreePath)).trim();
}

async function readBranchPaths(
  worktreePath: string,
  head: string,
): Promise<{ mergeBase: string; committed: string[] }> {
  const mergeBase = await readMergeBase(worktreePath, head);
  return {
    mergeBase,
    committed: await committedPaths(worktreePath, mergeBase, head),
  };
}

/**
 * Read the facts: `merge-base main HEAD`, then the branch's own paths, ‖ the
 * dirty entries. Ungated (no
 * heavy slot) — the status walk is the expensive half of a probe, so each pass
 * or probe reads it once and hands it on. runGit throws on failure (never a
 * manufactured value), so a failed read can never stand in for a clean tree.
 *
 * The entries are exactly `git status --porcelain --no-renames -uall -z`'s,
 * read as `-unormal` plus an `ls-files --cached --others` of each untracked directory it
 * names: `-uall` matches every path of the checkout against the excludes (~3×
 * the paths a `-unormal` walk visits on this repo, 0.7 s vs 0.2 s), where the
 * two-step read walks only the untracked directories again. An embedded repo
 * stays one `dir/` entry either way.
 */
export async function readEditedFilesFacts(
  worktreePath: string,
): Promise<EditedFilesFacts> {
  const read = await underOneHead(worktreePath, (at) =>
    Promise.all([
      // An unborn branch has no merge-base: git says so, and it throws.
      readBranchPaths(worktreePath, at ?? "HEAD"),
      runGit(
        [
          "status",
          "--porcelain",
          "--no-renames",
          "--untracked-files=normal",
          "-z",
        ],
        worktreePath,
      ),
    ]),
  );
  const [branch, statusZ] = read.value;
  if (read.head === null) {
    throw new Error(`[edited-files] ${worktreePath}: HEAD names no commit`);
  }
  const base = {
    head: read.head,
    mergeBase: branch.mergeBase,
    committed: read.moved ? ("unknown" as const) : branch.committed,
  };
  const entries = parsePorcelainZ(statusZ);
  const untrackedDirs = entries
    .filter((e) => e.code === "??" && e.path.endsWith("/"))
    .map((e) => e.path);
  if (untrackedDirs.length === 0) {
    return { ...base, dirty: entries };
  }
  // `--cached` too, tagged by `-t` (`?` untracked, else in the index): a file
  // staged since the status is no longer an "other", and would be in neither.
  const listedZ = await runGit(
    [
      // A folder may be named like pathspec magic (`:d`, `:!x`).
      "--literal-pathspecs",
      "ls-files",
      "-z",
      "-t",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...untrackedDirs,
    ],
    worktreePath,
  );
  const expanded = listedZ
    .split("\0")
    .filter((row) => row !== "")
    .map((row) => ({
      code: row.startsWith("? ") ? "??" : "A ",
      path: row.slice(2),
    }));
  const dirs = new Set(untrackedDirs);
  return {
    ...base,
    dirty: [
      ...entries.filter((e) => !(e.code === "??" && dirs.has(e.path))),
      ...expanded,
    ],
  };
}

/**
 * The CONTENT signature of `edited-files` for one worktree, over facts already
 * read — the unwatched path's fingerprint in the watched memo
 * (edited-files-cache.ts).
 *
 * It is a faithful, conservative over-approximation: it changes whenever
 * `computeEditedFiles`' value could change (serving stale is a correctness bug;
 * a needless recompute is merely a missed optimization).
 *
 *   - `(head, mergeBase)` covers the committed branch diff. Both name
 *     immutable trees, so a commit/amend/rebase moves head and a `main`
 *     advance moves mergeBase. A porcelain-only signature would MISS an amend
 *     that leaves the working tree clean.
 *   - The per-dirty-file `(code, lstat mtimeMs+size)` covers the uncommitted
 *     working-tree changes AND their line counts. Porcelain output alone is NOT
 *     enough: a file already `M` can gain more edits while its status line stays
 *     identical, yet its numstat (and thus the value) changes. Folding in git's
 *     own stat-cache dirty signal catches that with one `lstat` per dirty file
 *     (no content read).
 *
 * `head` is the facts' own, never read again here: a commit landing between
 * the two would file the value of one HEAD under the next one's signature.
 *
 * Adds an `lstat` per dirty file to the facts. Ungated.
 *
 * See research/2026-07-09-global-etag-value-coproduction.md.
 */
export async function editedFilesSignatureOf(
  worktreePath: string,
  facts: EditedFilesFacts,
): Promise<string> {
  const entries = await Promise.all(
    facts.dirty.map((e) => statEntry(worktreePath, e)),
  );
  return editedFilesEtag(facts.head, facts.mergeBase, entries);
}

/**
 * The content signature read from scratch: {@link readEditedFilesFacts} then
 * {@link editedFilesSignatureOf}. For a reader keying its own memo on the
 * edited-file set (review/plugin-changes).
 *
 * This module is a LEAF on purpose: the memo declaration imports it, so it must
 * never import the memo back (import cycle).
 */
export async function editedFilesSignature(worktreePath: string): Promise<string> {
  return editedFilesSignatureOf(
    worktreePath,
    await readEditedFilesFacts(worktreePath),
  );
}
