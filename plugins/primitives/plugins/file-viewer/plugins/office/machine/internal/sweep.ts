// The THIRD copy of this cache-dir sweep (after apps/prototypes/thumbnails'
// and infra/host-fs/image's): unused for 30 days, then the oldest past a cap,
// plus temp files of dead writes. Copied on purpose for now; a follow-up task
// extracts one shared cache-dir sweep primitive and moves all three onto it.
// This copy adds what this cache holds beyond plain files: work folders a
// crashed conversion left (`.tmp-work-*`) and orphaned sources.

import { rm } from "node:fs/promises";
import { join } from "node:path";
import { exists, readdir, stat } from "@plugins/packages/plugins/timed-fs/core";
import { SOURCE_ORPHAN_MS } from "./cache-state";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** A PDF (or failure record) unused for this long is removed. */
export const SWEEP_TTL_MS = 30 * DAY_MS;
/** Past the TTL pass, the oldest go until the cache is this small. */
export const SWEEP_CAP_BYTES = 1024 ** 3;
/**
 * A temp file or work folder this old belongs to a write or conversion that
 * died: a conversion is bounded at 5 minutes, and a `minutes` job's hold at an
 * hour.
 */
export const TMP_STALE_MS = 2 * HOUR_MS;

export interface CacheEntry {
  name: string;
  bytes: number;
  /** A read of a PDF touches it (at most daily), so this is when it was last used. */
  lastUsedMs: number;
}

export type EvictReason = "stale-tmp" | "orphan-source" | "ttl" | "cap";

function isTemp(name: string): boolean {
  return name.startsWith(".tmp-");
}

function isSource(name: string): boolean {
  return /\.src\.[a-z]+$/.test(name);
}

/**
 * Which entries to remove: temp files and work folders of dead writes,
 * sources no run will ever take (`SOURCE_ORPHAN_MS`, the same age the state
 * reads them `missing` at), every PDF and failure record unused for `ttlMs`,
 * then the least recently used until the rest total `capBytes`. A fresh temp
 * entry or source (work under way) is kept, and counts toward the total.
 */
export function selectEvictions(
  entries: readonly CacheEntry[],
  args: { nowMs: number; ttlMs: number; capBytes: number },
): { name: string; reason: EvictReason; bytes: number }[] {
  const out: { name: string; reason: EvictReason; bytes: number }[] = [];
  const kept: CacheEntry[] = [];
  for (const e of entries) {
    const age = args.nowMs - e.lastUsedMs;
    if (isTemp(e.name)) {
      if (age > TMP_STALE_MS)
        out.push({ name: e.name, reason: "stale-tmp", bytes: e.bytes });
      else kept.push(e);
    } else if (isSource(e.name)) {
      if (age > SOURCE_ORPHAN_MS)
        out.push({ name: e.name, reason: "orphan-source", bytes: e.bytes });
      else kept.push(e);
    } else if (age > args.ttlMs)
      out.push({ name: e.name, reason: "ttl", bytes: e.bytes });
    else kept.push(e);
  }
  let total = kept.reduce((sum, e) => sum + e.bytes, 0);
  for (const e of kept
    .filter((e) => !isTemp(e.name) && !isSource(e.name))
    .sort((a, b) => a.lastUsedMs - b.lastUsedMs)) {
    if (total <= args.capBytes) break;
    out.push({ name: e.name, reason: "cap", bytes: e.bytes });
    total -= e.bytes;
  }
  return out;
}

async function listEntries(dir: string): Promise<CacheEntry[]> {
  if (!(await exists(dir))) return [];
  const dirents = await readdir(dir, { withFileTypes: true });
  const listed = await Promise.all(
    dirents.map(async (d): Promise<CacheEntry | null> => {
      // Folders are only ever conversion work folders (`.tmp-work-*`):
      // weighed by their own mtime, their size not counted.
      if (!d.isFile() && !(d.isDirectory() && isTemp(d.name))) return null;
      try {
        const st = await stat(join(dir, d.name));
        return {
          name: d.name,
          bytes: d.isFile() ? st.size : 0,
          lastUsedMs: st.mtimeMs,
        };
      } catch (err) {
        // Removed since the listing (a conversion finishing): nothing to weigh.
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    }),
  );
  return listed.filter((e): e is CacheEntry => e !== null);
}

export async function sweepOfficePdfs(args: {
  dir: string;
  nowMs: number;
  ttlMs?: number;
  capBytes?: number;
}): Promise<{ removed: number; removedBytes: number; keptBytes: number }> {
  const entries = await listEntries(args.dir);
  const evictions = selectEvictions(entries, {
    nowMs: args.nowMs,
    ttlMs: args.ttlMs ?? SWEEP_TTL_MS,
    capBytes: args.capBytes ?? SWEEP_CAP_BYTES,
  });
  // A PDF being served while it is removed is fine: the open file outlives
  // its name, and the next open converts it again.
  for (const e of evictions)
    await rm(join(args.dir, e.name), { recursive: true, force: true });
  const removedBytes = evictions.reduce((sum, e) => sum + e.bytes, 0);
  const totalBytes = entries.reduce((sum, e) => sum + e.bytes, 0);
  return {
    removed: evictions.length,
    removedBytes,
    keptBytes: totalBytes - removedBytes,
  };
}
