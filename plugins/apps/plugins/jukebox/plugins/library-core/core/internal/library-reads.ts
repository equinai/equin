import { z } from "zod";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import { liveValue } from "@plugins/network/plugins/live/core";
import { TAG_TREE_MAX } from "@plugins/tag-tree/plugins/engine/core";
import {
  decodeFilter,
  FilterError,
} from "@plugins/network/plugins/live/plugins/filter/core";
import { jukeboxSongs } from "./resources";
import { SAVED_VIEW_IDS } from "./saved-views";
import {
  jukeboxArtistIdKind,
  jukeboxSongIdKind,
  jukeboxTagIdKind,
} from "./id-kinds";

// Two reads over the whole library that no window of songs answers: the
// library's SHAPE (what the sidebar's tag tree counts and nests) and a
// PLAYLIST (every playable song of a scope, for Play / Shuffle / play group).

/** How many pictures a tag's cover mosaic holds. */
export const TAG_COVERS_MAX = 4;

/** The artists the shape lists: every one (the imported bookmarks hold 272). */
const SHAPE_ARTISTS_MAX = 2000;

/** One tag, rolled up over its subtree (itself and every tag nested under it). */
export const LibraryShapeTagSchema = z.object({
  id: jukeboxTagIdKind.schema,
  /** Songs carrying the tag or a tag under it — each song once. */
  songs: z.number().int(),
  /** Artists with at least one of those songs. */
  artists: z.number().int(),
  /** Up to four playable YouTube ids among them, most recently saved first: its cover mosaic. */
  covers: cappedList(z.string(), { max: TAG_COVERS_MAX }),
});
export type LibraryShapeTag = z.infer<typeof LibraryShapeTagSchema>;

/** One artist with at least one song. */
export const LibraryShapeArtistSchema = z.object({
  id: jukeboxArtistIdKind.schema,
  songs: z.number().int(),
  /** Of them, still in the inbox. */
  inbox: z.number().int(),
  /**
   * The tags its songs carry, as stored (each song's most specific ones),
   * each with how many of its songs carry it: the sidebar nests the artist
   * under each, ranked and counted by that tag's songs.
   */
  tags: cappedList(
    z.object({ id: jukeboxTagIdKind.schema, songs: z.number().int() }),
    { max: TAG_TREE_MAX },
  ),
  /** Its most recently saved playable YouTube id — its avatar; null when none plays. */
  cover: z.string().nullable(),
});
export type LibraryShapeArtist = z.infer<typeof LibraryShapeArtistSchema>;

export const LibraryShapeSchema = z.object({
  /** Every tag at least one song reaches; a tag absent here holds no song. */
  tags: cappedList(LibraryShapeTagSchema, { max: TAG_TREE_MAX }),
  artists: cappedList(LibraryShapeArtistSchema, { max: SHAPE_ARTISTS_MAX }),
  /**
   * When the `RECENTLY_SAVED_COUNT`th latest save was saved (ISO): where
   * "Recently saved" starts. Null while the library holds fewer songs.
   */
  recentSince: z.iso.datetime().nullable(),
});
export type LibraryShape = z.infer<typeof LibraryShapeSchema>;

/**
 * The library's shape, live, recomputed on any write to the songs, artists,
 * tags or the dead-video ledger: per tag its rolled-up song and artist counts
 * and cover, per artist its songs, inbox count, tags and avatar. One small
 * value (a tag tree of at most 500, an artist per row) — what the sidebar
 * draws its tree from, never a window of songs it could not count whole.
 */
export const jukeboxLibraryShape = liveValue("jukebox.library-shape", {
  schema: LibraryShapeSchema,
});

// ── Playlists ────────────────────────────────────────────────────────────────

/** Where a playlist's songs come from: the sidebar's selection. */
export const PlaylistScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }),
  /** The tag and every tag nested under it. */
  z.object({ kind: z.literal("tag"), tagId: jukeboxTagIdKind.schema }),
  z.object({ kind: z.literal("artist"), artistId: jukeboxArtistIdKind.schema }),
  /** A saved view (`SAVED_VIEWS`), its filter read on the server's clock. */
  z.object({ kind: z.literal("view"), viewId: z.enum(SAVED_VIEW_IDS) }),
  /** The songs not filed yet. */
  z.object({ kind: z.literal("inbox") }),
]);
export type PlaylistScope = z.infer<typeof PlaylistScopeSchema>;

/**
 * One group of the song view, narrowing the scope: a value of a column the
 * view groups by (null: the songs with none — "Other artists"), or the saved
 * date range of a date group (a year, as the browser's clock cuts it).
 */
export const PlaylistGroupSchema = z.discriminatedUnion("by", [
  z.object({
    by: z.enum(["artist", "genre", "source"]),
    value: z.string().nullable(),
  }),
  z.object({
    by: z.literal("addedAt"),
    /** ISO instants, `from` inclusive, `to` exclusive. */
    from: z.iso.datetime(),
    to: z.iso.datetime(),
  }),
]);
export type PlaylistGroup = z.infer<typeof PlaylistGroupSchema>;

/** The songs window's sortable columns (`jukeboxSongs.sortable`), as a playlist orders by them. */
export const PLAYLIST_ORDER_FIELDS = [
  "title",
  "artist",
  "genre",
  "source",
  "addedAt",
  "playCount",
  "skipCount",
  "lastPlayedAt",
] as const satisfies readonly (typeof jukeboxSongs.sortable)[number][];

/** True when `json` is the canonical encoding of a filter over the songs window's columns. */
function isSongsFilter(json: string): boolean {
  try {
    decodeFilter(json, jukeboxSongs.filterable);
    return true;
  } catch (err) {
    if (err instanceof FilterError) return false;
    throw err;
  }
}

export const PlaylistQuerySchema = z.object({
  scope: PlaylistScopeSchema,
  group: PlaylistGroupSchema.optional(),
  /**
   * What the song view narrows the scope by — its filter and its search
   * (data-view's `DataViewLiveRead.viewWhere`) — in the filter language's
   * canonical encoding over the songs window's columns. Absent: the whole
   * scope.
   */
  where: z
    .string()
    .refine(isSongsFilter, "not a filter over the songs window's columns")
    .optional(),
  /**
   * The order the song view reads its songs in (`DataViewLiveRead.orderBy`:
   * its sort, else the window's default), ties broken by the song's id as
   * the window breaks them. Absent: the window's default, most recently
   * saved first.
   */
  orderBy: cappedList(
    z.object({
      field: z.enum(PLAYLIST_ORDER_FIELDS),
      direction: z.enum(["asc", "desc"]),
    }),
    { max: PLAYLIST_ORDER_FIELDS.length },
  ).optional(),
});
export type PlaylistQuery = z.infer<typeof PlaylistQuerySchema>;

/** The most songs a playlist plays: more than the whole library holds today (3.5k). */
export const PLAYLIST_MAX = 5000;

/** A song as a queue plays it (the player's `QueueSong`). */
export const PlaylistSongSchema = z.object({
  id: jukeboxSongIdKind.schema,
  title: z.string(),
  artist: z.string().nullable(),
  youtubeId: z.string(),
  /** The year it was saved (UTC), as the library's year groups read it. */
  yearSaved: z.number().int(),
});

export const PlaylistSchema = z.object({
  /** The scope's PLAYABLE songs (a YouTube video not known dead), in order. */
  songs: cappedList(PlaylistSongSchema, { max: PLAYLIST_MAX }),
  /** How many playable songs the scope holds: more than `songs` once past {@link PLAYLIST_MAX}. */
  total: z.number().int(),
});
export type Playlist = z.infer<typeof PlaylistSchema>;

/**
 * Every playable song of a scope (optionally one group of it), in order —
 * read when a Play, Shuffle or a group's play is pressed, never kept: a
 * playlist is the scope as it stands at that press.
 */
export const jukeboxPlaylist = liveValue("jukebox.playlist", {
  schema: PlaylistSchema,
  query: PlaylistQuerySchema,
  load: "on-demand",
});
