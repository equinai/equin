import { basename, dirname } from "node:path";
import { crashFieldsOf } from "@plugins/packages/plugins/error-subject/core";
import { reportServerError } from "@plugins/framework/plugins/server-core/core";
import {
  acquireDirWatch,
  type DirWatchRelease,
} from "@plugins/infra/plugins/file-watcher/server";
import { locateHostDir } from "../../server/internal/archive/locate";
import { watchHostPathOver } from "./version";
import {
  isGone,
  rearmable,
  resolveOnDisk,
  watchEntryOver,
  type AcquireDirWatch,
} from "./watch-entry";
import type { UserPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";

export type { AcquireDirWatch } from "./watch-entry";

/**
 * What changed in a watched folder: the entries named (by name, created,
 * written or removed), or anything at all — the folder itself appeared, went
 * or was replaced, it lives in an archive whose file changed, or the native
 * watch lost events — so a reader keeping the folder's entries must read it
 * all again.
 */
export type HostDirChange =
  { kind: "entries"; names: ReadonlySet<string> } | { kind: "all" };

const ALL: HostDirChange = { kind: "all" };

/**
 * Call `onChange` whenever what the absolute host folder `path` holds may have
 * changed — an entry of it created, written, renamed or removed, the folder
 * itself replaced, removed or (re)created — until the returned release runs,
 * saying which entries (a {@link HostDirChange}), so a reader that keeps the
 * folder's entries re-reads only those.
 * What a listing (or a peek) of the folder reads, kept fresh:
 *
 * - **On disk:** a children-scope watch of the folder through the shared dir
 *   hub — it rides a folder-tree watch already open above it, and otherwise
 *   opens a single-directory watch of the folder alone, never a recursive one
 *   (`/` or `~` cost one handle). While the folder is not there — or once it
 *   goes — its entry is waited for (`watchEntryOver`, climbing to the nearest
 *   folder that is there), and the folder's watch re-armed when it appears.
 * - **Inside an archive** (or an archive file listed as its root): a watch of
 *   the archive file — its members change only when it does.
 *
 * Not heard: a change one level further down. A child folder's own modified
 * time and size move when an entry is created in it, but its listing row
 * keeps the values of the folder's last read until the child is replaced or
 * renamed, or the folder is read again (hearing them would watch every child
 * folder; a `touch` or `chmod` of a child folder is not heard either). A symlinked child's row
 * describes its target, whose changes are not heard either.
 *
 * It resolves once the watch is live, or after {@link ARM_GRACE_MS} if it is
 * not live by then ({@link armWithin}): opening one can take as long as
 * fseventsd does (a folder past kqueue's entry budget rides an FSEvents
 * stream — 53 s while fseventsd was stuck, report-1796079057-aqgx5f), and a
 * folder read waits behind it. A watch armed in time costs nothing more (the
 * runtime reads once `whileSubscribed` resolves, so nothing is re-read); one
 * armed late is one `all` change as it arms — the folder was read unwatched
 * meanwhile, and a held listing patches only what its watch heard.
 */
export function watchHostDir(
  path: UserPath,
  onChange: (change: HostDirChange) => void,
): Promise<DirWatchRelease> {
  return armWithin(
    () => watchHostDirOver(acquireDirWatch, path, onChange),
    ARM_GRACE_MS,
    () => onChange(ALL),
    path,
  );
}

/**
 * How long a folder read waits for its watch to open before reading without
 * it. Bounds a wait on fseventsd, which we do not control: a healthy FSEvents
 * open of a large folder (`/private/tmp`, ~900 entries) takes 1–65 ms and a
 * kqueue one less, so a watch past this is one that is stuck; a read then
 * answers from disk and reads the folder again once the watch is live.
 */
export const ARM_GRACE_MS = 250;

/**
 * Run `arm` (a watch that is live once it resolves), resolving with it once
 * it is armed — or, past `graceMs`, without it: the watch keeps arming in the
 * background and `onLate` runs once as it arms (whatever changed before it
 * could hear it is unknown). Released before it armed, the watch is closed as
 * it arms and `onLate` does not run. An arm that fails within the grace
 * throws, as `arm` does; one that fails later is reported
 * (`reportServerError`): the reader keeps what it read, unwatched until it
 * subscribes again.
 */
export async function armWithin(
  arm: () => Promise<DirWatchRelease>,
  graceMs: number,
  onLate: () => void,
  path: string,
): Promise<DirWatchRelease> {
  const arming = arm();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), graceMs);
  });
  try {
    const first = await Promise.race([arming, late]);
    if (first !== "late") return first;
  } finally {
    clearTimeout(timer);
  }
  let released = false;
  let release: DirWatchRelease | null = null;
  void arming.then(
    (watch) => {
      if (released) {
        watch();
        return;
      }
      release = watch;
      onLate();
    },
    (err: unknown) => {
      const error = err instanceof Error ? err : new Error(String(err));
      reportServerError({
        message: `[host-fs] watching the folder ${path} failed: ${error.message}`,
        ...crashFieldsOf(error),
      });
    },
  );
  return () => {
    released = true;
    release?.();
  };
}

/** {@link watchHostDir} over the given directory watches. */
export async function watchHostDirOver(
  acquire: AcquireDirWatch,
  path: UserPath,
  onChange: (change: HostDirChange) => void,
): Promise<DirWatchRelease> {
  const located = await locateHostDir(path);
  if (located.kind === "archive") {
    return watchHostPathOver(acquire, located.file, "entry", () =>
      onChange(ALL),
    );
  }
  return rearmable(async (rearm) => {
    // The hub takes the folder as the filesystem reports it (no symlinked
    // prefix), and its events name paths so.
    const found = await resolveOnDisk(path);
    if (found.kind !== "folder") {
      // Missing, unreadable or no folder (a file, a socket): it holds no
      // entries until a folder is there — wait for its entry to change.
      return watchEntryOver(acquire, path, () => rearm(() => onChange(ALL)));
    }
    const dir = found.real;
    try {
      return await acquire({
        dir,
        scope: "children",
        onChange: (events) => {
          // The folder itself went (removed, or moved away): wait for it.
          // Whatever lands at the path then is another folder — read all of
          // it, as for one created there. Its own mtime (an `update` naming
          // it) changes none of its entries.
          const own = events.filter((e) => e.path === dir);
          if (own.some((e) => e.type === "delete")) rearm();
          if (own.some((e) => e.type !== "update")) {
            onChange(ALL);
            return;
          }
          const names = new Set(
            events
              .filter((e) => e.path !== dir && dirname(e.path) === dir)
              .map((e) => basename(e.path)),
          );
          if (names.size > 0) onChange({ kind: "entries", names });
        },
        // Events may have been dropped — anything in the folder may have
        // changed — and the watch heard may be dead (its root retired): open
        // it again, and read all of the folder once it is armed.
        onLost: () => rearm(() => onChange(ALL)),
      });
    } catch (err) {
      // Gone between the realpath and the watch opening: wait for it instead.
      // Anything else is the hub's failure, and propagates.
      if (!(await isGone(path))) throw err;
      return watchEntryOver(acquire, path, () => rearm(() => onChange(ALL)));
    }
  }, path);
}
