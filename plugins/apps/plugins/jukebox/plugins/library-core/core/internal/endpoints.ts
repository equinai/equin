import { z } from "zod";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import { defineEndpoint } from "@plugins/infra/plugins/endpoints/core";
import { VideoIdSchema } from "@plugins/integrations/plugins/youtube/core";
import { JukeboxSongRecordSchema } from "./schema";
import { jukeboxTagIdKind } from "./id-kinds";

// Song writes. Every read is live (`./resources.ts`); tag writes are the
// tag-tree engine's endpoints (`jukeboxTagTree`).

/** A song's tag ids, most specific first (the first one gives its genre). */
const TagIdsSchema = cappedList(jukeboxTagIdKind.schema, { max: 50 });

export const AddSongBodySchema = z.object({
  url: z.string().trim().min(1),
  /** Absent: read from the link (a YouTube video's own title, else the link's last path part). */
  title: z.string().trim().min(1).optional(),
  /**
   * What the link itself calls the song (a YouTube video's own title), when
   * `title` is a cleaned form of it. Kept only when it differs from the title.
   */
  originalTitle: z.string().optional(),
  /** The artist's name: found by its key, or created. */
  artist: z.string().trim().min(1).optional(),
  /** A song saved with a tag is filed; with none it goes to the inbox. */
  tags: TagIdsSchema.optional(),
});
export type AddSongBody = z.infer<typeof AddSongBodySchema>;

export const AddSongResultSchema = z.discriminatedUnion("kind", [
  /** Added: in the inbox, or filed when it came with a tag. */
  z.object({ kind: z.literal("added"), song: JukeboxSongRecordSchema }),
  /** This link is a song already; nothing changed. */
  z.object({ kind: z.literal("already-saved"), song: JukeboxSongRecordSchema }),
]);
export type AddSongResult = z.infer<typeof AddSongResultSchema>;

/** Save a link as a song (dated now): into the inbox, or filed when it comes with a tag. */
export const addSong = defineEndpoint({
  route: "POST /api/jukebox/songs",
  body: AddSongBodySchema,
  response: AddSongResultSchema,
});

/** The most songs one batch saves or deletes: a whole playlist as offered (200). */
export const SONGS_BATCH_MAX = 200;

export const AddSongsBodySchema = z.object({
  /** The songs, each with its own title (a batch reads none from the link). */
  songs: cappedList(
    AddSongBodySchema.omit({ tags: true }).required({ title: true }),
    { max: SONGS_BATCH_MAX },
  ).min(1),
  /** Tags every one of them gets: with one they are filed, with none they go to the inbox. */
  tags: TagIdsSchema.optional(),
});
export type AddSongsBody = z.infer<typeof AddSongsBodySchema>;

export const AddSongsResultSchema = z.object({
  /** The songs added, in the order given. */
  added: cappedList(JukeboxSongRecordSchema, { max: SONGS_BATCH_MAX }),
  /** The songs whose link was a song already (or given twice): left as they are. */
  alreadySaved: cappedList(JukeboxSongRecordSchema, { max: SONGS_BATCH_MAX }),
});
export type AddSongsResult = z.infer<typeof AddSongsResultSchema>;

/** Save several links as songs in one write (a playlist, an album). */
export const addSongs = defineEndpoint({
  route: "POST /api/jukebox/songs/batch",
  body: AddSongsBodySchema,
  response: AddSongsResultSchema,
});

/**
 * Delete several songs in one write (a batch save undone). An id that is no
 * song any more is skipped; an artist left with no song is deleted.
 */
export const deleteSongs = defineEndpoint({
  route: "POST /api/jukebox/songs/delete",
  body: z.object({
    ids: cappedList(z.string().min(1), { max: SONGS_BATCH_MAX }).min(1),
  }),
  response: z.object({ deleted: z.number().int() }),
});

export const UpdateSongBodySchema = z.object({
  title: z.string().trim().min(1).optional(),
  /** The original free-form title; blank or null clears it. Kept as typed. */
  originalTitle: z.string().nullable().optional(),
  /** The artist's name (found by key, or created); null clears it. */
  artist: z.string().trim().min(1).nullable().optional(),
  /** The whole tag list, replacing the stored one. Every id must be a tag. */
  tags: TagIdsSchema.optional(),
  /** false files the song out of the inbox. */
  inbox: z.boolean().optional(),
});
export type UpdateSongBody = z.infer<typeof UpdateSongBodySchema>;

/** Edit a song. An artist left with no song by the edit is deleted. */
export const updateSong = defineEndpoint({
  route: "PATCH /api/jukebox/songs/:id",
  body: UpdateSongBodySchema,
  response: JukeboxSongRecordSchema,
});

export const ReplaceSongVideoBodySchema = z.object({
  /** The new YouTube video: a bare id. */
  videoId: VideoIdSchema,
});
export type ReplaceSongVideoBody = z.infer<typeof ReplaceSongVideoBodySchema>;

export const ReplaceSongVideoResultSchema = z.discriminatedUnion("kind", [
  /** The song plays the new video; its old link is its `replacedUrl`. */
  z.object({ kind: z.literal("replaced"), song: JukeboxSongRecordSchema }),
  /** Another song already links to this video; nothing changed. */
  z.object({
    kind: z.literal("already-saved"),
    song: JukeboxSongRecordSchema,
  }),
]);
export type ReplaceSongVideoResult = z.infer<
  typeof ReplaceSongVideoResultSchema
>;

/**
 * Give a song a new YouTube video (its old one was removed): its link becomes
 * the new video's watch link, the old link is kept as `replacedUrl` with the
 * time (`videoReplacedAt`). Title, artist, tags, inbox and listens stay. The
 * song's current video is refused (400).
 */
export const replaceSongVideo = defineEndpoint({
  route: "POST /api/jukebox/songs/:id/video",
  body: ReplaceSongVideoBodySchema,
  response: ReplaceSongVideoResultSchema,
});

/** Delete a song. An artist left with no song is deleted with it. */
export const deleteSong = defineEndpoint({
  route: "DELETE /api/jukebox/songs/:id",
});
