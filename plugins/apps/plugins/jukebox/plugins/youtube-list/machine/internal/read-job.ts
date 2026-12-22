import { defineSupervisedJob } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import { readPlaylist } from "@plugins/integrations/plugins/youtube/server";
import { YOUTUBE_LIST_MAX, YoutubeListQuerySchema } from "../../core";
import { failYoutubeListRead, finishYoutubeListRead } from "../../server";

const youtubeListLog = defineLogSink({
  id: "jukebox-youtube-list",
  description:
    "Jukebox playlist reads: each YouTube playlist or album listed (yt-dlp) to save its videos as songs, and how many videos it gave.",
});

/**
 * One read of a YouTube playlist, in a detached child (`./equin
 * supervised-exec jukebox.youtube-list`): yt-dlp's flat listing of the
 * playlist's page. The answer, or the failure, is the list's row; the
 * extension's Jukebox section reads it live.
 *
 * Locked by the list: a second start while it runs claims nothing
 * (`beginYoutubeListRead` already refuses one).
 */
export const youtubeListJob = defineSupervisedJob({
  name: "jukebox.youtube-list",
  description:
    "Lists a YouTube playlist's or album's videos, so the person can save them to the Jukebox as songs.",
  input: YoutubeListQuerySchema,
  channel: youtubeListLog,
  activity: { title: "List a playlist's videos", doing: "Reading" },
  acrossSwitch: {
    finish:
      "it writes one list's answer: the videos are right whichever commit's code wrote them",
  },
  lock: (input) => input.listId,
  async run(input, { log, exec }) {
    log(`reading playlist ${input.listId}`);
    try {
      const read = await readPlaylist(input.listId, exec, {
        limit: YOUTUBE_LIST_MAX,
        log,
      });
      if (read.kind === "unavailable") {
        // YouTube's answer about the list, not a failure of the read.
        await failYoutubeListRead(input.listId, read.reason);
        log(`unavailable: ${read.reason}`);
        return;
      }
      const { kind: _kind, ...list } = read;
      await finishYoutubeListRead(input.listId, list);
      log(
        `${list.items.length} videos` + (list.truncated ? " (truncated)" : ""),
      );
    } catch (err) {
      try {
        await failYoutubeListRead(
          input.listId,
          err instanceof Error ? err.message : String(err),
        );
      } catch (writeErr) {
        throw new AggregateError(
          [err, writeErr],
          "the playlist read failed, and recording its failure failed too",
        );
      }
      throw err;
    }
  },
  // A child that died before it could write (killed, crashed at boot) leaves
  // its list `reading`: say it stopped, so the section offers Try again. A
  // read that answered is not touched (failYoutubeListRead only moves a
  // `reading` row).
  onEnded: async (_runId, terminal, { input }) => {
    if (terminal.exitCode === 0) return;
    await failYoutubeListRead(
      input.listId,
      `the read stopped without an answer (exit ${terminal.exitCode})`,
    );
  },
});
