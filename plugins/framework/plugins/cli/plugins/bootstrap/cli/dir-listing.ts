/**
 * The workspace roots' directory listing, kept between runs so a walk touches
 * only what changed.
 *
 * `ensureDeps` runs in EVERY `./equin` process, and the set of dep inputs it
 * fingerprints is "every `package.json` (and `provision/index.ts`) at any depth
 * under the workspace roots". Finding them was a readdir of every directory
 * under `plugins/` — 8,307 dirs and 19.7k files on 2026-11-06, ~0.5 s of mostly
 * sys time per process, twice per build (the build and its check child).
 *
 * Two layers make the walk follow the change instead of the tree:
 *
 * 1. **A change source says which paths moved** since the record was written
 *    (`ChangeSource`; in production git's fsmonitor daemon, `./fsmonitor-changes.ts`,
 *    which hears FSEvents for the checkout and answers "what changed since this
 *    token?"). With an answer, only the directories it names (a changed path's
 *    parent, and the path itself when it is a directory) are stat'ed; every
 *    other directory's listing — and its kept files' fingerprints — is served
 *    from the record untouched. 11,366 directories on 2026-12-21 were stat'ed
 *    on every call before this layer: ~0.13 s CPU, 0.5–1 s wall on a loaded
 *    host.
 * 2. **A directory's stat stamp `(ino, mtime, ctime)` says whether its listing
 *    moved.** A directory's entries can only change by an entry being added,
 *    removed or renamed in it, and each of those moves the directory's own
 *    mtime and ctime. ctime cannot be set by a user, so a tool that restores an
 *    old mtime still moves the stamp; the inode catches a directory swapped for
 *    another by rename. When the change source cannot answer (no daemon, a
 *    token it did not issue, a resync after dropped events), every directory is
 *    stat'ed and only the ones whose stamp moved are re-listed — the walk this
 *    module did before the change source.
 *
 * A directory the answer names ITSELF (created, removed, renamed — adding or
 * editing a file names only the file) has its whole subtree stat'ed rather
 * than trusted, as git reads such a path: a tree moved in reports an event for
 * its root only, never for what is inside it, and one moved out, edited and
 * moved back keeps its inode. So does a directory whose inode is not the one
 * the record knew.
 *
 * The record is an optimisation of the walk, never a source of truth: what it
 * returns is exactly what a full walk would, a missing or unreadable record is
 * a full walk, and it lives inside `node_modules` beside the deps stamp, so
 * removing `node_modules` drops it too.
 *
 * PRE-INSTALL-SAFE, like `ensure-deps.ts`: node builtins, relative modules and
 * `@plugins/*` aliases only.
 */
import { type Dirent, renameSync, type Stats, writeFileSync } from "node:fs";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { dirname, join } from "node:path";

/** Bumped when the record's shape changes; another version reads as none. */
const LISTING_VERSION = 2;

/**
 * Past this many changed paths in one answer the record is rewritten even when
 * no listing moved, so its token advances and the next answer starts from
 * here. Below it, an answer that moved nothing leaves the record (and its
 * token) alone: re-reading a few hundred paths next time costs less than
 * rewriting ~1.8 MB of record each call.
 */
const REPLAY_BOUND = 2_000;

/**
 * What changed under the walked tree since the record's token, as the change
 * source answers it. The ONE question the walk asks it.
 */
export type TreeChanges =
  /**
   * Exactly these paths (repo-relative, a directory possibly ending in `/`)
   * may have changed since the token the walk passed; `token` covers every
   * change after the moment this answer was made.
   */
  | { kind: "since"; token: string; paths: readonly string[] }
  /**
   * Anything may have changed: no source, no token, or one the source did not
   * issue. `token`, when known, covers every change after this answer.
   */
  | { kind: "unknown"; token: string | null };

/** Asks what changed since `token` (`null`: the record holds none). */
export type ChangeSource = (token: string | null) => Promise<TreeChanges>;

/** A source that never knows: every walk stats every directory. */
export const NO_CHANGE_SOURCE: ChangeSource = () =>
  Promise.resolve({ kind: "unknown", token: null });

/** One directory's listing, as last read. */
interface DirRecord {
  /** `ino:mtimeNs:ctimeNs` of the directory when it was read. */
  stamp: string;
  /** Subdirectories to descend into (names; skipped names already removed). */
  dirs: string[];
  /** Plain files among the walk's `keepNames`: name → `fileFingerprint`. */
  files: Record<string, string>;
}

interface ListingFile {
  version: number;
  /**
   * What the listings were filtered by (`keepNames` and `skip`, sorted). Part
   * of what each listing means: a record made under another filter is no
   * record, so a name added to the filter is never served a listing that
   * dropped it.
   */
  filter: string;
  /** The change source's token the listings are current as of, if any. */
  token: string | null;
  /** Keyed by the directory's path relative to the repo root. */
  dirs: Record<string, DirRecord>;
}

/** One kept plain file under the roots. */
export interface WalkedFile {
  /** Repo-relative path. */
  rel: string;
  /** `fileFingerprint` of the file as last stat'ed. */
  fingerprint: string;
}

/** What a walk saw: every kept plain file under the roots. */
export interface WalkedFiles {
  files: WalkedFile[];
  /** Directories stat'ed this run (the rest were served from the record). */
  statted: number;
  /** Directories listed by readdir this run. */
  relisted: number;
  /** Directories visited (stat'ed or served). */
  visited: number;
  /** Whether the change source answered with the paths that moved. */
  changes: TreeChanges["kind"];
}

/**
 * A file's `(mtimeMs, size)` — the fingerprint the deps signature hashes, ONE
 * spelling for both the walk's record and `ensure-deps`' own stats.
 */
export function fileFingerprint(st: Stats): string {
  return `${st.mtimeMs}\t${st.size}`;
}

function filterKey(
  keepNames: ReadonlySet<string>,
  skip: ReadonlySet<string>,
): string {
  return JSON.stringify([[...keepNames].sort(), [...skip].sort()]);
}

interface Listing {
  token: string | null;
  dirs: Record<string, DirRecord>;
}

const NO_LISTING: Listing = { token: null, dirs: {} };

function readListing(path: string, filter: string): Listing {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return NO_LISTING;
    throw err;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ListingFile>;
    if (
      parsed.version !== LISTING_VERSION ||
      parsed.filter !== filter ||
      typeof parsed.dirs !== "object" ||
      parsed.dirs === null
    )
      return NO_LISTING;
    return {
      token: typeof parsed.token === "string" ? parsed.token : null,
      dirs: parsed.dirs,
    };
  } catch (err) {
    // A torn or foreign record says nothing about the tree: the sound reading
    // is "no record", i.e. a full walk — never a smaller answer.
    if (err instanceof SyntaxError) return NO_LISTING;
    throw err;
  }
}

function writeListing(path: string, filter: string, listing: Listing): void {
  // Never creates its directory: the record lives inside `node_modules`, and
  // a `node_modules` holding only it would read as installed to whoever
  // populates a fresh checkout (the worktree's pooled dep store adoption).
  // With no directory the walk simply was a full one, and is next time.
  if (!existsSync(dirname(path))) return;
  const temp = `${path}.tmp.${process.pid}`;
  const body: ListingFile = {
    version: LISTING_VERSION,
    filter,
    token: listing.token,
    dirs: listing.dirs,
  };
  writeFileSync(temp, JSON.stringify(body));
  renameSync(temp, path);
}

/** What an answer says must be looked at again. */
interface Dirty {
  /**
   * Each changed path's parent: its entry there may have come, gone or
   * changed, so the directory and its kept files are stat'ed again.
   */
  parents: Set<string>;
  /**
   * Each changed path itself: when it is a directory it was created, removed
   * or renamed, so nothing under it may be served from the record.
   */
  named: Set<string>;
}

function dirtyDirs(paths: readonly string[]): Dirty {
  const dirty: Dirty = { parents: new Set(), named: new Set() };
  for (const raw of paths) {
    const p = raw.endsWith("/") ? raw.slice(0, -1) : raw;
    dirty.named.add(p);
    const slash = p.lastIndexOf("/");
    dirty.parents.add(slash === -1 ? "" : p.slice(0, slash));
  }
  return dirty;
}

/**
 * Every plain file under `roots` (repo-relative directories, `""` = the root)
 * whose name is in `keepNames`, with its fingerprint, skipping directories
 * named in `skip` and never following a symlink — the same answer as a
 * recursive readdir walk plus a stat of each kept file, touching only what
 * `changes` says moved since `listingPath` was last written under the same
 * filter (every directory's stat when it cannot say). Writes the record back
 * when anything in it moved, or the source issued a token the record does not
 * hold and the old one cannot serve (only when the record's directory exists;
 * atomically: concurrent processes each write a complete record, the last
 * rename wins, and each record is consistent with its own token).
 *
 * The source is asked BEFORE anything is read, so a change racing the walk
 * lands after the answer's token and is named again next time.
 *
 * A directory that vanishes mid-walk is skipped (`ENOENT`), as the walk did:
 * codegen and the `dist.*` swap rename directories under `plugins/`.
 */
export async function walkFilesWithListing(
  root: string,
  roots: readonly string[],
  skip: ReadonlySet<string>,
  keepNames: ReadonlySet<string>,
  listingPath: string,
  changes: ChangeSource,
): Promise<WalkedFiles> {
  const filter = filterKey(keepNames, skip);
  const prev = readListing(listingPath, filter);
  const answer = await changes(prev.token);
  // A record without a token was never kept current by a source: nothing in
  // it may be trusted without its stat, whatever the source answers now.
  const dirty =
    answer.kind === "since" && prev.token !== null
      ? dirtyDirs(answer.paths)
      : null;
  const next: Record<string, DirRecord> = {};
  const files: WalkedFile[] = [];
  let moved = false;
  let statted = 0;
  let relisted = 0;
  let visited = 0;

  /**
   * `trusted`: this directory's record may be served without a stat unless the
   * answer names it. False once a directory above was new or swapped (or the
   * source could not answer): its subtree's records describe another tree.
   */
  const visit = (rel: string, trusted: boolean): void => {
    const abs = rel === "" ? root : join(root, rel);
    const prevRecord = prev.dirs[rel];
    const named = dirty?.named.has(rel) === true;
    if (
      trusted &&
      prevRecord !== undefined &&
      !named &&
      !dirty?.parents.has(rel)
    ) {
      visited++;
      next[rel] = prevRecord;
      for (const [name, fingerprint] of Object.entries(prevRecord.files)) {
        files.push({ rel: rel === "" ? name : `${rel}/${name}`, fingerprint });
      }
      for (const name of prevRecord.dirs)
        visit(rel === "" ? name : `${rel}/${name}`, true);
      return;
    }

    let st;
    try {
      st = statSync(abs, { bigint: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") return;
      throw err;
    }
    if (!st.isDirectory()) return;
    statted++;
    visited++;
    const stamp = `${st.ino}:${st.mtimeNs}:${st.ctimeNs}`;
    let dirs: string[];
    let names: string[];
    if (prevRecord !== undefined && prevRecord.stamp === stamp) {
      dirs = prevRecord.dirs;
      names = Object.keys(prevRecord.files);
    } else {
      let entries: Dirent[];
      try {
        entries = readdirSync(abs, { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
        throw err;
      }
      relisted++;
      dirs = [];
      names = [];
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!skip.has(entry.name)) dirs.push(entry.name);
        } else if (entry.isFile() && keepNames.has(entry.name)) {
          // Plain files only: a symlinked dir is never followed, which is what
          // keeps the walk cycle-free.
          names.push(entry.name);
        }
      }
    }
    // The kept files of a directory looked at again are stat'ed again: a
    // content edit moves the file, never its directory's stamp.
    const kept: Record<string, string> = {};
    for (const name of names) {
      const fst = statSync(join(abs, name), { throwIfNoEntry: false });
      if (fst === undefined || !fst.isFile()) continue;
      const fingerprint = fileFingerprint(fst);
      kept[name] = fingerprint;
      files.push({ rel: rel === "" ? name : `${rel}/${name}`, fingerprint });
    }
    const record: DirRecord = { stamp, dirs, files: kept };
    if (!sameRecord(prevRecord, record)) moved = true;
    next[rel] = record;
    // A directory that is new, named itself, or not the inode the record knew
    // holds a tree the record may never have seen: stat all of it.
    const sameDir =
      prevRecord !== undefined &&
      !named &&
      inoOf(prevRecord.stamp) === String(st.ino);
    for (const name of dirs)
      visit(rel === "" ? name : `${rel}/${name}`, trusted && sameDir);
  };
  for (const r of roots) visit(r, dirty !== null);

  const dropped = Object.keys(prev.dirs).some((k) => !(k in next));
  const tokenMoved = answer.token !== prev.token;
  const mustAdvance =
    answer.kind === "unknown" ||
    prev.token === null ||
    answer.paths.length > REPLAY_BOUND;
  if (moved || dropped || (tokenMoved && mustAdvance)) {
    writeListing(listingPath, filter, { token: answer.token, dirs: next });
  }
  return { files, statted, relisted, visited, changes: answer.kind };
}

/** The inode a `DirRecord.stamp` was taken of. */
function inoOf(stamp: string): string {
  return stamp.slice(0, stamp.indexOf(":"));
}

function sameRecord(a: DirRecord | undefined, b: DirRecord): boolean {
  if (a === undefined || a.stamp !== b.stamp) return false;
  if (a.dirs.length !== b.dirs.length) return false;
  for (let i = 0; i < a.dirs.length; i++)
    if (a.dirs[i] !== b.dirs[i]) return false;
  const ak = Object.keys(a.files);
  const bk = Object.keys(b.files);
  if (ak.length !== bk.length) return false;
  for (const k of bk) if (a.files[k] !== b.files[k]) return false;
  return true;
}
