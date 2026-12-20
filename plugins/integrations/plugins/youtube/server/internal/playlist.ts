import { z } from "zod";
import { ensureDep, type Ready } from "@plugins/infra/plugins/deps/deps";
import {
  runPython,
  type PythonEnvSource,
} from "@plugins/infra/plugins/deps/plugins/python/deps";
import type { ExecContext } from "@plugins/infra/plugins/jobs/plugins/supervised-job/core";
import { isYoutubeListId, VideoIdSchema } from "../../core";
import { ytDlpDep } from "../../deps";

/** The most items one `readPlaylist` call may ask for. */
export const PLAYLIST_MAX_ITEMS = 500;

/** One video as its playlist's page lists it. */
export const PlaylistItemSchema = z.object({
  videoId: VideoIdSchema,
  title: z.string().min(1),
  /** The channel that posted it; "" when the page names none. */
  channel: z.string(),
  /** Null for a live stream, or when the page shows none. */
  durationSec: z.number().positive().nullable(),
});
export type PlaylistItem = z.infer<typeof PlaylistItemSchema>;

/** What YouTube says of a playlist. */
export const PlaylistReadSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("read"),
    /** The playlist's name (an album's reads "Album - <name>"). */
    title: z.string(),
    channel: z.string(),
    /** Its videos, in its order, at most the `limit` asked. */
    items: z.array(PlaylistItemSchema).max(PLAYLIST_MAX_ITEMS),
    /** The playlist holds more than `limit`. */
    truncated: z.boolean(),
  }),
  /** No such list to read (it does not exist, it is private): YouTube's own words. */
  z.object({ kind: z.literal("unavailable"), reason: z.string() }),
]);
export type PlaylistRead = z.infer<typeof PlaylistReadSchema>;

const PlaylistOutputSchema = z.intersection(
  PlaylistReadSchema,
  z.object({ ytDlpVersion: z.string() }),
);

/** A page per 100 entries (~1 s each); a minute covers 500 and a slow link. */
const PLAYLIST_TIMEOUT_MS = 60_000;

export interface PlaylistOptions {
  /** How many items to read at most (1–500). Default 200. */
  limit?: number;
  /** yt-dlp's lines and the dep install's. */
  log?: (line: string) => void;
}

/**
 * A playlist's videos, in its order, with an installed yt-dlp (`ready` =
 * `ytDlpDep`, ensured): the playlist's own page read flat — no video page
 * opened, nothing downloaded. A list YouTube will not give (gone, private)
 * is an `unavailable` answer.
 *
 * Throws for an id that names no fixed list (a Mix), and when yt-dlp fails
 * for anything but the list itself (a network error, a bot check).
 */
export async function readPlaylistWith(
  ready: Ready<PythonEnvSource>,
  listId: string,
  opts: PlaylistOptions = {},
): Promise<PlaylistRead> {
  if (ready.dep.id !== ytDlpDep.id) {
    throw new Error(
      `readPlaylistWith needs the ${ytDlpDep.id} env, got ${ready.dep.id}`,
    );
  }
  if (!isYoutubeListId(listId)) {
    throw new Error(`not a YouTube playlist that can be listed: ${listId}`);
  }
  const { ytDlpVersion: _version, ...read } = await runPython(ready, {
    module: "youtube_audio.playlist",
    input: { listId, limit: opts.limit ?? 200, bunPath: process.execPath },
    output: PlaylistOutputSchema,
    timeoutMs: PLAYLIST_TIMEOUT_MS,
    log: opts.log,
  });
  return read;
}

/**
 * `readPlaylistWith`, installing yt-dlp on first use — so it demands an
 * `ExecContext`: run it from a supervised job's `run` body.
 */
export async function readPlaylist(
  listId: string,
  exec: ExecContext,
  opts: PlaylistOptions = {},
): Promise<PlaylistRead> {
  const ready = await ensureDep(ytDlpDep, exec, { log: opts.log });
  return readPlaylistWith(ready, listId, opts);
}
