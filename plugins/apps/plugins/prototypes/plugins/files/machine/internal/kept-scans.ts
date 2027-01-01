import {
  readText,
  relPath,
  type RelPath,
} from "@plugins/infra/plugins/paths/plugins/data-files/core";
import { systemOrigin } from "@plugins/infra/plugins/request-origin/core";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { sourceDigest } from "@plugins/packages/plugins/source-digest/server";
import { realpath } from "@plugins/packages/plugins/timed-fs/core";
import {
  journalChangesSince,
  journalCursor,
  type JournalCursor,
} from "@plugins/infra/plugins/file-watcher/server";
import { isAbsolute, join, relative, sep } from "node:path";
import { isMain } from "@plugins/infra/plugins/runtime-identity/core";
import { z } from "zod";
import { prototypesDir } from "@plugins/apps/plugins/prototypes/data-dirs";
import type { KeptScansStore, TreeChanges } from "../../server";
import { keptListingCode } from "../../shared/kept-listings";
import { keptScanCode } from "../../shared/kept-scans";
import { keptScansFiles } from "../../server/internal/kept-scans-root";

/**
 * A kept file nobody wrote for this long is taken for code no backend runs any
 * more. Scans are written only when one was read, so a week without an edit
 * can drop live ones: one read of every folder's bytes at the next restart.
 */
const STALE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Past this many volume events since the mark, the load lists the tree instead
 * of replaying: a replay grows with the volume's activity without end, where a
 * listing is bounded by the tree. Replays measured on main's machine
 * (2027-01-01, loaded 11–22): 1M ids 93 ms, 10M 0.7 s, 40M 5.1 s, 80M 9.5 s.
 * Listing ~230 folders took 2.8–8.2 s on main's most loaded restarts
 * (2026-12-18), and on 2027-01-01 a restarted gallery answered in 1.4–1.8 s
 * either way, so which is cheaper just past the bound depends on the load; far
 * past it, listing always is. A busy hour is
 * ~7–18M ids: main's 5-min mark never gets near it.
 */
const MAX_REPLAY_EVENTS = 10_000_000n;

const writer = systemOrigin("prototypes kept scans");

/**
 * The desktop's kept records, two files in the cache root, each written whole
 * and atomically by the mount:
 *
 * - `listings-<digest>.json`, the digest of the LISTING code
 *   (`keptListingCode`, a handful of small files): every folder's listing and
 *   the journal mark they hold as of. Written by main alone, whose
 *   `prototypes.checkpoint-records` job moves the mark every few minutes; read
 *   by every backend. Any other backend's mark is its boot's, moved by nobody,
 *   and a restart replaying from it pays for the volume's whole activity
 *   since.
 * - `scans-<digest>.json`, the digest of the SCANNING code (`keptScanCode`):
 *   the scans, each under its listing key, so every checkout reads only what
 *   its own code wrote and two with the same code share one file. They hold no
 *   mark, so any backend's are as good as another's: a worktree writes the
 *   first file of its code (main's first boot on that code then reads no
 *   folder's bytes), main replaces it — one writer after that, not one per
 *   backend for every edit.
 *
 * The journal is FSEvents' history over the prototypes dir (`infra/file-watcher`'s
 * `journalCursor` / `journalChangesSince`): a replay costs the whole volume's
 * events since the mark, whatever the dir's own activity. Fail-closed: where
 * the journal cannot vouch (not FSEvents, the dir replaced, the mark over a
 * week old, dropped events, the dir itself named), or the mark is too far
 * behind to replay ({@link MAX_REPLAY_EVENTS}), the records list the whole tree.
 */
export const diskKeptScans: KeptScansStore = {
  readListings: async () => readKept(await listingsFile()),
  async writeListings(encoded) {
    if (!isMain()) return;
    await keptScansFiles.write(await listingsFile(), encoded, { writer });
  },
  readScans: async () => readKept(await scansFile()),
  async writeScans(encoded) {
    const file = await scansFile();
    if (!isMain() && (await keptScansFiles.stat(file)).kind !== "missing")
      return;
    await keptScansFiles.write(file, encoded, { writer });
    await dropStale(new Set([file, await listingsFile()]));
  },
  async mark() {
    const root = await treeRoot();
    if (root === null) return null;
    const cursor = await journalCursor(root);
    return cursor.kind === "cursor" ? JSON.stringify(cursor.cursor) : null;
  },
  async changedSince(mark) {
    const root = await treeRoot();
    if (root === null) return { kind: "unknown", reason: "the tree is gone" };
    const cursor: JournalCursor = CursorSchema.parse(JSON.parse(mark));
    // A mark of another root (the data dir moved) vouches for nothing here.
    if (cursor.root !== root)
      return { kind: "unknown", reason: `the mark is of ${cursor.root}` };
    const replay = await journalChangesSince(cursor, {
      // Every checkpoint commits under `_history/` (a git repo per prototype):
      // names no listing depends on.
      ignore: [join(root, "_history")],
      maxEvents: MAX_REPLAY_EVENTS,
    });
    if (replay.kind === "unknown") return replay;
    return topLevelNames(root, replay.paths);
  },
};

/** The journal mark as `mark` writes it: file-watcher's `JournalCursor`. */
const CursorSchema = z.object({
  root: z.string(),
  dev: z.number(),
  ino: z.number(),
  eventId: z.string(),
  takenAt: z.number(),
  snapshot: z.string(),
});

/**
 * The prototypes dir by its real path — what FSEvents names (the journal
 * refuses a root that is not its own real path). `null` while there is no
 * such dir (a restore replacing it): no journal to keep a mark in, the records
 * list it as it is.
 */
async function treeRoot(): Promise<string | null> {
  try {
    return await realpath(prototypesDir.path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** The top-level entries `paths` fall under; the root itself named is a change the names cannot say. */
export function topLevelNames(
  root: string,
  paths: readonly string[],
): TreeChanges {
  const names = new Set<string>();
  for (const path of paths) {
    const rel = relative(root, path);
    if (rel === "")
      return { kind: "unknown", reason: "the journal names the tree's root" };
    if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
      throw new Error(`the journal of ${root} named ${path}, outside it`);
    names.add(rel.split(sep)[0]!);
  }
  return { kind: "changed", names };
}

async function listingsFile() {
  return relPath(`listings-${await sourceDigest([keptListingCode])}.json`);
}

async function scansFile() {
  return relPath(`scans-${await sourceDigest([keptScanCode])}.json`);
}

async function readKept(file: RelPath): Promise<string | null> {
  const read = await readText(keptScansFiles, file);
  return read.kind === "missing" ? null : read.text;
}

/** Drop every file but `current`'s unwritten for {@link STALE_MS}. */
async function dropStale(current: ReadonlySet<string>): Promise<void> {
  const listed = await keptScansFiles.list(relPath());
  if (listed.kind === "missing") return;
  // Against the files' mtimes, which are wall instants.
  const now = wallNow("retention");
  for (const entry of listed.entries) {
    if (entry.kind !== "file" || !entry.name.endsWith(".json")) continue;
    if (current.has(entry.name) || now - entry.mtimeMs < STALE_MS) continue;
    await keptScansFiles.remove(relPath(entry.name), {
      writer,
      recursive: false,
    });
  }
}
