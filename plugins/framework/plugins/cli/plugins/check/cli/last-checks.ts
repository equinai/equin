import type { ParentOp } from "@plugins/packages/plugins/wait-record/core";
import { checkStepName } from "@plugins/debug/plugins/profiling/plugins/op-log/core";

/** A pass is held up by its last checks once this few are left. */
export const LAST_CHECKS = 3;

/** How long one of them must hold the pass up to be named. */
const HELD_UP_MS = 10_000;

/**
 * Tells the build or push a nested pass runs in how far the pass has got, and
 * which checks hold it up: each of the last `LAST_CHECKS`, once it alone or
 * beside the others has kept the pass waiting `HELD_UP_MS`. Its step starts
 * when the pass was down to them, not when the check did.
 *
 * Not every check that lasts that long: they run side by side and wait on the
 * same shared work, so on a busy host 31 of 243 did (one build, 2026-12-23), 22
 * KB of log for a pass its last ones did not hold up at all.
 */
export function reportPassTo(parent: ParentOp): {
  onProgress: (count: { done: number; total: number }) => void;
  onCheckStart: (id: string) => () => void;
} {
  const stepOf = parent.slowSteps(HELD_UP_MS);
  const running = new Set<ReturnType<typeof stepOf>>();
  let left = Number.POSITIVE_INFINITY;
  return {
    onProgress: (count) => {
      parent.count(count);
      left = count.total - count.done;
      if (left <= LAST_CHECKS) for (const step of running) step.begin();
    },
    onCheckStart: (id) => {
      const step = stepOf(checkStepName(id));
      running.add(step);
      if (left <= LAST_CHECKS) step.begin();
      return () => {
        running.delete(step);
        step.end();
      };
    },
  };
}
