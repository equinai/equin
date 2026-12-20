import { stat } from "@plugins/packages/plugins/timed-fs/core";
import { crashFieldsOf } from "@plugins/packages/plugins/error-subject/core";
import { basename, dirname, join } from "node:path";
import { reportServerError } from "@plugins/framework/plugins/server-core/core";
import {
  acquireDirWatch,
  type DirWatchRelease,
} from "@plugins/infra/plugins/file-watcher/server";
import type { FileVersion } from "../../shared/results";
import { locateHostPath } from "../../server/internal/archive/locate";
import { classifyFsError } from "../../server/internal/path";
import {
  isGone,
  rearmable,
  resolveOnDisk,
  watchEntryOver,
  type AcquireDirWatch,
  type Rearm,
  type ResolvedFolder,
} from "./watch-entry";
import {
  asUserPath,
  type UserPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";

/**
 * The disk entry whose bytes answer for `path`: the path itself, or — for a
 * member of an archive — the archive file holding it.
 */
async function anchorOf(path: UserPath): Promise<UserPath> {
  const located = await locateHostPath(path);
  return located.kind === "archive" ? located.file : path;
}

/** The revision of the absolute host path `path` (see `FileVersionSchema`). */
export async function hostPathVersion(path: UserPath): Promise<FileVersion> {
  try {
    const st = await stat(await anchorOf(path));
    return { stamp: `${st.ino}:${st.size}:${st.mtimeMs}` };
  } catch (err) {
    // Missing or unreadable: nothing to stamp. The reader's own read says which.
    classifyFsError(err);
    return { stamp: null };
  }
}

/**
 * What a watch of a path hears, named by what its reader reads — so a reader
 * that answers only what is there (a folder chip, a file's bytes) never holds
 * a watch of a folder's entries, which a busy folder moves many times a
 * second (report-1797256800-uj52eb: ~1,000–1,350 pushes an hour for
 * one `/tmp` folder chip):
 *
 * - `entry` — what is at the path and what it points to: created, replaced,
 *   removed, a symlink re-pointed, a file's own bytes written. A folder's
 *   entries are not heard: its modified time and size are not read.
 * - `stat` — the path's whole stat, a folder's modified time included: the
 *   entry, plus a folder's own entries created, removed or renamed over.
 */
export type HostPathReads = "entry" | "stat";

/**
 * Call `onChange` whenever what the absolute host path `path` reads as may
 * have changed, until the returned release runs:
 *
 * - **its entry** (or its archive's) created, written, replaced or removed —
 *   a children-scope watch of the folder holding it, through the shared dir
 *   hub (so it rides any watch already open above it, a checkout's). While
 *   that folder is not there, the nearest one that is waits for it, so a
 *   path whose folder is created later is still heard (`watchEntryOver`);
 * - **where it points**, for a symlink: its target's entry too, since what it
 *   reads (bytes, size, modified time) is the target's. A change to the link
 *   itself re-resolves it;
 * - **its entries**, for a folder read as a `stat` only ({@link HostPathReads}):
 *   what a folder's own stat reports (its modified time) moves when an entry
 *   is created, removed or renamed over in it — and only then: a write inside
 *   an entry is not heard.
 *
 * It resolves once the path is stamped (one `stat`), never waiting for the
 * native watch: that arms behind it ({@link armBehind}), so a read serving
 * through it (stat, text, bytes, version) answers from disk at once, however
 * long opening the watch takes — an FSEvents stream open is an RPC to
 * fseventsd, 53 s while it was stuck (report-1796079057-aqgx5f). A change in
 * between is still heard: once armed, the path is stamped again, and a
 * different stamp is a change.
 */
export function watchHostPath(
  path: UserPath,
  reads: HostPathReads,
  onChange: () => void,
): Promise<DirWatchRelease> {
  return armBehind(
    () => watchHostPathOver(acquireDirWatch, path, reads, onChange),
    path,
    reads,
    onChange,
  );
}

/**
 * What a read of `path` answers can have moved since another stamp when this
 * one differs: the entry (or its archive) — through a symlink, its target —
 * by inode, size, modified and changed time, or its absence. A folder's
 * modified time follows its entries, so a folder read for its `entry` only is
 * stamped by what it is, not by them.
 */
async function pathStamp(
  path: UserPath,
  reads: HostPathReads,
): Promise<string> {
  try {
    const st = await stat(await anchorOf(path));
    if (reads === "entry" && st.isDirectory()) return `${st.ino}:${st.mode}`;
    return `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.mode}`;
  } catch (err) {
    return classifyFsError(err);
  }
}

/**
 * Run `arm` (a watch of `path` that is live once it resolves) in the
 * background, resolving as soon as `path` is stamped: a reader may read right
 * after, without waiting for the watch. Once armed, `path` is stamped again;
 * if it moved, `onChange` runs once — the change landed before the watch could
 * hear it. Released before it armed, the watch is closed as it arms. An arm
 * that fails is reported (`reportServerError`): the reader keeps the answer
 * it read, unwatched until it subscribes again.
 */
export async function armBehind(
  arm: () => Promise<DirWatchRelease>,
  path: UserPath,
  reads: HostPathReads,
  onChange: () => void,
): Promise<DirWatchRelease> {
  const before = await pathStamp(path, reads);
  let released = false;
  let release: DirWatchRelease | null = null;
  const armed = async (watch: DirWatchRelease): Promise<void> => {
    if (released) {
      watch();
      return;
    }
    release = watch;
    if ((await pathStamp(path, reads)) !== before && !released) onChange();
  };
  void arm()
    .then(armed)
    .then(undefined, (err: unknown) => {
      const error = err instanceof Error ? err : new Error(String(err));
      reportServerError({
        message: `[host-fs] watching ${path} failed: ${error.message}`,
        ...crashFieldsOf(error),
      });
    });
  return () => {
    released = true;
    release?.();
  };
}

/** {@link watchHostPath} over the given directory watches. */
export function watchHostPathOver(
  acquire: AcquireDirWatch,
  path: UserPath,
  reads: HostPathReads,
  onChange: () => void,
): Promise<DirWatchRelease> {
  return rearmable(async (rearm) => {
    const anchor = await anchorOf(path);
    const releases: DirWatchRelease[] = [];
    const releaseAll = () => {
      for (const release of releases.splice(0)) release();
    };
    try {
      releases.push(
        // The entry replaced, removed or (re)created may point, or be,
        // elsewhere now: look again, then read (once — a second notify would
        // be a second whole re-read of an on-demand value).
        await watchEntryOver(acquire, anchor, () => rearm(onChange)),
      );
      const target = await resolveOnDisk(anchor);
      if (target.kind !== "gone") {
        const real = target.real;
        const folder = await resolveOnDisk(asUserPath(dirname(anchor)));
        const entry =
          folder.kind === "folder" ? join(folder.real, basename(anchor)) : null;
        if (real !== entry) {
          releases.push(await watchEntryOver(acquire, real, () => onChange()));
        }
        if (target.kind === "folder" && reads === "stat") {
          releases.push(
            await watchEntriesOf(acquire, target.real, onChange, rearm),
          );
        }
      }
    } catch (err) {
      releaseAll();
      throw err;
    }
    return releaseAll;
  }, path);
}

/**
 * A children-scope watch of the folder `dir`, heard only when the folder's own
 * stat moved (`hostPathVersion`: an entry created, removed or renamed over —
 * whatever the watcher calls the event); a write inside an entry leaves it as
 * it was, so it is no change of what the folder reads as. A re-arm when the
 * folder went meanwhile.
 */
async function watchEntriesOf(
  acquire: AcquireDirWatch,
  dir: ResolvedFolder,
  onChange: () => void,
  rearm: Rearm,
): Promise<DirWatchRelease> {
  // Read before the watch opens: a change after it is heard against it.
  let last = (await hostPathVersion(dir)).stamp;
  const heard = async (): Promise<void> => {
    const { stamp } = await hostPathVersion(dir);
    if (stamp === last) return;
    last = stamp;
    onChange();
  };
  try {
    return await acquire({
      dir,
      scope: "children",
      // Returned: the watch runs one reaction at a time and folds the
      // batches landing meanwhile into one trailing call.
      onChange: () =>
        heard().then(undefined, (err: unknown) => {
          // Could not tell: heard, and said so.
          onChange();
          const error = err instanceof Error ? err : new Error(String(err));
          reportServerError({
            message: `[host-fs] reading the stat of ${dir} after a change failed: ${error.message}`,
            ...crashFieldsOf(error),
          });
        }),
    });
  } catch (err) {
    if (!(await isGone(dir))) throw err;
    rearm(onChange);
    return () => {};
  }
}
