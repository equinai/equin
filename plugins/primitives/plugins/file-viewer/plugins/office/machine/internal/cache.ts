import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import { readFile, stat } from "@plugins/packages/plugins/timed-fs/core";
import { officePdfCacheDir } from "../../data-dirs";
import {
  FailureRecordSchema,
  failureName,
  pdfName,
  sourceNames,
  type CacheListing,
  type FailureRecord,
} from "./cache-state";

/** The cache folder, made if missing. */
export async function cacheDir(): Promise<string> {
  return officePdfCacheDir.ensure();
}

/** A path in the cache folder (never touches the disk). */
export function cachePath(name: string): string {
  return officePdfCacheDir.file(name);
}

async function mtimeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * What the cache holds for `key`: a stat of each of its names (a handful),
 * never a listing of the whole folder, and its failure record when there is
 * one.
 */
export async function readCacheListing(key: string): Promise<CacheListing> {
  const names = [pdfName(key), failureName(key), ...sourceNames(key)];
  const files = new Map<string, { mtimeMs: number }>();
  await Promise.all(
    names.map(async (name) => {
      const mtimeMs = await mtimeOf(cachePath(name));
      if (mtimeMs !== null) files.set(name, { mtimeMs });
    }),
  );
  let failure: FailureRecord | null = null;
  if (files.has(failureName(key))) {
    try {
      failure = FailureRecordSchema.parse(
        JSON.parse(await readFile(cachePath(failureName(key)), "utf8")),
      );
    } catch (err) {
      // Removed since the stat (a retry): no failure.
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      files.delete(failureName(key));
    }
  }
  return { files, failure };
}

/** A fresh temp name in the cache folder; the sweep removes one left by a dead write. */
export function tempPath(what: string): string {
  return cachePath(`.tmp-${what}-${process.pid}-${randomUUID()}`);
}

/** Record that `key`'s conversion produced nothing (written whole, then renamed into place). */
export async function writeFailure(
  key: string,
  record: FailureRecord,
): Promise<void> {
  await cacheDir();
  const tmp = tempPath(`${key}-failed`);
  await writeFile(tmp, JSON.stringify(record));
  await rename(tmp, cachePath(failureName(key)));
}

/** Forget `key`'s failure, if any. */
export async function removeFailure(key: string): Promise<void> {
  await rm(cachePath(failureName(key)), { force: true });
}

/** Remove every waiting source of `key` (whatever its extension). */
export async function removeSources(key: string): Promise<void> {
  await Promise.all(
    sourceNames(key).map((name) => rm(cachePath(name), { force: true })),
  );
}

/** The folder a conversion works in, inside the cache (so the sweep finds one a crash left). */
export function workDirPath(key: string): string {
  return cachePath(`.tmp-work-${key}-${process.pid}-${randomUUID()}`);
}
