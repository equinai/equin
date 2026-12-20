import {
  sleptBetween,
  type SleepStamp,
} from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";

/**
 * The least sleep, in total since a forwarder's hook was last known held,
 * that can have cost it. GitHub drops a forwarder's hook once its relay closes
 * the socket, which a short nap does not do: in main's pmset log (Dec 13–20),
 * every one of 43 hook losses came after a sleep of 336 s or more (most ~900 s,
 * the lid-shut maintenance cadence), while the hook held through every
 * shorter sleep: 466 naps under 10 s and 13 of 88–296 s. 60 s leaves a 5×
 * margin under the shortest loss.
 *
 * Counted in TOTAL since the hook was last known held, not per sleep: one
 * reading can fold several naps into one, and a run of short naps still adds
 * up to a check.
 */
export const HOOK_LOSS_MIN_SLEEP_MS = 60_000;

/**
 * Whether the machine slept long enough since `heldAt` (the sleep clock when
 * the forwarder's hook was last known held: its start, an accepted ping, a
 * check that found it active, a delivery it signed) to have cost the hook. A
 * sleep that cannot be told (unstamped, a reboot in between) is answered
 * `true`: the check is then made, never skipped on a guess.
 *
 * Without this, every sleep-clock change asked GitHub, and a Mac caught in a
 * 2 s sleep / 5 s dark-wake loop on battery listed each repo's hooks every
 * ~10 s for hours (report-1797731100-ddiyia, Dec 20: 93–105 checks per
 * 5 min, against ≤3).
 */
export function sleptEnoughToLoseHook(
  heldAt: SleepStamp | null,
  now: SleepStamp | null,
): boolean {
  const slept = sleptBetween(heldAt, now);
  return slept === null || slept >= HOOK_LOSS_MIN_SLEEP_MS;
}
