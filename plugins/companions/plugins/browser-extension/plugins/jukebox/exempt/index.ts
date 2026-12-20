import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "e2e-harness/no-request-interception",
    paths: ["e2e/save-probe.ts"],
    kind: "sanctioned",
    reason:
      "Stubs youtube.com with a static page: only the tab's URL matters to the section (the video and the list are asked of YouTube by equin's server), and the real watch page redirects to a consent page; not the app under test.",
  },
] satisfies Exemptions;
