import { GitError, runGit, tryRunGit } from "./run-git";

// `git diff <commit>` over a whole checkout is never cheap: for every tracked
// file it checks that no parent directory became a symlink
// (`has_symlink_leading_path`), one lstat per directory of the tree (~11k on
// this repo), whatever fsmonitor and the index already vouch for. 60 ms with the
// machine's file cache warm, 460–970 ms cold — and a checkout someone just
// opened is cold. A diff limited to paths looks at those paths only. So a
// reader says which paths can differ, which it already knows:
//
//   working tree ≠ base  ⇒  the branch changed it (base..HEAD), or it is dirty
//                           against HEAD (`git status`, already read)
//
// Both halves must speak of the SAME HEAD: a commit landing between them moves
// a path from "dirty" to "committed", and a reader that asked for the committed
// half first and the dirty half last sees it in neither — a change read as a clean
// checkout. `underOneHead` says whether they did, and `diffWorktree` asks again
// once it is done: another commit checked out by then differs in other paths.
// Unseen, for one read: HEAD moving away and back to the same commit between two
// asks, and a switch that wrote its files but has not moved HEAD yet.

// Each path is matched against each index entry, so a limited diff costs
// ~2–3 ms per path: 0.25 s for 100, 0.6–0.8 s for 500, 1.4–2.2 s for 1,000
// (32,751 entries), by which point the whole-checkout walk is cheaper.
const MAX_PATHSPECS = 200;

/** HEAD's commit; null on an unborn branch. */
async function readHead(worktreePath: string): Promise<string | null> {
  const args = ["rev-parse", "--verify", "--quiet", "HEAD"];
  const r = await tryRunGit(args, worktreePath);
  if (r.ok) return r.stdout.trim();
  if (r.exitCode === 1) return null;
  throw new GitError({ args, cwd: worktreePath, ...r });
}

/** What {@link underOneHead} read, and HEAD as it left it. */
export interface HeadRead<T> {
  value: T;
  /** HEAD's commit once the read ended; null on an unborn branch. */
  head: string | null;
  /**
   * HEAD moved while it was read: `value` may mix two commits, so no list of
   * changed paths built from it is complete — hand {@link diffWorktree}
   * `"unknown"`.
   */
  moved: boolean;
}

/**
 * Run `read` (a `git status`, and what goes with it) and say whether HEAD held
 * still meanwhile. HEAD is read before and after: a status names no commit it
 * compared against that could be trusted instead (`branch.oid` is read before
 * the index is compared with HEAD, which is resolved anew).
 */
export async function underOneHead<T>(
  worktreePath: string,
  read: (head: string | null) => Promise<T>,
): Promise<HeadRead<T>> {
  const before = await readHead(worktreePath);
  const value = await read(before);
  const head = await readHead(worktreePath);
  return { value, head, moved: head !== before };
}

/**
 * The paths whose content the commits `base` and `head` disagree on (a rename:
 * both names). `head` is the commit the `git status` beside it was read under
 * ({@link underOneHead}), never the name `HEAD`.
 */
export async function committedPaths(
  worktreePath: string,
  base: string,
  head: string,
): Promise<string[]> {
  const out = await runGit(
    ["diff-tree", "-r", "-z", "--name-only", "--no-renames", base, head],
    worktreePath,
  );
  return out.split("\0").filter((path) => path !== "");
}

/**
 * Whether `path`, given as an argument, still names the file git listed. Not
 * one that is not UTF-8 (decoded with U+FFFD), nor one stored decomposed: on
 * macOS git composes its arguments (`core.precomposeUnicode`), and would match
 * nothing. Only the whole diff shows those.
 */
function nameable(path: string): boolean {
  return !path.includes("\uFFFD") && path === path.normalize("NFC");
}

/** The paths that can differ from the base, and the HEAD they were read under. */
export interface ChangedPaths {
  head: string;
  /**
   * {@link committedPaths} plus the tracked paths `git status` lists (a rename:
   * both names). A path left out is a change left out; only an untracked one
   * may be (a diff never shows it).
   */
  paths: Iterable<string>;
}

/**
 * `git diff <options> <base>` of the working tree, given every path that can
 * differ from `base` ({@link ChangedPaths}). The output is the whole diff's, byte
 * for byte, rename and copy detection included — both only ever pair changed
 * paths (never pass `--find-copies-harder`). No path: no diff, no spawn.
 *
 * The whole diff runs instead when the paths cannot be told (`"unknown"`), and
 * when HEAD is no longer `head` once the limited one ended.
 */
export async function diffWorktree(
  worktreePath: string,
  base: string,
  changed: ChangedPaths | "unknown",
  options: readonly string[],
): Promise<string> {
  const whole = () => runGit(["diff", ...options, base], worktreePath);
  if (changed === "unknown") return whole();
  const paths = [...new Set(changed.paths)];
  if (paths.length === 0) return "";
  if (paths.length > MAX_PATHSPECS || !paths.every(nameable)) return whole();
  const limited = await runGit(
    ["--literal-pathspecs", "diff", ...options, base, "--", ...paths],
    worktreePath,
  );
  return (await readHead(worktreePath)) === changed.head ? limited : whole();
}
