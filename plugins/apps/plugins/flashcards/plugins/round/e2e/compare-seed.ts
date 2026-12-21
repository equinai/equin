// Puts this checkout's Toki Pona deck in one compare scene's state by hand
// (compare-scene-seed.ts says how). compare-diff runs the same seed itself
// before each round and ask scene, from the round mapping's `seeds`:
//
//   ./equin run plugins/apps/plugins/flashcards/plugins/round/e2e/compare-seed.ts --scene ask-toki
import {
  report,
  requireArg,
  usage,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import seed, { SCENES } from "./compare-scene-seed";

export const e2e = {
  kind: "tool",
  target: "build",
  writes: true,
  run: {
    manual: ["stateful", "arguments"],
    why: "Wipes the worktree deck's rounds, memory and ask threads to seed one compare scene.",
  },
} satisfies E2eScript;

const scenes = Object.keys(SCENES).join(" | ");
const scene = requireArg("scene", `--scene <${scenes}> is required`);
if (SCENES[scene] === undefined)
  usage(`--scene ${scene} is not one of ${scenes}`);

const r = report(`flashcards compare seed: ${scene}`);
r.note(await seed.run({ state: scene }));
r.ok("seeded", true);
await r.finish();
