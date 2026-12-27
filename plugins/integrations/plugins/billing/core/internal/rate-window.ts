/**
 * One sliding window of charged units — the shared primitive a rate limit is
 * counted on (a rate meter's `limit` units per `windowSeconds`). Each charge
 * carries a tag the owner reads back (Gmail's pacer: the priority and the
 * caller), so an owner admitting work by its own rules (tiers, shares) asks
 * the window instead of keeping its own.
 *
 * `now` is the owner's clock, in ms: `continuousNow` (sleep-clock/history),
 * which never steps back and runs while the machine sleeps, as the provider's
 * window does. A wall clock stepped back would leave charges in the "future"
 * and hold the window for the size of the jump; `performance.now` pauses in a
 * sleep and keeps charges the provider has forgotten. Pure bookkeeping: no timers, no I/O.
 */
export interface RateWindow<T> {
  readonly windowMs: number;
  /** Charge `units` at `now`, tagged `tag`; answers the window's total after it. */
  add(now: number, units: number, tag: T): number;
  /** The units charged in the window at `now`, of the charges `counted` keeps (all by default). */
  total(now: number, counted?: (tag: T) => boolean): number;
  /**
   * When `units` more fit under `cap`, counting only the charges `counted`
   * keeps: `now` if they already do, else the instant enough of the oldest
   * leave the window. Throws when they could never fit (`units` alone is over
   * `cap`): that is the caller's bug, never a wait.
   */
  roomAt(
    now: number,
    units: number,
    cap: number,
    counted?: (tag: T) => boolean,
  ): number;
  /** The charges in the window at `now`, oldest first. */
  charges(now: number): readonly {
    readonly at: number;
    readonly units: number;
    readonly tag: T;
  }[];
}

export function createRateWindow<T = undefined>(opts: {
  windowSeconds: number;
}): RateWindow<T> {
  if (!(opts.windowSeconds > 0))
    throw new Error(
      `rate window: windowSeconds must be > 0, got ${opts.windowSeconds}`,
    );
  const windowMs = opts.windowSeconds * 1000;
  const charges: { at: number; units: number; tag: T }[] = [];
  let windowUnits = 0;
  const every = () => true;

  function prune(now: number) {
    while (charges.length > 0 && charges[0]!.at + windowMs <= now) {
      windowUnits -= charges.shift()!.units;
    }
  }

  function sum(counted: (tag: T) => boolean): number {
    if (counted === every) return windowUnits;
    let n = 0;
    for (const c of charges) if (counted(c.tag)) n += c.units;
    return n;
  }

  return {
    windowMs,
    add(now, units, tag) {
      prune(now);
      charges.push({ at: now, units, tag });
      windowUnits += units;
      return windowUnits;
    },
    total(now, counted = every) {
      prune(now);
      return sum(counted);
    },
    roomAt(now, units, cap, counted = every) {
      prune(now);
      let left = sum(counted);
      if (left + units <= cap) return now;
      for (const c of charges) {
        if (!counted(c.tag)) continue;
        left -= c.units;
        if (left + units <= cap) return c.at + windowMs;
      }
      throw new Error(`rate window: ${units} units can never fit under ${cap}`);
    },
    charges(now) {
      prune(now);
      return charges;
    },
  };
}
