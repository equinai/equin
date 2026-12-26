// How much of the host one type-check worker is worth, declared where the cost
// is MEASURED rather than where the budget is defined.
//
// `host-admission` sizes the elastic fleet in units of `PER_UNIT_BYTES` (3.6e9
// — the fleet's mean peak resident set). That quantum was calibrated when this
// check spawned SEVEN small-to-medium workers per run; it now spawns one worker
// that builds the whole repo's program, which is a different size of thing. So
// the worker declares its own weight, the grant clamps it, and nothing in
// host-admission has to know that this consumer exists.

import { PER_UNIT_BYTES } from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { HEAVY_PROCESS_RAM_BYTES } from "@plugins/packages/plugins/heap-pacing/core";
import type { TscMode } from "./worker-protocol";

/**
 * One heavy worker's peak PHYSICAL FOOTPRINT: the worker process's own peak
 * plus its batch processes' peak at once — the run the `type-check-worker`
 * pool admits for a global change or a typed rule edit (every file, in
 * batches of K). An upper bound: the two need not coincide (sampled every 30 s
 * by main's owner sampler, the worker sat at 0.5–1.0 GB while a batch ran,
 * below its own 1.5–2.9 GB peak).
 *
 * MEASURED 2026-11-13, the first day the cost lines print the footprint, over
 * every heavy batched run on this host (n = 8, five worktrees: typed rule
 * edits, global `.d.ts` edits, whole-tree rebases): worker 1.5–2.9 GB, batches
 * 4.4–5.3 GB at once, tree peak p50 6.8 GB, mean 7.0 GB, max 8.1 GB. The
 * MEAN, matching what `PER_UNIT_BYTES` models — the fleet ceiling carries no
 * tail headroom (research/2026-09-18-global-type-check-one-program.md).
 *
 * Every run since appends its measurement to the host's worker memory log
 * (`../shared/worker-memory-log.ts`, written by `spawnTypeCheckWorker`), and `type-check:worker-weight-measured`
 * (main's hourly host audit) fails when this value sits more than 20 % from
 * the last 14 days' mean, or the mean is another number of units — so it is
 * held to the record, not re-read by hand.
 *
 * History: 7.2e9 was the mean getrusage maxRSS of the old `test` worker
 * (n ≈ 300, 2026-09-17), re-checked heap-paced at 5.3 GB maxRSS for one cold
 * run (2026-11-08). maxRSS also counts freed allocator pages and library text
 * (1.8 vs 1.15 GB on one worker,
 * research/2026-11-12-global-type-check-worker-memory-split.md); the footprint
 * mean landed 3 % under it, inside the same 2 units.
 *
 * A LIGHT run (`type-check-light`, programs of ≤ 100 sources) is far smaller
 * and weighs its own measured peak: `TYPE_CHECK_LIGHT_PEAK_BYTES`.
 */
export const TYPE_CHECK_WORKER_PEAK_BYTES = 7.0e9;

/**
 * The grant units one worker spends — the peak above expressed in the host's
 * own quantum, rounded UP so a worker is never admitted for less than it takes.
 *
 * DERIVED, never a literal: a retune of `PER_UNIT_BYTES` reflows into this
 * weight automatically, so the two can never come to disagree about how big a
 * unit is. On this host it is `ceil(7.0 / 3.6) = 2`.
 */
export const TYPE_CHECK_WORKER_UNITS = Math.ceil(
  TYPE_CHECK_WORKER_PEAK_BYTES / PER_UNIT_BYTES,
);

/**
 * A LIGHT run's peak physical footprint: a worker admitted through the
 * `type-check-light` pool, whose every program holds at most
 * `TYPE_CHECK_LIGHT_SOURCES` sources (it refuses a larger one and is
 * re-admitted heavy, at the weight above). No batches.
 *
 * MEASURED 2026-12-15 over this host's worker memory log, keyed light runs
 * 2026-12-01..15 (n = 4,302): mean 1.2 GB, p50 0.84 GB, p90 2.8 GB, max
 * 5.1 GB; since 2026-11-13 (n = 9,420) mean 1.1 GB, p99 3.8 GB. The MEAN, as
 * for the heavy weight.
 *
 * It used to spend the heavy weight's 2 units, being "charged inside the
 * holder's own grant": on a build's 2-unit grant that made a 1–4 s light run
 * wait for the unit another heavy-children check held (browser-floor's
 * 12–25 s probe), and the grant's FIFO then held the next one behind it.
 * Main's build type-check read 14–31 s instead of ~2 s on 22 of 51 builds
 * (2026-12-15, report-1796865882-st0x92), its worker running 1.4 s.
 */
export const TYPE_CHECK_LIGHT_PEAK_BYTES = 1.2e9;

/** The grant units a light run spends — derived, like `TYPE_CHECK_WORKER_UNITS`. */
export const TYPE_CHECK_LIGHT_UNITS = Math.ceil(
  TYPE_CHECK_LIGHT_PEAK_BYTES / PER_UNIT_BYTES,
);

/**
 * What the type-check BACKSTOP is taken to weigh on a host that has not
 * measured it yet: a `dual` run (`plugins/backstop`), whose oracle is one
 * fresh whole program over every root (`../shared/full-check-process.ts`). The
 * oracle is never batched — a whole program is what makes it the cold ground
 * truth — so it is the largest thing the type check builds, and no K bounds it.
 *
 * A SEED, not the weight: while a host has ten runs recorded in the last 14
 * days, their slots come from those records (host-admission's `measuredRigidShare`), as their
 * reservation already did. It decides two things only: the runs of a host
 * with fewer records, and whether a host is large enough for the nightly job to be
 * scheduled. Stale, it schedules the job on a host the oracle has outgrown,
 * whose runs then fail saying what machine they need: at ~0.14 GB a day from
 * 22 GB, a 48 GB host (25.2 GB) from about mid-January 2027, a 64 GB one
 * (32.4 GB) from about March.
 *
 * From the record of 2026-12-26: the reservation (`holderReserve`) of the last
 * 14 days' runs on the 64 GB host, 19.9–22.5 GB.
 *
 * Why it is not a constant weight any more: the oracle grows with the repo.
 * Over 37 nightly runs (2026-11-20 → 12-26) its peak was 0.19–0.21 GB per MB
 * of `.ts`/`.tsx` source throughout, while the source went 80.6 → 106.5 MB and
 * the peak 15.7 → 20.9–22.1 GB. Split by phase on 2026-11-20 (18,280 sources):
 * `createProgram` 3.4 GB, the semantic check of every file 15.0 GB (the
 * checker's types for the whole repo at once), the `.d.ts` emit +1 GB.
 */
export const TYPE_CHECK_BACKSTOP_SEED_BYTES = 22.1e9;

/**
 * The units a worker spends of a grant holding `granted`, by the pool that
 * admits it: a light run (`type-check-light`) its small programs; a heavy one
 * by `mode` — a `dual` run is its holder's whole work and was admitted at its
 * own measured weight (`plugins/backstop`), so it spends the whole grant;
 * every other mode only batched programs. The one place a spawner reads its
 * weight from, so a run cannot be admitted at another's.
 */
export function typeCheckWorkerUnits(
  mode: TscMode,
  pool: "light" | "heavy",
  granted: number,
): number {
  if (pool === "light") return TYPE_CHECK_LIGHT_UNITS;
  return mode === "dual" ? granted : TYPE_CHECK_WORKER_UNITS;
}

/**
 * K: the most source files one program holds. A set larger than this — a cold
 * run, a global change, a wide rebase — is checked in dependency-ordered
 * batches of at most K (an import cycle larger is one batch of its own), each
 * in its own process, one at a time, so a process's memory is bounded by K,
 * not by the repo. Every program re-pays the environment (lib, `@types`, the
 * npm types the repo resolves: ~10–15 CPU-s), so a few batches, not many.
 * Measured cold, lint included (one sample each, loaded host): one program
 * 620 CPU-s / 22.1 GB; K 6000 370 / 17.4; 4000 495 / 14.8; 3000 404 / 12.8;
 * 2000 (7 batches) 442 / 10.3 — the whole program's memory pressure costs
 * more than the batches re-pay
 * (research/2026-10-23-global-type-check-bounded-batches.md).
 *
 * Re-measured heap-paced (2026-11-08, cold, lint included): K 2000 (8 batches)
 * 473 CPU-s / 5.3 GB; K 3000 (6) 460 / 6.1. Pacing moved both peaks down but
 * not the trade: a larger K saves ~3 % CPU (inside run-to-run noise) for
 * +15 % peak, and memory is what the host runs out of, so K stays
 * (research/2026-11-08-global-type-check-bun-heap-pacing.md).
 *
 * Every number above is getrusage maxRSS. Read as physical footprint
 * (2026-11-13, n = 8 heavy runs at K 2000, 9 batches each): a batch peaks at
 * 4.4–5.3 GB, against 5.3 GB maxRSS for the same shape. The trade is a ratio
 * between two K's measured the same way, so the unit does not move it; K was
 * not re-benchmarked at other sizes in footprint.
 */
export const TYPE_CHECK_BATCH_FILES = 2000;

/**
 * How a heavy worker spends memory: the most sources one program holds (K)
 * and the RAM its heap (and its batches', which inherit it) is paced against
 * (`packages/heap-pacing`). One of two, picked from the units the worker was
 * actually granted (`typeCheckProfileFor`), never from a flag.
 */
export interface TypeCheckMemoryProfile {
  readonly kind: "full" | "one-unit";
  readonly batchFiles: number;
  readonly heapRamBytes: number;
}

/**
 * The worker as weighed above: K `TYPE_CHECK_BATCH_FILES`, paced at
 * `HEAVY_PROCESS_RAM_BYTES`. Its tree peaks at ~7 GB — what
 * `TYPE_CHECK_WORKER_UNITS` reserves.
 */
export const TYPE_CHECK_FULL_PROFILE: TypeCheckMemoryProfile = {
  kind: "full",
  batchFiles: TYPE_CHECK_BATCH_FILES,
  heapRamBytes: HEAVY_PROCESS_RAM_BYTES,
};

/**
 * The worker on ONE unit of `PER_UNIT_BYTES`: what an 8 GB host has (its
 * fleet budget B is 1), and what any host's grant shrinks to when its measured
 * window does. Running the full profile there is the overrun admission exists
 * to prevent: the clamp in `Grant.run` admitted the 7 GB worker on a 3.6 GB
 * share, and on an 8 GB Ubuntu host (app running, ~5.6 GB available) the cold
 * type-check alone was OOM-killed with a batch at 5.2 GB (2026-11-18).
 *
 * MEASURED on that host, the same cold whole-tree check alone (17,999
 * sources), against the full profile on a 16 GB clone:
 *
 *   profile            batches  batch peak  worker peak  tree peak  CPU
 *   full (K 2000, 4 GB)      9      5.7 GB       4.7 GB     ~6.6 GB   971 s
 *   one-unit (K 500, 1.5 GB) 36     3.3 GB       3.8 GB     ~3.9 GB  1373 s
 *
 * (peaks are the physical footprints the worker prints; the tree peak is the
 * sampled PSS of worker + batch at once — the two peaks never coincide: the
 * worker's own is its end phase, after the batches). So +41 % CPU, paid only
 * where the memory is not there. K alone is a poor lever (K 1000 kept 90 % of
 * the peak, research/2026-11-18-global-cold-check-pass-memory.md) and so is
 * pacing alone; together they bring a batch inside one unit
 * (research/2026-11-19-global-8gb-deploy-check-pass-memory.md).
 */
export const TYPE_CHECK_ONE_UNIT_PROFILE: TypeCheckMemoryProfile = {
  kind: "one-unit",
  batchFiles: 500,
  heapRamBytes: 1.5e9,
};

/**
 * The profile a worker granted `units` runs: the full one only when its grant
 * holds the units the full profile weighs. `Grant.run` clamps a request to
 * the grant, so a worker admitted on fewer units than `TYPE_CHECK_WORKER_UNITS`
 * has a share smaller than its weight — it then shrinks to fit the share,
 * rather than spending memory nobody admitted.
 */
export function typeCheckProfileFor(units: number): TypeCheckMemoryProfile {
  if (!Number.isInteger(units) || units < 1) {
    throw new Error(
      `typeCheckProfileFor: units must be a positive integer, got ${units}`,
    );
  }
  return units >= TYPE_CHECK_WORKER_UNITS
    ? TYPE_CHECK_FULL_PROFILE
    : TYPE_CHECK_ONE_UNIT_PROFILE;
}

/**
 * L: the most source files (checked, or held to be linted) one program of a
 * SMALL run holds. A run is first admitted as small (host-admission's
 * `type-check-light` pool) unless it plainly is not (more lint files than L,
 * or a mode beside the keyed check); its worker builds every program of at
 * most L sources in its own process and refuses a larger one, answering
 * over-budget, and the run is re-admitted through the `type-check-worker` pool.
 *
 * Measured over 150 check transcripts (2026-11-02..05), by the largest program
 * of each run: ≤ 100 sources covered 94 runs, peak RSS ≤ 3.9 GB (p90 1.9),
 * ≤ 34 CPU-s; the next step (≤ 400) adds 10 runs but reaches 79 CPU-s and
 * 4.9 GB. Those 94 runs had waited 9,476 s of the heavy pool's 13,073 s.
 *
 * Those peaks are maxRSS. Re-read as physical footprint (2026-11-13, n = 14
 * light runs, 8 of them with work): 0.2–3.4 GB, p50 of those 2.2 GB — the bound sits
 * on the same side of every number above (CPU and slot wait are unchanged by
 * the unit), so L stays. Two heavy un-batched runs of 357 and 513 sources
 * measured 3.2 and 2.5 GB: too few to move L on.
 */
export const TYPE_CHECK_LIGHT_SOURCES = 100;
