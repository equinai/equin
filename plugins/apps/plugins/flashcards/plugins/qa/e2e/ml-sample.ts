// Seeds this build's "ML interview" deck as the prototype's ten sample cards
// (ml-sample-seed.ts says what it leaves), by hand. compare-diff runs the
// same seed itself before each interview scene, from the Flashcards mappings'
// `seeds`:
//
//   ./equin run plugins/apps/plugins/flashcards/plugins/qa/e2e/ml-sample.ts
import { report } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import seed, { DECK, PROTO } from "./ml-sample-seed";

export const e2e = {
  kind: "tool",
  target: "build",
  writes: true,
  run: {
    manual: ["stateful"],
    why: "makes the build's deck \"ML interview\" the mock's sample and clears its memory; no tool deletes a deck",
  },
} satisfies E2eScript;

const r = report(`flashcards: seed "${DECK}" from ${PROTO}`);
r.note(await seed.run({ state: "start" }));
r.ok("seeded", true);
await r.finish();
