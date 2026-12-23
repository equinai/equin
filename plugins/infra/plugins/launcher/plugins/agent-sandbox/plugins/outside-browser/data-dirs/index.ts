import { defineDataDir } from "@plugins/infra/plugins/paths/core";

/**
 * The outside-browser lease processes' runtime files: one pid file and one
 * output log per lease, removed by the lease process when it exits cleanly.
 * What a killed or failed lease leaves is removed by a later launch, a day on
 * (`machine/internal/sweep.ts`).
 */
export const outsideBrowserDir = defineDataDir({
  kind: "services",
  name: "outside-browser",
  owner: "infra/launcher/agent-sandbox/outside-browser",
  description:
    "Each outside-browser lease process's pid file and output log — the Chromium a sandboxed agent script drives from outside the Agent Bash sandbox",
  // A pid and a log mean nothing once their process is gone.
  reclaim: { kind: "restart" },
  logs: [
    {
      pattern: "*.log",
      bound: {
        kind: "truncate-on-start",
        reason:
          "one file per lease, written by that lease only: its own error lines, over at most 2 h awake; removed as the lease ends cleanly, else by the first launch a day later",
      },
    },
  ],
});

/**
 * The lease process's code: self-contained bundles of `bin/lease.ts`
 * (`infra/spawn/daemon/bundle`), one `<hash>.bundle` per distinct content,
 * which a lease runs from instead of a checkout.
 */
export const outsideBrowserBundlesDir = defineDataDir({
  kind: "cache",
  name: "outside-browser-bundles",
  owner: "infra/launcher/agent-sandbox/outside-browser",
  description:
    "Self-contained bundles of the outside-browser lease process's code (one per distinct content), which a lease runs from instead of a checkout",
  // A running lease holds its bundle; the next launch makes it again and
  // reclaims every bundle no lease holds.
  reclaim: { kind: "restart" },
});

export default [outsideBrowserDir, outsideBrowserBundlesDir];
