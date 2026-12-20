import { and, eq, inArray, or, sql } from "drizzle-orm";
import { youtubeWatchUrl } from "@plugins/integrations/plugins/youtube/core";
import { db, type DbExecutor } from "@plugins/database/server";
import { HttpError } from "@plugins/infra/plugins/endpoints/server";
import {
  artistKey,
  jukeboxArtistIdKind,
  jukeboxSongIdKind,
  songSourceOf,
  type AddSongBody,
  type AddSongsBody,
  type AddSongsResult,
  type JukeboxArtistId,
  type JukeboxTagId,
  type AddSongResult,
  type JukeboxSongRecord,
  type UpdateSongBody,
  type ReplaceSongVideoResult,
} from "../../core";
import { _jukeboxArtists, _jukeboxSongs, _jukeboxTags } from "./tables";
import { jukeboxVideoLinked } from "./tables-video-linked-event";

// Song and artist writes. Rows reach the UI through the live collections
// (`jukebox.songs`, `jukebox.artists.all`); these return the written row for
// the caller's own use.

/** A link's source and video id; a link that is no URL is refused. */
export function linkOf(url: string): {
  url: string;
  source: string;
  youtubeId: string | null;
} {
  const parsed = songSourceOf(url);
  if (parsed === null) throw new HttpError(400, `Not a link: ${url}`);
  return { url, ...parsed };
}

/**
 * The artist named `name`: the one whose key matches, else a new one under
 * this spelling. A name with no letter or digit names no one: refused.
 */
export async function findOrCreateArtist(
  exec: DbExecutor,
  name: string,
): Promise<JukeboxArtistId> {
  const nameKey = artistKey(name);
  if (nameKey === "") {
    throw new HttpError(400, `"${name}" is not an artist name`);
  }
  const [inserted] = await exec
    .insert(_jukeboxArtists)
    .values({ id: jukeboxArtistIdKind.mint(), name: name.trim(), nameKey })
    .onConflictDoNothing({ target: _jukeboxArtists.nameKey })
    .returning({ id: _jukeboxArtists.id });
  if (inserted) return inserted.id;
  const [existing] = await exec
    .select({ id: _jukeboxArtists.id })
    .from(_jukeboxArtists)
    .where(eq(_jukeboxArtists.nameKey, nameKey));
  if (!existing) {
    throw new Error(`artist key "${nameKey}" conflicted but is not stored`);
  }
  return existing.id;
}

/** Deletes the artist when no song names it any more. */
async function deleteArtistIfOrphaned(
  exec: DbExecutor,
  artistId: JukeboxArtistId | null,
): Promise<void> {
  if (artistId === null) return;
  await exec
    .delete(_jukeboxArtists)
    .where(
      and(
        eq(_jukeboxArtists.id, artistId),
        sql`NOT EXISTS (SELECT 1 FROM ${_jukeboxSongs} WHERE ${_jukeboxSongs.artistId} = ${artistId})`,
      ),
    );
}

/** Refuses a tag list naming a tag that does not exist, or one tag twice. */
async function assertTags(
  exec: DbExecutor,
  tags: readonly JukeboxTagId[],
): Promise<void> {
  if (new Set(tags).size !== tags.length) {
    throw new HttpError(400, "A song holds each tag once");
  }
  if (tags.length === 0) return;
  const found = await exec
    .select({ id: _jukeboxTags.id })
    .from(_jukeboxTags)
    .where(inArray(_jukeboxTags.id, [...tags]));
  if (found.length !== tags.length) {
    const known = new Set(found.map((t) => t.id));
    throw new HttpError(
      400,
      `Unknown tags: ${tags.filter((t) => !known.has(t)).join(", ")}`,
    );
  }
}

async function requireSong(
  exec: DbExecutor,
  id: string,
): Promise<JukeboxSongRecord> {
  const [song] = await exec
    .select()
    .from(_jukeboxSongs)
    .where(eq(_jukeboxSongs.id, jukeboxSongIdKind.key(id)));
  if (!song) throw new HttpError(404, `Unknown song: ${id}`);
  return song;
}

/**
 * Saves a link as a song, dated now: into the inbox, or filed when it comes
 * with a tag (the person already said where it goes).
 */
export async function addSong(
  body: AddSongBody & { title: string },
): Promise<AddSongResult> {
  return db.transaction(async (tx) => {
    const tags = body.tags ?? [];
    await assertTags(tx, tags);
    return insertSong(tx, body, tags);
  });
}

/**
 * Saves several links as songs, dated now, in one transaction: each as
 * `addSong` would, all under the same tags. A link that is a song already —
 * or that the batch gives twice — is left as it is and answered as
 * `alreadySaved`.
 */
export async function addSongs(body: AddSongsBody): Promise<AddSongsResult> {
  return db.transaction(async (tx) => {
    const tags = body.tags ?? [];
    await assertTags(tx, tags);
    const result: AddSongsResult = { added: [], alreadySaved: [] };
    for (const song of body.songs) {
      const one = await insertSong(tx, song, tags);
      if (one.kind === "added") result.added.push(one.song);
      else if (
        // A link the batch gives twice: its song is the one just added.
        !result.added.some((s) => s.id === one.song.id) &&
        !result.alreadySaved.some((s) => s.id === one.song.id)
      ) {
        result.alreadySaved.push(one.song);
      }
    }
    return result;
  });
}

/** One song's insert, inside its write's transaction (the tags checked by the caller). */
async function insertSong(
  tx: DbExecutor,
  body: Omit<AddSongBody, "tags"> & { title: string },
  tags: readonly JukeboxTagId[],
): Promise<AddSongResult> {
  const link = linkOf(body.url);
  const artistId =
    body.artist === undefined
      ? null
      : await findOrCreateArtist(tx, body.artist);
  const [inserted] = await tx
    .insert(_jukeboxSongs)
    .values({
      id: jukeboxSongIdKind.mint(),
      title: body.title,
      originalTitle: originalTitleOf(body),
      ...link,
      artistId,
      tags: [...tags],
      inbox: tags.length === 0,
    })
    .onConflictDoNothing({ target: _jukeboxSongs.url })
    .returning();
  if (inserted) {
    if (inserted.youtubeId !== null) await jukeboxVideoLinked.emit({}, { tx });
    return { kind: "added", song: inserted };
  }
  const [existing] = await tx
    .select()
    .from(_jukeboxSongs)
    .where(eq(_jukeboxSongs.url, link.url));
  if (!existing)
    throw new Error(`song ${link.url} conflicted but is not stored`);
  // The artist found or created for nothing: gone again if it was new.
  await deleteArtistIfOrphaned(tx, artistId);
  return { kind: "already-saved", song: existing };
}

/** The link's own title, kept only when the song's title is another text. */
function originalTitleOf(body: {
  title: string;
  originalTitle?: string;
}): string | null {
  const original = blankToNull(body.originalTitle ?? null);
  return original === null || original.trim() === body.title.trim()
    ? null
    : original;
}

/** A free-form text left blank is no text. */
export function blankToNull(text: string | null): string | null {
  return text === null || text.trim() === "" ? null : text;
}

/** Edits a song; an artist the edit leaves with no song is deleted. */
export async function updateSong(
  id: string,
  body: UpdateSongBody,
): Promise<JukeboxSongRecord> {
  return db.transaction(async (tx) => {
    const song = await requireSong(tx, id);
    if (body.tags !== undefined) await assertTags(tx, body.tags);
    const artistId =
      body.artist === undefined
        ? song.artistId
        : body.artist === null
          ? null
          : await findOrCreateArtist(tx, body.artist);
    const [updated] = await tx
      .update(_jukeboxSongs)
      .set({
        ...(body.title === undefined ? {} : { title: body.title }),
        ...(body.originalTitle === undefined
          ? {}
          : { originalTitle: blankToNull(body.originalTitle) }),
        ...(body.tags === undefined ? {} : { tags: body.tags }),
        ...(body.inbox === undefined ? {} : { inbox: body.inbox }),
        artistId,
      })
      .where(eq(_jukeboxSongs.id, song.id))
      .returning();
    if (!updated) throw new Error(`song ${song.id} vanished mid-update`);
    if (song.artistId !== artistId) {
      await deleteArtistIfOrphaned(tx, song.artistId);
    }
    return updated;
  });
}

/**
 * Gives a song a new YouTube video: its link becomes the video's watch link,
 * the old link is kept as `replacedUrl`, stamped now. Refused (400) for the
 * video it already plays; another song linking to the video (by any link
 * form) answers `already-saved` with that song, nothing written.
 */
export async function replaceSongVideo(
  id: string,
  videoId: string,
): Promise<ReplaceSongVideoResult> {
  const link = linkOf(youtubeWatchUrl(videoId));
  try {
    return await replaceInTransaction(id, videoId, link);
  } catch (err) {
    // A song saved with this video between the check and the update (another
    // replace, an add): the url index refused it, and that song is the answer.
    if (!isSongUrlViolation(err)) throw err;
    const [other] = await db
      .select()
      .from(_jukeboxSongs)
      .where(eq(_jukeboxSongs.url, link.url));
    if (!other) throw err;
    return { kind: "already-saved", song: other };
  }
}

/** The url index the replace's update can collide on (see `tables.ts`). */
const SONG_URL_UQ = "jukebox_songs_url_idx";

/** A unique violation of the songs' url index, whether drizzle wraps it or not. */
function isSongUrlViolation(err: unknown): boolean {
  for (const e of [err, (err as { cause?: unknown } | null)?.cause]) {
    const pg = e as { code?: string; constraint?: string } | null | undefined;
    if (pg?.code === "23505" && pg.constraint === SONG_URL_UQ) return true;
  }
  return false;
}

function replaceInTransaction(
  id: string,
  videoId: string,
  link: ReturnType<typeof linkOf>,
): Promise<ReplaceSongVideoResult> {
  return db.transaction(async (tx) => {
    const song = await requireSong(tx, id);
    if (song.youtubeId === videoId) {
      throw new HttpError(400, `${song.id} already plays ${videoId}`);
    }
    const [other] = await tx
      .select()
      .from(_jukeboxSongs)
      .where(
        or(
          eq(_jukeboxSongs.youtubeId, videoId),
          eq(_jukeboxSongs.url, link.url),
        ),
      )
      .limit(1);
    if (other) return { kind: "already-saved", song: other };
    const [updated] = await tx
      .update(_jukeboxSongs)
      .set({ ...link, replacedUrl: song.url, videoReplacedAt: new Date() })
      .where(eq(_jukeboxSongs.id, song.id))
      .returning();
    if (!updated) throw new Error(`song ${song.id} vanished mid-update`);
    await jukeboxVideoLinked.emit({}, { tx });
    return { kind: "replaced", song: updated };
  });
}

/**
 * Deletes several songs in one transaction, skipping an id that is no song
 * (already deleted); each artist left with no song goes too. Answers how
 * many were deleted.
 */
export async function deleteSongs(ids: readonly string[]): Promise<number> {
  const keys = [...new Set(ids)].map((id) => jukeboxSongIdKind.key(id));
  return db.transaction(async (tx) => {
    const deleted = await tx
      .delete(_jukeboxSongs)
      .where(inArray(_jukeboxSongs.id, keys))
      .returning({ artistId: _jukeboxSongs.artistId });
    for (const artistId of new Set(deleted.map((d) => d.artistId))) {
      await deleteArtistIfOrphaned(tx, artistId);
    }
    return deleted.length;
  });
}

/** Deletes a song; its artist goes too when it was the artist's last. */
export async function deleteSong(id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const song = await requireSong(tx, id);
    await tx.delete(_jukeboxSongs).where(eq(_jukeboxSongs.id, song.id));
    await deleteArtistIfOrphaned(tx, song.artistId);
  });
}
