import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { db } from "@plugins/database/server";
import { youtubeWatchUrl } from "@plugins/integrations/plugins/youtube/core";
import {
  importSongs,
  insertListens,
  jukeboxTagTreeServed,
  recordVideoLengths,
  _jukeboxSongs,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/server";
import type { JukeboxFixture } from "../../core";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Write `fixture` into an empty Jukebox through the app's own write paths: the
 * songs through the import, their videos' lengths as the length job records
 * them (it runs yt-dlp, which a browser host has not), and their plays into
 * the listens log, backdated. Throws when a song is already in the library —
 * two of the fixture sharing a video, or a second write.
 */
export async function writeJukeboxFixture(
  fixture: JukeboxFixture,
  now: number = wallNow("human-time"),
): Promise<void> {
  const { skipped } = await importSongs(jukeboxTagTreeServed, {
    songs: fixture.songs.map((song) => ({
      title: song.title,
      url: youtubeWatchUrl(song.video.id),
      ...(song.artist === undefined ? {} : { artist: song.artist }),
      tags: song.tags.map((path) => [...path]),
      addedAt: song.savedOn,
      inbox: song.inbox ?? false,
    })),
  });
  if (skipped > 0) {
    throw new Error(
      `[jukebox fixture] ${skipped} songs link to a video that is a song already`,
    );
  }
  await recordVideoLengths(
    fixture.songs.map(({ video }) => ({
      videoId: video.id,
      kind: "length",
      ms: video.lengthSec * 1000,
    })),
  );
  const rows = await db
    .select({ id: _jukeboxSongs.id, youtubeId: _jukeboxSongs.youtubeId })
    .from(_jukeboxSongs);
  const songIds = new Map(rows.map((r) => [r.youtubeId, r.id]));
  await insertListens(
    fixture.songs.flatMap((song) => {
      const songId = songIds.get(song.video.id);
      if (songId === undefined) {
        throw new Error(`[jukebox fixture] "${song.title}" was not written`);
      }
      return (song.playedDaysAgo ?? []).map((days) => ({
        songId,
        kind: "play" as const,
        at: new Date(now - days * DAY_MS),
      }));
    }),
  );
}
