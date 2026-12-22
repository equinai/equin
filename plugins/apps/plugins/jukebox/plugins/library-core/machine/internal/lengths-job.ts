import { z } from "zod";
import { defineSupervisedJob } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import {
  readVideoLengths,
  VIDEO_LENGTHS_MAX_IDS,
} from "@plugins/integrations/plugins/youtube/server";
import {
  recordVideoLengths,
  videosWithoutLength,
  type RecordedLength,
} from "../../server";

const videoLengthsLog = defineLogSink({
  id: "jukebox-video-lengths",
  description:
    "Jukebox video lengths: each batch of videos whose length was read from YouTube (yt-dlp, nothing played), the ones YouTube had no length for and why, and each run's tally.",
});

/**
 * Read the length of every video a song links to whose length is due
 * (`videosWithoutLength`: never asked, or a `retry` whose day of rest is
 * over; not one oEmbed found removed), 50 at a time
 * (`readVideoLengths`: a flat search for each id, its page for the rest),
 * each batch written as it lands — so a run killed midway keeps what it read,
 * and the next one starts where it stopped.
 *
 * Runs in a detached child (yt-dlp, minutes for a whole library). Started by
 * `jukebox.videoLinked` (an add, an import, a replaced video) and at a boot
 * of main when any video's length is due: never on a schedule. One run at a time (the
 * built-in ledger's job-wide lock): a link landing while it runs is read by
 * the same run (it reads the ledger again after each batch) or, past its last
 * read, by the run `onEnded` starts.
 *
 * A failure of the session (a network error, a bot check, YouTube's "try
 * again later") fails the run: nothing is written for that batch, so it is
 * asked again on the next run. One odd video is a `retry` answer instead, so
 * it never holds up the videos after it.
 */
export const videoLengthsJob = defineSupervisedJob({
  name: "jukebox.videos.lengths",
  description:
    "Reads from YouTube how long each Jukebox song's video is, without playing it, so every song shows its length — and keeps it once its video is removed.",
  input: z.object({}),
  channel: videoLengthsLog,
  activity: {
    title: "Read the length of the songs' videos",
    doing: "Reading",
  },
  acrossSwitch: {
    finish:
      "each batch writes YouTube's answers for its videos: right whichever commit's code wrote them",
  },
  async run(_input, { log, exec }) {
    const asked = new Set<string>();
    let lengths = 0;
    let none = 0;
    let retry = 0;
    for (;;) {
      const batch = await videosWithoutLength(VIDEO_LENGTHS_MAX_IDS);
      if (batch.length === 0) break;
      const again = batch.filter((id) => asked.has(id));
      if (again.length > 0) {
        // Every id asked was written, so the ledger cannot list it again.
        throw new Error(
          `videos asked this run are still without a length: ${again.join(", ")}`,
        );
      }
      for (const id of batch) asked.add(id);
      const answers = await readVideoLengths(batch, exec, { log });
      const recorded: RecordedLength[] = answers.map((a) => {
        if (a.kind === "length") {
          lengths += 1;
          return {
            videoId: a.videoId,
            kind: "length",
            // Whole seconds, at least one: a positive length stays one.
            ms: Math.max(1, Math.round(a.sec)) * 1000,
          };
        }
        if (a.kind === "retry") {
          retry += 1;
          log(`${a.videoId}: no length yet, asked again later (${a.reason})`);
          return { videoId: a.videoId, kind: "retry" };
        }
        none += 1;
        log(`${a.videoId}: no length (${a.reason})`);
        return { videoId: a.videoId, kind: "none" };
      });
      await recordVideoLengths(recorded);
      log(`${asked.size} videos read so far`);
    }
    log(
      `${lengths} lengths read, ${none} videos YouTube had none for, ${retry} to ask again later`,
    );
  },
  // A link that landed after the run's last read of the ledger, while the
  // run still held the lock, claimed nothing: start the run that reads it.
  onEnded: async (_runId, terminal) => {
    if (terminal.exitCode !== 0) return;
    if ((await videosWithoutLength(1)).length > 0) {
      await videoLengthsJob.enqueue({});
    }
  },
});
