import { defineDataDir } from "@plugins/infra/plugins/paths/core";

/**
 * `bun check -i`'s saved results, one `<checkout>.tsbuildinfo` per checkout
 * (~24 MB each), so a pass after an edit re-checks only what the edit
 * affects. Outside the checkout on purpose: `bun check -i` writes it beside
 * the tsconfig by default, which is the repo root. `bun check` rewrites a
 * checkout's file on every run, so its mtime is its last use: a checkout gone
 * for a week takes its file with it.
 */
export const bunCheckBuildInfoDir = defineDataDir({
  kind: "cache",
  name: "bun-check-tsbuildinfo",
  owner: "framework/tooling/checks/type-check/ts7",
  description:
    "bun check's incremental results (one tsbuildinfo per checkout), so the advisory ts7:bun-check check re-checks only what changed",
  reclaim: { kind: "safe" },
  sweep: { unusedForDays: 7, maxBytes: 2e9 },
});
