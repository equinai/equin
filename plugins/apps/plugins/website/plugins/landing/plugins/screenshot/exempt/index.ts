import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "e2e-harness/no-request-interception",
    paths: ["e2e/home-load.ts"],
    kind: "sanctioned",
    reason:
      "--block <substring> aborts matching requests to measure the home page's load without them, a manual perf what-if the caller asks for by name.",
  },
  {
    rule: "e2e-harness/no-request-interception",
    paths: ["e2e/frames-refused.ts"],
    kind: "sanctioned",
    reason:
      "Its subject is how the demo handles a real failure: the frame-serving Service Worker's script dropped, stalled, missing or broken, and what is reported for each. The script is a static artifact, not a read, so no forced read can stage it. It files those reports on this checkout's own website build, and runs only when asked for by name.",
  },
] satisfies Exemptions;
