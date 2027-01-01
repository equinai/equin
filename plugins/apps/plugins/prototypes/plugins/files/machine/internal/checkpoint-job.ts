import { z } from "zod";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { checkpointPrototypeRecords } from "../../server";

// Moves the prototypes records' journal mark forward (`records.ts`'
// `checkpoint`), so main's next restart replays only the journal since the
// last tick. A schedule, because what it follows has no change signal worth
// hearing: the mark has to move with the FSEvents journal, which moves with
// every change on the volume (~300k event ids a minute on a busy day), and a
// replay costs every one of them since the mark (~0.15 µs each) — so a mark
// left at the process's own boot cost a restart its whole previous life
// (~20 min: ~1.2 s). A tick is a replay of the last few minutes, a re-listing
// of the folders it names (usually none) and one write of the kept listings.
//
// Main only (the default): main is what restarts ~65 times a day under its
// tabs' replay; a worktree backend keeps its boot's mark.
export const checkpointRecordsJob = defineJob({
  name: "prototypes.checkpoint-records",
  description:
    "Records how far the prototypes list is known to be up to date, so after a restart it re-lists only the prototypes that changed since, not every one.",
  hold: "seconds",
  input: z.object({}),
  event: z.never(),
  dedup: "singleton",
  schedule: { cron: "*/5 * * * *" },
  async run() {
    await checkpointPrototypeRecords();
  },
});
