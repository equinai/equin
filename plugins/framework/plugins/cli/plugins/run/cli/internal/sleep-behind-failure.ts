import { sleepThatCutRun } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import type { ClockStamp } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";

/** The e2e harness's usage refusal: true whether or not the machine slept. */
const USAGE_EXIT = 2;

/**
 * The ms of machine sleep that may have caused a script's failure, or `null`
 * when the failure stands. Only an e2e script's: Playwright's timers count
 * time asleep. Judged by the command, not the harness, so an uncaught throw
 * or a script's own `exit(1)` counts too. A scheduled run it names is run
 * again instead of reported (supervised-job, `SUPERVISED_EXIT_SLEPT_THROUGH`).
 */
export function sleepBehindFailure(run: {
  kind: "e2e" | "script";
  exitCode: number;
  from: ClockStamp;
  to: ClockStamp;
}): number | null {
  if (run.kind !== "e2e" || run.exitCode === 0 || run.exitCode === USAGE_EXIT)
    return null;
  return sleepThatCutRun(run.from, run.to);
}
