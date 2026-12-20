import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { getMainRepoRoot } from "@plugins/infra/plugins/spawn/core";
import {
  asAppPath,
  joinAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  exists,
  existsSync,
  readFile,
  readFileSync,
  readdirSync,
  realpath,
  realpathSync,
  stat,
  statSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { LEGACY_IDS } from "@plugins/framework/plugins/product-name/core";
import {
  MAIN_SLOT_STAMP,
  SLOT_LOCK_FILE,
} from "@plugins/infra/plugins/git/plugins/main-slots/plugins/boot-lease/core";

// A checkout's ADMIN DIR: the app's own directory inside that checkout's git dir
// (`<git dir>/<lock dir>/`). Per checkout — the main checkout's git dir is
// `<root>/.git`, a linked worktree's `<common>/worktrees/<name>` — so two
// checkouts of one repository never share one, and inside the git dir so git
// never lists what it holds and no checkout of the code carries it. A main
// slot's lease and its holder records (`infra/git/main-slots`) and the
// main-slot stamp below live here.

/** The `.git` entry's two forms: a directory (a main checkout), a `gitdir:` file (a linked one). */
function gitDirFromDotGitFile(root: AppPath, text: string): AppPath {
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(text);
  if (match === null) {
    throw new Error(
      `${root}/.git is a file but names no "gitdir:" — not a git checkout git can read either`,
    );
  }
  const gitDir = match[1]!.startsWith("/") ? match[1]! : join(root, match[1]!);
  return asAppPath(gitDir);
}

/**
 * Where a main slot's lease lives (`infra/git/main-slots`): one file,
 * `<admin dir>/tree.lock`. `null` when `root` is not a git checkout.
 */
export async function checkoutLockPath(root: AppPath): Promise<AppPath | null> {
  const admin = await checkoutAdminDir(root);
  return admin === null ? null : joinAppPath(admin, SLOT_LOCK_FILE);
}

/**
 * `root`'s admin dir, or `null` when `root` is not a git checkout (a compiled
 * release, a temp copy). Never creates it.
 */
export async function checkoutAdminDir(root: AppPath): Promise<AppPath | null> {
  const dotGit = joinAppPath(root, ".git");
  if (!(await exists(dotGit))) return null;
  const gitDir = (await stat(dotGit)).isDirectory()
    ? dotGit
    : gitDirFromDotGitFile(root, await readFile(dotGit, "utf8"));
  return joinAppPath(gitDir, LEGACY_IDS.gitLockDir);
}

// ── The main-slot stamp ────────────────────────────────────────────────────
//
// A main slot (`infra/git/main-slots`) is a linked worktree main builds and
// serves from. Whether a checkout IS one is provenance, recorded when the slot
// is made: a stamp in its admin dir. `checkoutRef` reads it (a slot of the repo
// main is served from counts as main), and it cannot ask the main-slots plugin
// where its slots live — that plugin's data-dir declaration reads this barrel,
// so the edge would be a cycle. The stamp also states the fact rather than
// inferring it from a location: `git worktree remove` deletes it with the slot.

/** Record that `root` (a linked worktree just made) is a main slot. */
export async function stampMainSlot(root: AppPath): Promise<void> {
  const dir = await checkoutAdminDir(root);
  if (dir === null)
    throw new Error(`stampMainSlot: ${root} is not a git checkout`);
  await mkdir(dir, { recursive: true });
  await writeFile(
    joinAppPath(dir, MAIN_SLOT_STAMP),
    `${JSON.stringify({ stampedAt: new Date().toISOString() })}\n`,
  );
}

/** Was `root` made as a main slot ({@link stampMainSlot})? */
export async function isMainSlotCheckout(root: AppPath): Promise<boolean> {
  const dir = await checkoutAdminDir(root);
  if (dir === null) return false;
  return exists(joinAppPath(dir, MAIN_SLOT_STAMP));
}

/**
 * Is `root` a checkout no work may be done in — its repository's own main
 * checkout (where `./equin push` lands commits) or a main slot (what main is
 * built and served from)? The question a command that edits, commits or
 * upgrades asks before refusing to run on main. Unlike `checkoutRef`, it is
 * about the repository `root` belongs to, not about which repository serves
 * main: another clone's main checkout is refused too.
 */
export async function isMainCheckoutOrSlot(root: AppPath): Promise<boolean> {
  const mainRoot = await getMainRepoRoot(root);
  if (resolve(root) === resolve(mainRoot)) return true;
  return isMainSlotCheckout(root);
}

// ── Main's family: the repository main is served from, from any of its checkouts ──
//
// Main is built and served from per-commit slots (`infra/git/main-slots`), so
// "main's checkout" is not one directory: the repo's own main checkout and
// every slot are main (`checkoutRef` says so for each). A process running in
// one of them — main's backend in the slot it booted from, a supervised job it
// spawns there — publishes main's namespace, even when main's LATEST build
// wrote its spec from another slot. The repository is the identity they share:
// the git common dir.

/** The git common dir a linked worktree's git dir points at (its `commondir` file). */
function commonDirOf(gitDir: AppPath, commondirText: string): AppPath {
  return asAppPath(resolve(gitDir, commondirText.trim()));
}

/**
 * `root`'s repository — its git common dir, symlinks resolved — when `root` is
 * one of that repository's main checkouts (the repo's own main checkout, or a
 * main slot: {@link isMainSlotCheckout}); `null` for any other checkout (an
 * agent's worktree), or a directory that is no checkout.
 *
 * Sync and git-free (a few small reads, no spawn), so the deploy lookup an e2e
 * script resolves its target with can ask it before launching anything.
 */
export function mainFamilyRepoSync(root: AppPath): string | null {
  const dotGit = joinAppPath(root, ".git");
  if (!existsSync(dotGit)) return null;
  if (statSync(dotGit).isDirectory()) return realpathSync(dotGit);
  const gitDir = gitDirFromDotGitFile(root, readFileSync(dotGit, "utf8"));
  const stamp = joinAppPath(gitDir, LEGACY_IDS.gitLockDir, MAIN_SLOT_STAMP);
  if (!existsSync(stamp)) return null;
  const commondir = joinAppPath(gitDir, "commondir");
  if (!existsSync(commondir)) {
    throw new Error(
      `${root} is stamped a main slot, but its git dir ${gitDir} has no "commondir" — not a linked worktree git can read`,
    );
  }
  return realpathSync(commonDirOf(gitDir, readFileSync(commondir, "utf8")));
}

/** {@link mainFamilyRepoSync}, without holding the thread. */
export async function mainFamilyRepo(root: AppPath): Promise<string | null> {
  const dotGit = joinAppPath(root, ".git");
  if (!(await exists(dotGit))) return null;
  if ((await stat(dotGit)).isDirectory()) return realpath(dotGit);
  const gitDir = gitDirFromDotGitFile(root, await readFile(dotGit, "utf8"));
  const stamp = joinAppPath(gitDir, LEGACY_IDS.gitLockDir, MAIN_SLOT_STAMP);
  if (!(await exists(stamp))) return null;
  const commondir = joinAppPath(gitDir, "commondir");
  if (!(await exists(commondir))) {
    throw new Error(
      `${root} is stamped a main slot, but its git dir ${gitDir} has no "commondir" — not a linked worktree git can read`,
    );
  }
  return realpath(commonDirOf(gitDir, await readFile(commondir, "utf8")));
}

/**
 * The repository's main working tree — the checkout whose `.git` is the common
 * git dir, the one `./equin push` lands on — from any checkout of it: itself,
 * an agent's worktree or a main slot. A `.git` file naming a git dir with no
 * `commondir` (`git clone --separate-git-dir`, a submodule) is git's own main
 * working tree: `root`. `null` when `root` is no git checkout (a compiled
 * release, a bundle) or its repository has no main working tree (a bare repo).
 *
 * Sync and git-free (two small reads), for a hook: the guards running from a
 * main slot (a scratch agent's hooks run from the launching backend's
 * checkout) must protect and search the checkout the agent is told about,
 * not the slot (`guards/core/context.ts`).
 */
export function mainWorkingTreeSync(root: AppPath): AppPath | null {
  const dotGit = joinAppPath(root, ".git");
  if (!existsSync(dotGit)) return null;
  if (statSync(dotGit).isDirectory()) return root;
  const gitDir = gitDirFromDotGitFile(root, readFileSync(dotGit, "utf8"));
  const commondir = joinAppPath(gitDir, "commondir");
  if (!existsSync(commondir)) return root;
  const common = commonDirOf(gitDir, readFileSync(commondir, "utf8"));
  return basename(common) === ".git" ? asAppPath(dirname(common)) : null;
}

/** {@link mainWorkingTreeSync}, without holding the thread. */
export async function mainWorkingTree(root: AppPath): Promise<AppPath | null> {
  const dotGit = joinAppPath(root, ".git");
  if (!(await exists(dotGit))) return null;
  if ((await stat(dotGit)).isDirectory()) return root;
  const gitDir = gitDirFromDotGitFile(root, await readFile(dotGit, "utf8"));
  const commondir = joinAppPath(gitDir, "commondir");
  if (!(await exists(commondir))) return root;
  const common = commonDirOf(gitDir, await readFile(commondir, "utf8"));
  return basename(common) === ".git" ? asAppPath(dirname(common)) : null;
}

/**
 * Every checkout of `root`'s repository that is main: its main working tree
 * ({@link mainWorkingTreeSync}) first, then each linked worktree stamped a main
 * slot ({@link stampMainSlot}) — the code main is built from, and the code it
 * serves. Read from the repository's own worktree registry
 * (`<common dir>/worktrees/<name>/`: the stamp in its admin dir, `gitdir`
 * naming the checkout's `.git`), so no list of slots is kept anywhere and a
 * slot made or removed is seen on the next call. Empty when `root` is no git
 * checkout (a compiled release).
 *
 * Sync and git-free (one listing, a stat per linked worktree, a read per
 * slot), for a hook: the write guards refuse an agent's writes into every one
 * of these (`guards/core/context.ts`).
 */
export function mainCheckoutsSync(root: AppPath): AppPath[] {
  const dotGit = joinAppPath(root, ".git");
  if (!existsSync(dotGit)) return [];
  let common: AppPath;
  if (statSync(dotGit).isDirectory()) common = dotGit;
  else {
    const gitDir = gitDirFromDotGitFile(root, readFileSync(dotGit, "utf8"));
    const commondir = joinAppPath(gitDir, "commondir");
    common = existsSync(commondir)
      ? commonDirOf(gitDir, readFileSync(commondir, "utf8"))
      : gitDir;
  }
  const main = mainWorkingTreeSync(root);
  const checkouts: AppPath[] = main === null ? [] : [main];
  const registry = joinAppPath(common, "worktrees");
  for (const name of registryEntriesSync(registry)) {
    const entry = joinAppPath(registry, name);
    if (!existsSync(joinAppPath(entry, LEGACY_IDS.gitLockDir, MAIN_SLOT_STAMP)))
      continue;
    // `gitdir` names the slot's `.git` file — absolute, as git writes it for
    // a worktree outside the repository. An entry without one is no worktree
    // to git (`git worktree prune` drops it): one being removed, or left
    // half-removed — `gitdir` goes before the stamp — names no checkout.
    const gitdirFile = joinAppPath(entry, "gitdir");
    if (!existsSync(gitdirFile)) continue;
    const slotDotGit = resolve(entry, readFileSync(gitdirFile, "utf8").trim());
    checkouts.push(asAppPath(dirname(slotDotGit)));
  }
  return checkouts;
}

/** The names in git's worktree registry; none when it does not exist (yet, or any more). */
function registryEntriesSync(registry: AppPath): string[] {
  try {
    return readdirSync(registry);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}
