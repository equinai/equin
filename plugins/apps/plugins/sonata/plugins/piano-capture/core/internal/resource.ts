import { liveCollection } from "@plugins/network/plugins/live/core";
import { pianoSessionsEntityRef } from "./entity";

/** Every recorded piano session, newest first. */
export const pianoSessions = liveCollection("sonata.piano-sessions", {
  from: pianoSessionsEntityRef,
  pick: [
    "startedAt",
    "durationMs",
    "noteCount",
    "pedalChanges",
    "source",
    "endReason",
  ],
  carry: { pick: ["id", "endedAt", "pitchLow", "pitchHigh", "path"] },
  id: "id",
  sortable: ["startedAt", "durationMs", "noteCount"],
  default: { orderBy: [["startedAt", "desc"]], limit: 50 },
  maxLimit: 200,
  scopedColumns: true,
});
