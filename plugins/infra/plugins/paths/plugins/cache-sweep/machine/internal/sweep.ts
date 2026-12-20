import { rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  CacheSweep,
  InProgressEntries,
} from "@plugins/infra/plugins/paths/core";
import { exists, readdir, stat } from "@plugins/packages/plugins/timed-fs/core";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CacheEntry {
  name: string;
  /** A file's size; a folder weighs 0. */
  bytes: number;
  /** Its mtime: a reader touches what it uses, so this is when it was last used. */
  lastUsedMs: number;
  folder: boolean;
}

export interface Eviction {
  name: string;
  /** `unused` (past the age), `over-cap`, or the in-progress rule's label. */
  reason: string;
  bytes: number;
  folder: boolean;
}

function ruleOf(
  sweep: CacheSweep,
  name: string,
): InProgressEntries | undefined {
  return sweep.inProgress?.find((rule) => rule.match.test(name));
}

/**
 * Which entries to remove: in-progress entries whose writer is dead (older
 * than their rule's `abandonedAfterMs`), every other file unused for
 * `unusedForDays`, then the least recently used until the rest total
 * `maxBytes`. A live in-progress entry is kept and counts toward the total,
 * but is never chosen to make room.
 */
export function selectEvictions(
  entries: readonly CacheEntry[],
  sweep: CacheSweep,
  nowMs: number,
): Eviction[] {
  const unusedMs = sweep.unusedForDays * DAY_MS;
  const out: Eviction[] = [];
  const kept: { entry: CacheEntry; inProgress: boolean }[] = [];
  const evict = (e: CacheEntry, reason: string) =>
    out.push({ name: e.name, reason, bytes: e.bytes, folder: e.folder });
  for (const e of entries) {
    const age = nowMs - e.lastUsedMs;
    const rule = ruleOf(sweep, e.name);
    if (rule) {
      if (age > rule.abandonedAfterMs) evict(e, rule.label);
      else kept.push({ entry: e, inProgress: true });
    } else if (age > unusedMs) evict(e, "unused");
    else kept.push({ entry: e, inProgress: false });
  }
  if (sweep.maxBytes === undefined) return out;
  let total = kept.reduce((sum, k) => sum + k.entry.bytes, 0);
  for (const { entry } of kept
    .filter((k) => !k.inProgress)
    .sort((a, b) => a.entry.lastUsedMs - b.entry.lastUsedMs)) {
    if (total <= sweep.maxBytes) break;
    evict(entry, "over-cap");
    total -= entry.bytes;
  }
  return out;
}

/**
 * The dir's top level as the sweep weighs it: every file, plus each folder an
 * in-progress rule takes folders for. Other folders are not the sweep's.
 */
async function listEntries(
  dir: string,
  sweep: CacheSweep,
): Promise<CacheEntry[]> {
  if (!(await exists(dir))) return [];
  const dirents = await readdir(dir, { withFileTypes: true });
  const listed = await Promise.all(
    dirents.map(async (d): Promise<CacheEntry | null> => {
      const folder = d.isDirectory();
      if (!d.isFile() && !(folder && ruleOf(sweep, d.name)?.folders === true))
        return null;
      try {
        const st = await stat(join(dir, d.name));
        return {
          name: d.name,
          bytes: folder ? 0 : st.size,
          lastUsedMs: st.mtimeMs,
          folder,
        };
      } catch (err) {
        // Removed since the listing (a write finishing, another sweep):
        // nothing to weigh.
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    }),
  );
  return listed.filter((e): e is CacheEntry => e !== null);
}

export interface SweepResult {
  removed: number;
  removedBytes: number;
  keptBytes: number;
}

/** Sweep one cache dir by its declared bound. A missing dir is an empty one. */
export async function sweepCacheDir(
  dir: string,
  sweep: CacheSweep,
  nowMs: number,
): Promise<SweepResult> {
  const entries = await listEntries(dir, sweep);
  const evictions = selectEvictions(entries, sweep, nowMs);
  // A file being served while it is removed is fine: the open file outlives
  // its name, and the next request rebuilds it (a cache holds nothing else).
  for (const e of evictions)
    await rm(join(dir, e.name), { recursive: e.folder, force: true });
  const removedBytes = evictions.reduce((sum, e) => sum + e.bytes, 0);
  const totalBytes = entries.reduce((sum, e) => sum + e.bytes, 0);
  return {
    removed: evictions.length,
    removedBytes,
    keptBytes: totalBytes - removedBytes,
  };
}
