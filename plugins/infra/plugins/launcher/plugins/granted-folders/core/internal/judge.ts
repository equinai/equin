// Which folder outside the write list an agent may ask the user for, and what
// approving it takes. Pure: real paths in, a verdict out.

/** What the verdict is judged against. */
export interface FolderJudgeHost {
  /** The home, by its real path. */
  home: string;
  /** The places that take Touch ID ({@link SIGNED_BELOW_HOME}), as spelled and by real path: one may be a link. */
  signed: readonly string[];
  /** Places no request may name or sit in, by real path. */
  closed: readonly ClosedPlace[];
}

export interface ClosedPlace {
  path: string;
  /** Why, as the agent reads it: "the main checkout: …". */
  why: string;
  /**
   * It stays closed inside a granted folder too (the sandbox's `denyWrite` and
   * the Write/Edit guard name it), so a folder holding it may be asked for.
   * Otherwise granting that folder would open it, and it is refused.
   */
  guarded: boolean;
}

export type FolderVerdict =
  | { kind: "askable"; level: "approved" | "signed" }
  | { kind: "refused"; why: string };

/**
 * Folders that take Touch ID, below the home: keys (`.ssh`), every app's data
 * and the grants' own record (`Library`), and Claude Code's settings, which
 * every agent's sandbox reads (`.claude`). The home itself is one too.
 */
export const SIGNED_BELOW_HOME = [".ssh", "Library", ".claude"] as const;

/**
 * Whether `path` is `folder` or below it. Compared without case: macOS disks
 * usually ignore it, so `~/library` IS `~/Library`.
 */
export function inFolder(path: string, folder: string): boolean {
  const p = path.toLowerCase();
  const d = folder.toLowerCase();
  return p === d || p.startsWith(d === "/" ? "/" : `${d}/`);
}

/** What approving a folder takes: Touch ID for a signed place, inside one, or a folder holding one. */
function folderLevel(
  folder: string,
  { home, signed }: FolderJudgeHost,
): "approved" | "signed" {
  return inFolder(home, folder) ||
    signed.some((place) => inFolder(folder, place) || inFolder(place, folder))
    ? "signed"
    : "approved";
}

/**
 * Whether `folder` (absolute, by its real path) may be asked for. `signed`
 * ones can never be allowed for good: only a click-approved grant offers
 * "Always allow".
 */
export function judgeFolder(
  folder: string,
  host: FolderJudgeHost,
): FolderVerdict {
  // The CLI's sandbox reads its write list as patterns: a name holding one of
  // these would open more than the folder the user read.
  if (/[*?[\]{}\p{Cc}]/u.test(folder))
    return {
      kind: "refused",
      why: "its name holds a character a write list cannot carry (* ? [ ] { } or a control character)",
    };
  const holdsHome = inFolder(host.home, folder);
  const isHome = holdsHome && inFolder(folder, host.home);
  if (holdsHome && !isHome)
    return {
      kind: "refused",
      why: "it holds the whole home folder: name the folder you need",
    };
  for (const { path, why, guarded } of host.closed) {
    if (inFolder(folder, path)) return { kind: "refused", why };
    if (!isHome && !guarded && inFolder(path, folder))
      return {
        kind: "refused",
        why: `it holds ${path} (${why}): name the folder you need`,
      };
  }
  return { kind: "askable", level: folderLevel(folder, host) };
}

/** `path` as a person reads it: the home as `~`. */
export function tildePath(path: string, home: string): string {
  if (path === home) return "~";
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}
