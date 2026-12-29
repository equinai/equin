import {
  awakeBetween,
  type ClockStamp,
} from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";

/**
 * How much sleep inside a run can fail it by itself: the shortest timeout the
 * scripts commonly pass Playwright (5 s). Its timers count time asleep and
 * offer no clock to replace, so a sleep this long can spend a whole one.
 */
export const RUN_CUTTING_SLEEP_MS = 5_000;

/**
 * The ms the machine slept inside a run, when that is enough to have failed
 * it — so a FAILURE of that run says nothing about the app. `null` when it is
 * not, or when the sleep cannot be told (off macOS): the failure then stands.
 */
export function sleepThatCutRun(
  from: ClockStamp,
  to: ClockStamp,
): number | null {
  const { sleptMs } = awakeBetween(from, to);
  return sleptMs !== null && sleptMs >= RUN_CUTTING_SLEEP_MS ? sleptMs : null;
}
