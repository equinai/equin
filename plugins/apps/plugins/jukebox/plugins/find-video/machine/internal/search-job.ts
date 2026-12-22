import { defineSupervisedJob } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import { findSongVideosFrom } from "@plugins/integrations/plugins/youtube/plugins/song-videos/server";
import { youtubeSearchSource } from "@plugins/integrations/plugins/youtube/plugins/song-videos/plugins/youtube-search/server";
import {
  isArtistChannel,
  matchLabels,
  VIDEO_SEARCH_MAX,
  VideoSearchQuerySchema,
  videoSearchKey,
  type VideoMatch,
} from "../../core";
import { failVideoSearch, finishVideoSearch } from "../../server";

const videoSearchLog = defineLogSink({
  id: "jukebox-video-search",
  description:
    "Jukebox new-video searches: each YouTube search for a removed song's new video (yt-dlp), the oEmbed checks of its results and how many matches it kept.",
});

/**
 * One search for a song's new video, in a detached child (`./equin
 * supervised-exec jukebox.video-search`): yt-dlp's flat search for the typed
 * words, the results oEmbed says will not play here dropped, the rest ranked
 * against the song (`findSongVideosFrom`, YouTube's search alone — the other
 * song-video sources are a chord sheet's) and labelled. The answer, or the
 * failure, is the search's row; the dialog reads it live.
 *
 * Locked by the search's key: a second start while it runs claims nothing
 * (`beginVideoSearch` already refuses one).
 */
export const videoSearchJob = defineSupervisedJob({
  name: "jukebox.video-search",
  description:
    "Searches YouTube for a new video for a Jukebox song whose video was removed, so the person can pick one.",
  input: VideoSearchQuerySchema,
  channel: videoSearchLog,
  activity: { title: "Find a new video for a song", doing: "Searching" },
  acrossSwitch: {
    finish:
      "it writes one search's answer: the matches are right whichever commit's code wrote them",
  },
  lock: (input) => videoSearchKey(input),
  async run(input, { log, exec }) {
    log(
      `searching "${input.search}" for ${input.artist} — ${input.title}` +
        (input.lengthSec === null ? "" : ` (${input.lengthSec} s)`),
    );
    try {
      const result = await findSongVideosFrom(
        [youtubeSearchSource],
        {
          artist: input.artist,
          title: input.title,
          search: input.search,
          ...(input.lengthSec === null ? {} : { durationSec: input.lengthSec }),
        },
        exec,
        { log },
      );
      const matches: VideoMatch[] = result.candidates
        .slice(0, VIDEO_SEARCH_MAX)
        .map((c) => ({
          videoId: c.videoId,
          title: c.title,
          channel: c.channel,
          durationSec: c.durationSec,
          viewCount: c.viewCount,
          artistChannel: isArtistChannel(c.terms),
          labels: matchLabels(c.terms),
        }));
      await finishVideoSearch(input, matches);
      log(
        `${matches.length} matches (${result.refused.length} refused by oEmbed)`,
      );
    } catch (err) {
      try {
        await failVideoSearch(
          input,
          err instanceof Error ? err.message : String(err),
        );
      } catch (writeErr) {
        throw new AggregateError(
          [err, writeErr],
          "the video search failed, and recording its failure failed too",
        );
      }
      throw err;
    }
  },
  // A child that died before it could write (killed, crashed at boot) leaves
  // its search `searching`: say it stopped, so the dialog offers Try again.
  // A search that answered is not touched (failVideoSearch only moves a
  // `searching` row).
  onEnded: async (_runId, terminal, { input }) => {
    if (terminal.exitCode === 0) return;
    await failVideoSearch(
      input,
      `the search stopped without an answer (exit ${terminal.exitCode})`,
    );
  },
});
