import { z } from "zod";
import { PER_UNIT_BYTES } from "./budget";

// What a `cpu` share is charged for memory, per holder, from what holders of
// its kind of work have been MEASURED to use.
//
// A held slot used to reserve a whole `PER_UNIT_BYTES` quantum — the heavy
// type-check worker's footprint per unit — until the fleet's measured use
// exceeded the total. Right for that worker, but most units are spent on far
// lighter work (artifact threads, test files, a check holding slots between
// its heavy children): on 2026-11-13 ops used p50 1.0 GB per held slot, and
// in 24 of 81 readings reservations, not use, closed the window ("6 slots
// held, 2.0 GB measured, ops charged 21.6 GB").
//
// So a holder names its work when it acquires (`HolderWork`, required by
// `withHostGrant`), main's owner sampler records how much each holder's
// process tree peaked at (the holder-peak ledger), and a share is reserved
// what holders of its work were measured to peak at — the charge is derived
// from the record, never a guessed number, and moves with it.

/**
 * The kinds of work that hold `cpu` shares. Every acquirer names one, and the
 * share is reserved what that work has been measured to peak at. A closed
 * set: a new kind of holder adds its id here (and its reservation starts at
 * the whole quantum per unit until it has a record).
 */
export const HOLDER_WORK = [
  /** `./equin build`: its whole run, nested check included. */
  "build",
  /** A top-level `./equin check`. */
  "check",
  /** A top-level `./equin test`. */
  "test",
  /** `./equin push`'s critical section (rebase, install, normalize, checks). */
  "push",
  /** A supervised job body or a CLI exec context (`admitBackground`): one unit. */
  "job",
  /** The type-check backstop's dual-mode worker run (`measuredRigidShare`). */
  "type-check-backstop",
  /**
   * A plain `./equin run` script whose own recent runs peaked at a quantum or
   * more (`framework/cli/run`). "script" is not one kind of program, so each
   * holder states its own measured weight (`CpuHolderMarker.weightBytes`).
   */
  "script",
  /**
   * A registered external project's command (`./equin project-exec`): its
   * check or build, whatever language it is written in.
   */
  "project",
] as const;
export type HolderWork = (typeof HOLDER_WORK)[number];

/**
 * A live holder's marker (`locks/cpu-holders/<pid>-<n>.json`), written by
 * `withHostGrant` once its share is held and flocked for the share's life —
 * the lock is the liveness, as for the op markers.
 */
export const CpuHolderMarkerSchema = z.object({
  v: z.literal(1),
  /** The holding process: its process tree is what the holder is measured on. */
  pid: z.number().int().positive(),
  work: z.enum(HOLDER_WORK),
  /** `cpu` slots this share holds. */
  units: z.number().int().positive(),
  lane: z.enum(["interactive", "background"]),
  /** When the share was taken (epoch ms). */
  since: z.number(),
  /**
   * What THIS holder was measured to peak at, when it knows (a heavy script:
   * the peak of that script's own recent runs). The share is then reserved
   * this, whatever units it was granted and whatever other holders of its
   * work used (`shareReserve`) — so a holder that cannot narrow is never
   * booked for less than its weight because its share came back short (an
   * elastic acquire, a lane narrower than the holder).
   */
  weightBytes: z.number().positive().optional(),
});
export type CpuHolderMarker = z.infer<typeof CpuHolderMarkerSchema>;

/** Whether a reservation comes from the record or is the per-unit quantum. */
export type ReserveBasis = "measured" | "unmeasured";

/**
 * One live holder, as the fleet reading carries it. `work` and `reserveBasis`
 * are plain strings here, not the enums: every CLI on the box reads main's
 * reading, and one older than main must still read a work it does not know —
 * the charge needs only the numbers.
 */
export const HolderReadingSchema = z.object({
  /**
   * The holder's identity (its marker's `pid` and `since`), so an acquirer
   * can tell a live marker the reading already charges from one admitted
   * since (`admittedSinceReading`). Optional: a sampler that predates it
   * writes neither.
   */
  pid: z.number().int().positive().optional(),
  since: z.number().optional(),
  work: z.string(),
  units: z.number().int().positive(),
  /** Physical footprint of the holder's process tree at the reading. */
  bytes: z.number().nonnegative(),
  /** What the share is reserved: `holderReserve` of its work's record. */
  reserveBytes: z.number().nonnegative(),
  reserveBasis: z.string(),
});
export type HolderReading = z.infer<typeof HolderReadingSchema>;

/**
 * One finished holder, appended to the holder-peak ledger by main's owner
 * sampler when the holder's marker goes: the largest footprint its process
 * tree was read at (every 30 s), its units and how long it held them.
 */
export const HolderPeakRecordSchema = z.object({
  /** When the holder was last seen (ISO). */
  t: z.string(),
  work: z.enum(HOLDER_WORK),
  units: z.number().int().positive(),
  lane: z.enum(["interactive", "background"]),
  /**
   * The holder tree's peak: the largest, across the sampler's readings of it,
   * of the sum of its live processes' LIFETIME peak footprints (the kernel's
   * `ri_lifetime_max_phys_footprint`) — so a spike between two readings is
   * kept, and an upper bound, since those peaks need not have coincided.
   */
  peakBytes: z.number().nonnegative(),
  /** How many readings saw it. */
  samples: z.number().int().positive(),
  /** First to last reading (ms): 0 for a holder seen once. */
  seenMs: z.number().nonnegative(),
});
export type HolderPeakRecord = z.infer<typeof HolderPeakRecordSchema>;

/** How far back a holder's peak still describes today's work. */
export const HOLDER_PEAK_WINDOW_MS = 14 * 24 * 3600 * 1000;

/**
 * Fewer recorded holders of a work than this cannot stand for it: under ten,
 * no record is trusted at all.
 */
export const MIN_HOLDER_PEAKS = 10;

/**
 * How many of a work's most recent holders its reservation is never below
 * the SECOND largest of (`HOLDER_PEAK_CORROBORATION`): a work that changes
 * shape (a new heavy check, a bigger build) lifts its reservation as soon as
 * two of its latest holders show it, instead of waiting for them to be 5 % of
 * two weeks of records.
 */
export const RECENT_HOLDER_PEAKS = 5;

/**
 * Which of a work's recorded peaks a share is reserved. A high quantile, not
 * the mean: the reservation is what a holder may still GROW to, and the
 * window fills every quantum it leaves (`fleetWindow`'s remainder has no
 * other slack). Not the max: one outlier would pin the work to it for two
 * weeks, while a holder that does outgrow its reservation is charged its
 * measured footprint at the next reading anyway.
 */
export const HOLDER_RESERVE_QUANTILE = 0.95;

/**
 * How many recorded holders a reservation must rest on: never ONE. Every
 * peak the reservation reads (the quantile, the recent floor) is the
 * second-largest at most, so no single holder — an experimental run outside
 * the standard runner, a runaway — sets the charge of every holder of its
 * work. On 2026-11-23 one hand-run full suite `bun test --isolate` peaked at
 * 55 GB (ordinary tests: p95 1.9 GB) and, as the recent max, was every test
 * holder's reservation: the one holder left on the box was charged 55 GB and
 * no op was admitted (6 tests, 2 builds, a check queued). A real heavy run is
 * still charged what it uses — its measured tree, at every reading — and two
 * of them among the latest five lift the reservation itself.
 */
export const HOLDER_PEAK_CORROBORATION = 2;

/** The reservation of one share of `work` holding `units`, and what it rests on. */
export interface HolderReserve {
  bytes: number;
  basis: ReserveBasis;
  /** The recorded peaks it was derived from (0 when unmeasured). */
  samples: number;
}

/**
 * What a share of `work` holding `units` is reserved, from the peaks recorded
 * for that work (`peaks`: the window's, oldest first).
 *
 * - Too few records (`< MIN_HOLDER_PEAKS`): `units × PER_UNIT_BYTES`, the
 *   whole quantum per slot — what every share was charged before. A work
 *   nobody has measured is reserved as if each unit were the heaviest class.
 *   Of the units GRANTED: an elastic share that came back short is reserved
 *   that short share, which is right for a holder that narrows to fit it and
 *   wrong for one that cannot — such a holder takes a rigid share
 *   (`withHostGrant`'s `min`), so its units are always its whole weight.
 * - Otherwise the `HOLDER_RESERVE_QUANTILE` of its peaks — and never below
 *   the second largest of its `RECENT_HOLDER_PEAKS` latest — each capped at
 *   the `HOLDER_PEAK_CORROBORATION`-th largest, so one holder alone never
 *   sets it — whatever the units:
 *   a holder's peak is set by what it runs, not by how many slots it got (a
 *   1-unit build still runs its type-check worker, clamped to that unit), so this
 *   may sit above `units × PER_UNIT_BYTES` as well as below.
 */
export function holderReserve(
  units: number,
  peaks: readonly number[],
): HolderReserve {
  if (peaks.length < MIN_HOLDER_PEAKS)
    return {
      bytes: units * PER_UNIT_BYTES,
      basis: "unmeasured",
      samples: 0,
    };
  return {
    bytes: Math.max(
      quantile(peaks, HOLDER_RESERVE_QUANTILE),
      quantile(peaks.slice(-RECENT_HOLDER_PEAKS), 1),
    ),
    basis: "measured",
    samples: peaks.length,
  };
}

/**
 * The largest peak at least `HOLDER_PEAK_CORROBORATION` holders reached: what
 * a work too young for a reservation of its own (`MIN_HOLDER_PEAKS`) has shown
 * all the same. Null with fewer holders than that.
 */
export function corroboratedPeak(peaks: readonly number[]): number | null {
  return peaks.length < HOLDER_PEAK_CORROBORATION ? null : quantile(peaks, 1);
}

/**
 * Nearest-rank quantile (no interpolation: always a peak that happened),
 * never above the `HOLDER_PEAK_CORROBORATION`-th largest value — so `q = 1`
 * reads the largest value another holder reached too.
 */
function quantile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(
    sorted.length - HOLDER_PEAK_CORROBORATION,
    Math.ceil(q * sorted.length) - 1,
  );
  return sorted[Math.max(0, rank)]!;
}

/**
 * What one live share is reserved: the holder's own measured weight when its
 * marker states one, else what holders of its work were measured to peak at
 * (`holderReserve`).
 */
export function shareReserve(
  marker: Pick<CpuHolderMarker, "units" | "weightBytes">,
  workPeaks: readonly number[],
): HolderReserve {
  if (marker.weightBytes !== undefined)
    return { bytes: marker.weightBytes, basis: "measured", samples: 1 };
  return holderReserve(marker.units, workPeaks);
}

/**
 * Each work's MEASURED reservation (`holderReserve` with enough records), as
 * the fleet reading carries it for holders admitted after it was taken. A
 * work with too few records is absent: its reservation depends on the units
 * a share holds (a whole quantum each), which only its marker says.
 */
export function measuredWorkReserves(
  peaks: ReadonlyMap<HolderWork, readonly number[]>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [work, list] of peaks) {
    const reserve = holderReserve(1, list);
    if (reserve.basis === "measured") out[work] = reserve.bytes;
  }
  return out;
}

/** Each work's recorded peaks inside the window ending at `nowMs`, in record order. */
export function peaksByWork(
  records: readonly HolderPeakRecord[],
  nowMs: number,
): Map<HolderWork, number[]> {
  const out = new Map<HolderWork, number[]>();
  for (const r of records) {
    if (nowMs - Date.parse(r.t) > HOLDER_PEAK_WINDOW_MS) continue;
    const list = out.get(r.work);
    if (list) list.push(r.peakBytes);
    else out.set(r.work, [r.peakBytes]);
  }
  return out;
}
