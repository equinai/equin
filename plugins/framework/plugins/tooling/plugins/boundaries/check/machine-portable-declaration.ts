import type { Check } from "@plugins/framework/plugins/tooling/core";
import { defineFoldCheck } from "@plugins/framework/plugins/tooling/plugins/checks/core";
import { platformTaintOf } from "../core/portability";
import {
  isMachineModule,
  machineDeclarersFold,
  type MachineDeclarer,
} from "./machine-portable-declaration.scan";

const MACHINE_PORTABLE_DECLARATION = "boundaries:machine-portable-declaration";

/**
 * Every declarer of a portable retention / warm-up whose closure reaches no
 * platform API, as a failure line.
 */
export async function misplacedMachineDeclarations(
  declarers: readonly MachineDeclarer[],
  on: {
    /** Whether `module`'s static closure reaches a platform API. */
    reachesPlatform: (module: string) => Promise<boolean>;
    /** Whether `module` carries a sanctioned exemption. */
    skips: (module: string) => boolean;
  },
): Promise<string[]> {
  const failures: string[] = [];
  for (const { module, declared } of declarers) {
    if (on.skips(module) || (await on.reachesPlatform(module))) continue;
    failures.push(
      `${module} declares ${declared.join(", ")} and its closure reaches no platform API`,
    );
  }
  return failures;
}

/**
 * A retention or warm-up declared in `machine/` runs on the desktop only —
 * which is right only when it needs the computer. Retention and warm-up are
 * portable (`infra/retention`, `infra/warmup`: each host runs them, and the
 * host says which warm-ups it admits), so a declaration whose own code reaches
 * no platform API belongs in `server/`, where the browser host runs it too.
 * Splitting it into `machine/` silently drops it from every browser host.
 *
 * Read per declaring module, not per barrel, so a machine half that holds both
 * a real platform job and a portable sweep is still caught: each declaring
 * module's static closure (dynamic imports cut, read off the module graph:
 * `platformTaintOf`) is scanned with the server-portability matcher (rules 1 and 2 of `core/portability.ts`), and a module whose closure is
 * clean is reported.
 *
 * Exemptable per module, for a declaration that is desktop-only by policy
 * rather than by need: a `sanctioned` exemption naming the reason.
 */
export const machinePortableDeclarationCheck: Check = defineFoldCheck({
  id: MACHINE_PORTABLE_DECLARATION,
  description:
    "no machine/ module declares a retention (defineRetention / markCascadeBounded) or warm-up (defineWarmup) whose own static closure reaches no platform API — a portable declaration lives in server/, so every host runs it",
  exemptable: {
    [MACHINE_PORTABLE_DECLARATION]:
      "declares a portable retention / warm-up in machine/ though its closure needs no platform API (desktop-only by policy)",
  },
  context: () => null,
  files: (repo) => repo.under("plugins").filter(isMachineModule),
  // The file set itself: the verdict walks the module graph of the few
  // declarers only.
  facts: (ctx) => ctx.repo(),
  fold: machineDeclarersFold,
  async verdict(declarers, { facts: repo }, ctx) {
    const exempt = await ctx.exempt(MACHINE_PORTABLE_DECLARATION);
    const failures = await misplacedMachineDeclarations(declarers, {
      reachesPlatform: async (module) =>
        (await platformTaintOf(repo, [module])).needsComputer(module),
      skips: (module) => exempt.skips(module),
    });
    if (failures.length === 0) return { ok: true };
    return {
      ok: false,
      message: failures.join("\n  "),
      hint:
        "It declares a portable retention / warm-up; it runs on every host — move it to the plugin's " +
        "server/ half (register it from server/index.ts, whose closure must stay portable — nothing in it needing the computer). If it is " +
        "desktop-only by policy, declare a sanctioned exemption with the reason.",
    };
  },
});
