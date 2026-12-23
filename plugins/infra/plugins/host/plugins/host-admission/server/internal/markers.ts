import { wallNow } from "@plugins/packages/plugins/deadline/core";
import {
  type AppPath,
  joinAppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { type FileHandle, mkdir, open, rename, rm } from "node:fs/promises";
import { readdir, stat } from "@plugins/packages/plugins/timed-fs/core";
import { flockTry } from "@plugins/packages/plugins/flock/server";
import type { z } from "zod";

// A pool's slot files are bare flocks: they say how many slots are held,
// never by whom. A holder that must be named — measured (the `cpu` fleet) or
// shown to whoever waits behind it (the `e2e` slots) — publishes a marker
// beside them for its share's life, locked like an op marker
// (`infra/worktree`'s worktree-op): the kernel drops the lock when the holder
// dies, so a reader's successful try-lock means a dead holder, and no pid is
// ever trusted for liveness.

const TMP_SUFFIX = ".tmp";
// A temp file older than this was orphaned between create and rename.
const STALE_TMP_MS = 60_000;

let sequence = 0;

// Every marker this process holds, kept here and not only by whoever published
// it: a collected FileHandle closes its file and throws in Bun, so a caller
// that dropped its `HeldMarker` lost the lock and then the process.
const heldHandles = new Set<FileHandle>();

/** A published holder marker; `release()` unlinks it and drops its lock. */
export interface HeldMarker {
  release(): Promise<void>;
}

/**
 * Publish `value` (parsed by `schema`) as this process's marker in `dir` and
 * lock it until `release()` (or death). Written to a temp file, locked, then
 * renamed into place, so a reader only ever sees a complete, locked marker.
 */
export async function publishMarker<S extends z.ZodType>(
  dir: AppPath,
  schema: S,
  value: z.input<S>,
): Promise<HeldMarker> {
  await mkdir(dir, { recursive: true });
  const name = `${process.pid}-${sequence++}.json`;
  const path = joinAppPath(dir, name);
  const tmp = joinAppPath(dir, `${name}${TMP_SUFFIX}`);
  const handle = await open(tmp, "w");
  try {
    if (!flockTry(handle.fd))
      throw new Error(
        `host-admission: could not lock a holder marker this process just created (${tmp})`,
      );
    await handle.writeFile(JSON.stringify(schema.parse(value)));
    await rename(tmp, path);
  } catch (err) {
    await handle.close();
    await rm(tmp, { force: true });
    throw err;
  }
  heldHandles.add(handle);
  let released = false;
  return {
    release: async () => {
      if (released) return;
      released = true;
      // Unlink first, then close: a reader that opened it before the unlink
      // and locks it after the close only reaps an already-gone path. The
      // close runs even if the unlink throws, so the lock never outlives
      // the share in a long-lived process.
      try {
        await rm(path, { force: true });
      } finally {
        heldHandles.delete(handle);
        await handle.close();
      }
    },
  };
}

/**
 * Every live marker in `dir`: one readdir, one try-lock per marker. A marker
 * whose lock is free belongs to a holder that died — reaped here.
 *
 * A live marker this code cannot read — written by a CLI of another version —
 * is left out rather than thrown: a reader is a sampler tick or a waiter's
 * words, and one foreign marker must not stop either for as long as its
 * holder lives. Each caller says what an unread holder costs it.
 */
export async function listMarkers<S extends z.ZodType>(
  dir: AppPath,
  schema: S,
): Promise<z.output<S>[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const found = await Promise.all(
    names.map(async (name) => {
      const path = joinAppPath(dir, name);
      if (name.endsWith(TMP_SUFFIX)) {
        await reapIfStaleTmp(path);
        return { kind: "none" } as const;
      }
      return await probeMarker(path, schema);
    }),
  );
  const live: z.output<S>[] = [];
  for (const f of found) if (f.kind === "live") live.push(f.marker);
  return live;
}

type Probed<T> = { kind: "live"; marker: T } | { kind: "none" };

async function probeMarker<S extends z.ZodType>(
  path: AppPath,
  schema: S,
): Promise<Probed<z.output<S>>> {
  let handle: FileHandle;
  try {
    handle = await open(path, "r");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT")
      return { kind: "none" };
    throw err;
  }
  let reap = false;
  try {
    // Taking the lock ⇒ the holder is gone. Held until the unlink below.
    if (flockTry(handle.fd)) {
      reap = true;
      return { kind: "none" };
    }
    // Renamed in whole, so the text is complete; whether this version can
    // read it is another matter (see `listMarkers`).
    const parsed = schema.safeParse(JSON.parse(await handle.readFile("utf8")));
    return parsed.success
      ? { kind: "live", marker: parsed.data }
      : { kind: "none" };
  } finally {
    if (reap) await rm(path, { force: true });
    await handle.close();
  }
}

async function reapIfStaleTmp(path: AppPath): Promise<void> {
  try {
    const s = await stat(path);
    // Wall time: a live tmp exists only between one write and its rename, so
    // an old one is a dead writer's leftover, not a sleeping writer's file.
    if (wallNow("retention") - s.mtimeMs > STALE_TMP_MS)
      await rm(path, { force: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}
