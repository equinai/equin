import { defineDataDir } from "@plugins/infra/plugins/paths/core";
import { sonataDir } from "@plugins/apps/plugins/sonata/data-dirs";

/**
 * Every recorded session: `YYYY/MM/<start>-<id>.mid` and its `.json`, plus the
 * open sessions' `.journal` at the top. The user's performances, and the only
 * copy: in Sonata's app dir, which nothing reclaims.
 */
export const pianoSessionsDir = sonataDir.subdir("piano-sessions");

/** Where the recorder's stdout and stderr land. */
export const pianoCaptureLogs = defineDataDir({
  kind: "logs",
  name: "piano-capture",
  owner: "apps/sonata/piano-capture",
  description:
    "The piano recorder's stdio capture, when it runs as the dev.equin.piano-recorder login service",
  reclaim: { kind: "safe" },
  logs: [
    {
      pattern: "recorder-stdio.log",
      bound: {
        kind: "truncate-on-start",
        reason:
          "one line per piano connected and per session saved, emptied each time the service is installed",
      },
    },
  ],
});

export default [pianoCaptureLogs];
