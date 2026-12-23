// Puts this checkout's Toki Pona deck's card memory in the mock's mix by hand
// (cards-memory-seed.ts says how), to look at All cards with New, Ready and
// Resting cards. compare-diff runs the same seed itself before each Toki Pona
// cards scene, from the cards mapping's `seeds`:
//
//   ./equin run plugins/apps/plugins/flashcards/plugins/cards/e2e/cards-memory.ts
import { report } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import seed from "./cards-memory-seed";

export const e2e = {
  kind: "tool",
  target: "build",
  writes: true,
  run: {
    manual: ["stateful"],
    why: "Replaces the worktree Toki Pona deck's rounds and card memory with the mock's.",
  },
} satisfies E2eScript;

const r = report("flashcards cards memory seed");
r.note(await seed.run({ state: "cards" }));
r.ok("seeded", true);
await r.finish();
