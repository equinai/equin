import { eq, isNull } from "drizzle-orm";
import { db } from "@plugins/database/server";
import {
  AttachmentMissingError,
  createAttachment,
  readAttachmentBytes,
} from "@plugins/infra/plugins/attachments/server";
import { createSha256 } from "@plugins/packages/plugins/string-hash/core";
import {
  createSongRow,
  songAttachments,
  updateSongMeta,
} from "@plugins/apps/plugins/sonata/plugins/library/server";
import {
  songIdKind,
  type SongId,
} from "@plugins/apps/plugins/sonata/plugins/library/core";
import type { SongFileRead } from "@plugins/apps/plugins/sonata/plugins/sources/plugins/folders/server";
import { MIDI_SOURCE_ID } from "../../shared/constants";
import { deriveMidiSongMeta, parseMidi } from "../../shared/parse";
import { songMidi, _songMidiExt } from "./tables";

/** SHA-256 (hex) of the raw `.mid` bytes — the content-dedup key. */
export function hashMidiBytes(bytes: Uint8Array): string {
  return createSha256().update(bytes).hex();
}

/** Generic metadata for the library `sonata_songs` row, derived from the file. */
interface MidiSongMeta {
  title: string;
  composer: string | null;
  durationSec: number;
  endBeat: number;
}

/** The bytes of one MIDI file, stored, with what the library needs of them. */
interface StoredMidi {
  /** SHA-256 of the raw bytes — looked up to collapse duplicates into one song. */
  contentHash: string;
  attachmentId: string;
  trackCount: number;
  meta: MidiSongMeta;
}

/**
 * The one write every import path funnels through: the generic song row (a new
 * one, or `songId`'s brought in line with the file), the
 * `sonata_songs_ext_midi` row and the attachment link. Returns the song id.
 */
async function writeMidiSong(
  { contentHash, attachmentId, trackCount, meta }: StoredMidi,
  songId: string | null,
): Promise<string> {
  // An id read back from a stored row is looked up by, never minted: `key`
  // brands it.
  const id: SongId =
    songId === null
      ? await createSongRow({ ...meta, source: MIDI_SOURCE_ID })
      : songIdKind.key(songId);

  await songMidi.upsert(id, { attachmentId, trackCount, contentHash });

  // `.set` (not `.add`): replace the song's linked attachments with just the new
  // one so a re-import of an edited file leaves no orphaned previous attachment.
  await songAttachments.set(id, [attachmentId]);

  // The file is authoritative over the library row on a re-import. No-op on a
  // fresh insert (createSongRow just wrote the same values).
  await updateSongMeta({ id, ...meta });

  return id;
}

export interface ImportMidiSongInput {
  /** Raw `.mid` file bytes. */
  bytes: Uint8Array;
  /** Original filename — drives the derived song title and the stored attachment name. */
  filename: string;
  /** The song to fill or overwrite; omit to create one. */
  existingSongId?: string;
}

/**
 * Import raw `.mid` bytes into a given song, or a new one: parse (malformed
 * bytes throw before anything is written), derive the metadata, store the
 * bytes. Returns the song id.
 */
export async function importMidiSong({
  bytes,
  filename,
  existingSongId,
}: ImportMidiSongInput): Promise<string> {
  parseMidi(bytes);
  const { trackCount, title, durationSec, endBeat } = deriveMidiSongMeta(
    bytes,
    filename,
  );
  const att = await createAttachment(bytes, filename, "audio/midi");
  return writeMidiSong(
    {
      contentHash: hashMidiBytes(bytes),
      attachmentId: att.id,
      trackCount,
      meta: { title, composer: null, durationSec, endBeat },
    },
    existingSongId ?? null,
  );
}

/** Read a watched folder's MIDI file (`SongFiles.Format`). */
export function readMidiSongFile(
  bytes: Uint8Array,
  filename: string,
): Promise<SongFileRead> {
  try {
    parseMidi(bytes);
  } catch (err) {
    // `@tonejs/midi` has no error type of its own: whatever it throws over
    // these bytes is the file's fault.
    return Promise.resolve({
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
    });
  }
  return Promise.resolve({
    ok: true,
    sameContent: () => songWithHash(hashMidiBytes(bytes)),
    save: (songId) =>
      importMidiSong({ bytes, filename, existingSongId: songId ?? undefined }),
  });
}

/**
 * Create a song from an already-uploaded attachment (the manual-import HTTP
 * path). The bytes already live in the attachment store, so we read them back to
 * compute the content hash — keeping the hash server-authoritative. A file
 * already in the library answers that song's id, and leaves it as it is.
 */
export async function createMidiSongFromAttachment(input: {
  attachmentId: string;
  trackCount: number;
  meta: MidiSongMeta;
}): Promise<string> {
  const bytes = await readAttachmentBytes(input.attachmentId);
  const contentHash = hashMidiBytes(bytes);
  return (
    (await songWithHash(contentHash)) ??
    (await writeMidiSong({ ...input, contentHash }, null))
  );
}

/** The song already holding a file's exact bytes, or null. */
async function songWithHash(contentHash: string): Promise<string | null> {
  const [row] = await db
    .select({ songId: _songMidiExt.songId })
    .from(_songMidiExt)
    .where(eq(_songMidiExt.contentHash, contentHash))
    .limit(1);
  return row?.songId ?? null;
}

/**
 * One-shot boot backfill: stamp `content_hash` onto MIDI songs imported before
 * content-hash dedup existed, by re-reading each backing attachment's bytes.
 * Idempotent (touches only `content_hash IS NULL` rows), so it self-heals across
 * restarts. Without it, dedup of a *pre-existing* song (e.g. moving a file that
 * was imported earlier) couldn't match and would spawn a duplicate.
 *
 * A row whose attachment file is missing is logged and skipped — an orphaned row
 * must not crash boot; it simply stays un-hashed until re-imported.
 */
export async function backfillContentHashes(): Promise<void> {
  const rows = await db
    .select()
    .from(_songMidiExt)
    .where(isNull(_songMidiExt.contentHash));
  for (const row of rows) {
    let bytes: Uint8Array;
    try {
      bytes = await readAttachmentBytes(row.attachmentId);
    } catch (err) {
      if (!(err instanceof AttachmentMissingError)) throw err;
      console.warn(
        `[midi] backfill: ${err.message} (song ${row.songId}), skipping`,
      );
      continue;
    }
    await db
      .update(_songMidiExt)
      .set({ contentHash: hashMidiBytes(bytes) })
      .where(eq(_songMidiExt.songId, row.songId));
  }
}
