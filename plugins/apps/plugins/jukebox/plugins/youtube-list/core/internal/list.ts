import { z } from "zod";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import { liveValue } from "@plugins/network/plugins/live/core";
import { defineEndpoint } from "@plugins/infra/plugins/endpoints/core";
import {
  isYoutubeListId,
  VideoIdSchema,
} from "@plugins/integrations/plugins/youtube/core";

// ── A YouTube playlist's videos, to save as songs ────────────────────────────
//
// A playlist (an album is one) is read from YouTube by yt-dlp, which needs
// the computer and takes a second or two — so a read is started by an
// endpoint, runs as a job, and its answer is kept per list and read live.

/** The most videos of one list offered: an album holds 10–30, a long playlist is cut here. */
export const YOUTUBE_LIST_MAX = 200;

/** A list read less than this long ago is not read again on open. */
export const YOUTUBE_LIST_FRESH_MS = 10 * 60 * 1000;

/**
 * A read still `reading` this long after it started is taken for dead (its
 * child was killed before it could write) and may be started again.
 */
export const YOUTUBE_LIST_STALE_MS = 3 * 60 * 1000;

/** A playlist id that names a fixed list (never a Mix). */
export const YoutubeListIdSchema = z
  .string()
  .refine(isYoutubeListId, "not a YouTube playlist that can be listed");

export const YoutubeListQuerySchema = z.object({ listId: YoutubeListIdSchema });
export type YoutubeListQuery = z.infer<typeof YoutubeListQuerySchema>;

/** One video of a list, as the playlist's page names it. */
export const YoutubeListItemSchema = z.object({
  videoId: VideoIdSchema,
  title: z.string().min(1),
  /** The channel that posted it; "" when the page names none. */
  channel: z.string(),
  durationSec: z.number().positive().nullable(),
});
export type YoutubeListItem = z.infer<typeof YoutubeListItemSchema>;

export const YoutubeListSchema = z.object({
  /** The playlist's name (an album's reads "Album - <name>"). */
  title: z.string(),
  channel: z.string(),
  /** Its videos, in its order. */
  items: cappedList(YoutubeListItemSchema, { max: YOUTUBE_LIST_MAX }),
  /** The playlist holds more than `YOUTUBE_LIST_MAX`: these are its first. */
  truncated: z.boolean(),
});
export type YoutubeList = z.infer<typeof YoutubeListSchema>;

/**
 * A list's state. `none`: never read. `reading` keeps the last answer to
 * show meanwhile (null when there was none). `failed`: YouTube would not give
 * it (gone, private — its own words) or the read itself failed.
 */
export const YoutubeListStateSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({
    kind: z.literal("reading"),
    startedAt: z.coerce.date(),
    previous: YoutubeListSchema.nullable(),
  }),
  z.object({
    kind: z.literal("read"),
    list: YoutubeListSchema,
    at: z.coerce.date(),
  }),
  z.object({
    kind: z.literal("failed"),
    error: z.string(),
    at: z.coerce.date(),
  }),
]);
export type YoutubeListState = z.infer<typeof YoutubeListStateSchema>;

/** One YouTube list's state, live: shown while its read runs and when it lands. */
export const jukeboxYoutubeList = liveValue("jukebox.youtube-list", {
  schema: YoutubeListStateSchema,
  query: YoutubeListQuerySchema,
  load: "on-demand",
});

export const ReadYoutubeListBodySchema = YoutubeListQuerySchema.extend({
  /** false: only when there is no recent answer; true: ask YouTube again. */
  refresh: z.boolean(),
});
export type ReadYoutubeListBody = z.infer<typeof ReadYoutubeListBodySchema>;

/**
 * Read a YouTube playlist's videos: they land in `jukebox.youtube-list`.
 * Runs yt-dlp in a detached child, so it needs the computer. `started`: a
 * read is queued (or one already runs); `fresh`: a recent answer stands and
 * nothing was asked.
 */
export const readYoutubeList = defineEndpoint({
  route: "POST /api/jukebox/youtube-lists",
  needsMachine: { feature: "Reading a YouTube playlist" },
  body: ReadYoutubeListBodySchema,
  response: z.object({ kind: z.enum(["started", "fresh"]) }),
});
