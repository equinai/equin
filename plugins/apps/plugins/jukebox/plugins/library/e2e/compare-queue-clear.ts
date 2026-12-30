// Empties this build's shared play queue by hand (compare-queue-seed.ts says
// why). compare-diff runs the same seed itself before each state:
//
//   ./equin run plugins/apps/plugins/jukebox/plugins/library/e2e/compare-queue-clear.ts
import { report } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import seed from "./compare-queue-seed";

export const e2e = {
  kind: "tool",
  target: "build",
  writes: true,
  run: {
    manual: ["stateful"],
    why: "Empties the worktree's shared play queue, stopping whatever it plays.",
  },
} satisfies E2eScript;

const r = report("jukebox compare seed: empty queue");
r.note(await seed.run({ state: "all" }));
r.ok("seeded", true);
await r.finish();
