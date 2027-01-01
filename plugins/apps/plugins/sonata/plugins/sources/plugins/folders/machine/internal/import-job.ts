import { stat } from "@plugins/packages/plugins/timed-fs/core";
import { z } from "zod";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { songFileStore } from "../../server/internal/store";
import { importFile } from "./import-file";
import { formatOf } from "./song-files";

// The heavy import runs as a durable job so a failed one retries without
// stalling the watcher. The watcher
// enqueues one of these per create/update event and per reconcile-detected new
// or restored file.
export const importSongFileJob = defineJob({
  name: "sonata.song-files.import",
  description:
    "Imports one song file from a watched folder into the Sonata library.",
  // instant: a local file read, an in-memory parse and indexed writes —
  // no network, no spawn, no model call. "Heavy" above is relative to the
  // watcher callback it was moved off, not to a worker slot.
  hold: "instant",
  input: z.object({ sourcePath: z.string() }),
  event: z.never(),
  // Coalesce a burst of events for the same file (e.g. create+update) into one
  // pending import keyed by path. A later edit still re-runs once the prior job
  // clears, so the latest bytes always win.
  dedup: { key: (input) => input.sourcePath },
  async run({ input }) {
    const { sourcePath } = input;
    // A job enqueued by code that took this kind of file, run by code that
    // does not.
    const format = formatOf(sourcePath);
    if (format === null) return;

    // Handle the create→delete race: the event fired but the file is already
    // gone by the time the job runs.
    if (!(await Bun.file(sourcePath).exists())) {
      await songFileGone(sourcePath);
      return;
    }

    // Fingerprint the file before reading it, so a failed import can tell a
    // file still being written (its bytes moved since) from a corrupt one.
    const before = await fingerprint(sourcePath);
    const settled = async () =>
      sameFingerprint(before, await fingerprint(sourcePath));
    const bytes = await Bun.file(sourcePath).bytes();
    // A 0-byte file is not written yet, not a corrupt one: a writer creates the
    // file, then fills it, and the create event can land in between (on
    // 2026-10-31 `zz-probe.mid` failed two attempts as "Expected 'MHdr', got:
    // ''" before its bytes arrived). Nothing to import; the write that fills it
    // fires an update event, which enqueues this job again. A song whose file
    // was truncated keeps its last imported bytes until that write.
    if (bytes.length === 0) return;
    // Bytes read mid-write (a writer that fills the file in place rather than
    // renaming a finished one over it) are superseded, not refused: the write
    // that moved the file fired an update event that enqueued this job again
    // (the dedup key is released while we run).
    await importFile({
      path: sourcePath,
      bytes,
      format,
      store: songFileStore,
      settled,
    });
  },
});

/** A watched file is gone: its song stays, badged; its refusal is forgotten. */
export async function songFileGone(path: string): Promise<void> {
  const song = await songFileStore.byPath(path);
  if (song) await songFileStore.markMissing(song.songId);
  await songFileStore.clearRefusals([path]);
}

/** The file's `(mtimeMs, size)`, or `null` once it is gone. */
async function fingerprint(
  path: string,
): Promise<{ mtimeMs: number; size: number } | null> {
  try {
    const { mtimeMs, size } = await stat(path);
    return { mtimeMs, size };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

function sameFingerprint(
  a: { mtimeMs: number; size: number } | null,
  b: { mtimeMs: number; size: number } | null,
): boolean {
  return a?.mtimeMs === b?.mtimeMs && a?.size === b?.size;
}
