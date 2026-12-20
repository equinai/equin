import { db } from "@plugins/database/server";
import { HttpError, implement } from "@plugins/infra/plugins/endpoints/server";
import { youtubeVideoId } from "@plugins/integrations/plugins/youtube/core";
import {
  addSong,
  addSongs,
  deleteSong,
  deleteSongs,
  jukeboxListenIdKind,
  jukeboxSongIdKind,
  recordListen,
  replaceSongVideo,
  reportVideoRefused,
  sweepVideos,
  updateSong,
} from "../../core";
import { _jukeboxListens } from "./tables";
import { recordVideoRefused, sweepVideosJob } from "./videos";
import { titleOfLink } from "./link-title";
import {
  addSong as saveSong,
  addSongs as saveSongs,
  deleteSong as removeSong,
  deleteSongs as removeSongs,
  replaceSongVideo as replaceVideo,
  updateSong as editSong,
} from "./songs-repo";

export const handleAddSong = implement(addSong, async ({ body }) =>
  saveSong({ ...body, title: body.title ?? (await titleOfLink(body.url)) }),
);

export const handleAddSongs = implement(addSongs, async ({ body }) =>
  saveSongs(body),
);

export const handleDeleteSongs = implement(deleteSongs, async ({ body }) => ({
  deleted: await removeSongs(body.ids),
}));

export const handleUpdateSong = implement(
  updateSong,
  async ({ params, body }) => editSong(params.id, body),
);

export const handleReplaceSongVideo = implement(
  replaceSongVideo,
  async ({ params, body }) => replaceVideo(params.id, body.videoId),
);

export const handleDeleteSong = implement(deleteSong, async ({ params }) => {
  await removeSong(params.id);
});

export const handleReportVideoRefused = implement(
  reportVideoRefused,
  async ({ params, body }) => {
    // A bare id only: a report never mints a row for something else.
    if (youtubeVideoId(params.videoId) !== params.videoId) {
      throw new HttpError(400, `not a YouTube video id: ${params.videoId}`);
    }
    return { status: await recordVideoRefused(params.videoId, body.code) };
  },
);

export const handleSweepVideos = implement(sweepVideos, async () => {
  await sweepVideosJob.enqueue({});
  return { queued: true as const };
});

export const handleRecordListen = implement(
  recordListen,
  async ({ params, body }) => {
    const songId = jukeboxSongIdKind.schema.safeParse(params.id);
    if (!songId.success) {
      throw new HttpError(400, `not a song id: ${params.id}`);
    }
    // The song's foreign key refuses an id that is no song.
    await db.insert(_jukeboxListens).values({
      id: jukeboxListenIdKind.mint(),
      songId: songId.data,
      kind: body.kind,
    });
  },
);
