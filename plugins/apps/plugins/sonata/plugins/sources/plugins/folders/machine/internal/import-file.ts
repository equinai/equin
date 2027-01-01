import { basename } from "node:path";
import { createSha256 } from "@plugins/packages/plugins/string-hash/core";
import type { SongFileFormat } from "../../server/internal/formats";
import type { SongFileRow } from "../../server/internal/store";

/** What {@link importFile} reads and writes (`songFileStore`; tests pass a stub). */
export interface ImportStore {
  byPath(sourcePath: string): Promise<SongFileRow | null>;
  ofSong(songId: string): Promise<SongFileRow | null>;
  link(songId: string, sourcePath: string): Promise<void>;
  refuse(refusal: {
    path: string;
    reason: string;
    contentHash: string;
  }): Promise<void>;
  clearRefusals(paths: readonly string[]): Promise<void>;
}

/**
 * Bring the library in line with one file's bytes — the one decision of which
 * song a file belongs to, for every format:
 *
 * - a song already mirrors this path → its content is replaced (an edited file);
 * - else a song already holds the same content:
 *   - mirroring another file that is still there → this one is a second copy on
 *     disk: nothing changes (taking the path over would make the reconcile flip
 *     between the two files);
 *   - otherwise (a moved file, or a song imported by hand) → the song takes this
 *     path;
 * - else → a new song.
 *
 * A file the format cannot read is recorded as refused; a song it was imported
 * to before keeps its last content. `settled` answers whether the file is still
 * the one read: a refusal of half-written bytes is not recorded.
 */
export async function importFile({
  path,
  bytes,
  format,
  store,
  settled,
}: {
  path: string;
  bytes: Uint8Array;
  format: SongFileFormat;
  store: ImportStore;
  settled: () => Promise<boolean>;
}): Promise<void> {
  const read = await format.read(bytes, basename(path));
  if (!read.ok) {
    if (!(await settled())) return;
    await store.refuse({
      path,
      reason: read.reason,
      contentHash: createSha256().update(bytes).hex(),
    });
    return;
  }

  let songId = (await store.byPath(path))?.songId ?? null;
  if (songId === null) {
    songId = await read.sameContent();
    const held = songId === null ? null : await store.ofSong(songId);
    if (held && !held.sourceMissing && held.sourcePath !== path) {
      await store.clearRefusals([path]);
      return;
    }
  }
  await store.link(await read.save(songId), path);
  await store.clearRefusals([path]);
}
