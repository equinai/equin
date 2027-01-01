import { cpus, totalmem } from "node:os";

// Runtime-agnostic host-admission arithmetic — pure `node:os` reads, NO `bun:ffi`
// — so the server pools, the budget check, and (later) the CLI all share ONE
// definition of the host ceilings and the fleet budget.

/**
 * Which half of the host a holder belongs to. Interactive work has a human
 * blocked on it; background work does not. Admission partitions a laned pool's
 * capacity along this axis (the reserved floor). Only the CPU pool is laned
 * today; the wiring lands in a later step.
 */
export type Lane = "interactive" | "background";

/**
 * Who goes first when several holders want the same pool's slot — orthogonal
 * to the lane (which decides WHICH slots). A `low` acquire takes a slot only
 * while no `normal` acquire of that pool is waiting, and hands back one it won
 * the moment a `normal` waiter appears; it never pre-empts a running holder.
 * The sidequest track's ops are `low`, so they run after the main track's and
 * never take the slot a main-track op is queued for. See `packages/host-semaphore`.
 */
export type Priority = "normal" | "low";

/**
 * How long a `low` acquire of any host pool yields to `normal` ones before it
 * is promoted and competes with them (host-semaphore's `Priority`), in awake
 * ms: 15 min. Priority orders the queue, it never starves it — before this
 * bound a sidequest test and build queued at 17:31 UTC on 2026-12-01 were
 * still waiting an hour later behind eleven `normal` waiters
 * (task-1796149454-inf5k0).
 *
 * Measured, not picked: above the p99 of every host-grant wait in the op log
 * (2026-11-30 → 12-01: 2164 acquired waits, p50 3.7 s, p90 3.7 min, p99
 * 13.8 min, max 52 min), so a `low` acquire still yields through all but the
 * longest waits a `normal` one sees.
 */
export const LOW_PRIORITY_MAX_WAIT_MS = 15 * 60_000;

/**
 * One type-check-class worker's resident set — the RAM quantum, and since
 * 2026-09-09 the ONLY term that sizes the elastic fleet.
 *
 * **This constant alone determines `B`**, hence how many heavy workers (tsc,
 * vite, a nested check's children) may run at once across every backend on the
 * box. Nothing subtracts from the ceiling any more — host pools declare a
 * cardinality cap and make no claim on a budget — so a change here moves the
 * fleet ceiling directly and visibly, with nothing else to hide behind.
 *
 * **`3.6e9` is not a fresh measurement.** It is chosen so the memory-only
 * formula lands on the `B` the old reserved-subtraction formula produced
 * (`floor(34.36e9 / 3.6e9) = 9`), which is what keeps the removal of the CPU
 * reservation structural rather than a re-tuning in disguise. `B = 9` holds for
 * any quantum in `(3.436e9, 3.818e9]`, and `3.6e9` sits near the centre of that
 * interval — 0.54 above the `B = 9` boundary, 0.46 below `B = 10` — so a small
 * change in host memory or in the ceiling fraction cannot flip it. (`3.8e9` also
 * gives 9 but sits 0.04 from flipping to 8; do not use it.)
 *
 * It is nonetheless better justified than the `2.7e9` it replaces. **First
 * measured 2026-07-12** (Stage-1 instrumentation; before that the constant was
 * inherited, never observed). The headline finding is that this class has NO
 * single value — a worker's peak swings up to **3×** on whether tsc's
 * `.tsbuildinfo` is warm:
 *
 * | worker      | warm   | cold   |
 * |-------------|--------|--------|
 * | web-core    | 2.1 GB | 5.3 GB |
 * | test        | 1.9 GB | 5.1 GB |
 * | server-core | 1.3 GB | 3.9 GB |
 * | central-core| 1.3 GB | 3.8 GB |
 * | **8-worker fleet total** | **9.4 GB** | **22.6 GB** |
 *
 * **Size on COLD.** A fresh agent worktree has no `.cache/tsbuildinfo`, so its
 * first build is cold — and a fleet burst (many agents building at once) is
 * therefore dominated by cold builds. That is exactly the regime that thrashed
 * the host on 2026-07-11. Sizing on warm numbers would be sizing for the case
 * that never hurts.
 *
 * Against cold, across the 7 real tsc targets (web-core 5.3, test 5.1,
 * server-core 3.9, central-core 3.8, tooling 1.8, cli 1.2, tools 1.0 GB): the
 * **mean** is 3.16 GB and `2.7e9` sat *below* it, while `3.6e9` sits above it
 * with ~14 % headroom. But the **tail** (5.3 GB) is still ~1.5× the quantum — so
 * `B × PER_UNIT_BYTES` models the MEAN and carries no tail headroom, and ONE
 * cold build's 8-worker fan-out (~22.6 GB) is already 66 % of
 * `hostRamCeiling()`. Whether to (a) raise the quantum to the tail (`5.3e9` ⇒
 * `B = 6`, a large throughput cost), (b) keep a mean quantum and reserve
 * headroom, or (c) replace the uniform quantum with per-class weights, is the
 * open Stage-2 question in
 * `research/2026-07-12-global-host-admission-memory-dimension.md` — do NOT
 * re-tune this ad hoc. Option (c) now has a spelling: a consumer whose measured
 * peak exceeds this quantum declares a multi-unit weight through `grant.run(fn,
 * { units })`, so the quantum stays the mean and the tail is paid where it is
 * measured.
 *
 * One caveat for whoever picks that up: Stage 2 §2.1 proposed a
 * `reservedRamCost()` **mirroring** `reservedCpuCost()`, and the latter no longer
 * exists — pools reserve nothing, so there is no reserved term to carve a RAM
 * twin out of. The question survives intact; its proposed mechanism does not, and
 * needs re-deriving against this memory-only formula. See
 * `research/2026-09-09-global-host-pools-stop-reserving-cpu.md`.
 *
 * Note `vite` (3.0e9–3.5e9) also fits inside this quantum, but a build runs
 * exactly ONE vite and MANY workers — so the count asymmetry means the worker
 * distribution, not vite, governs the fleet's memory.
 *
 * Units are DECIMAL bytes — the memory log lines that calibrate it are decimal
 * too. (A GiB/GB mismatch here silently understates the true peak by ~7 %.)
 *
 * **Re-derived on the physical footprint, 2026-11-13.** Every measurement
 * above is getrusage maxRSS, which also counts freed allocator pages; the
 * seven-target table describes workers that no longer exist (one repo-program
 * worker since 2026-09-18). The class this quantum is defined on is now that
 * worker, and its heavy run — worker plus its batches at once, footprint —
 * measured mean 7.0 GB over n = 8 runs (p50 6.8, max 8.1;
 * type-check `core/worker-weight.ts`), spent as 2 units: **3.5 GB per unit**,
 * 3 % under this value and inside the `B = 9` interval. So it stayed.
 *
 * **That 7.0 GB was an upper bound (2027-01-01).** It summed the worker's own
 * peak and its largest batch's, which on the one run sampled throughout came
 * four minutes apart: that run held ~6.0 GB at once, 3.0 GB per unit, under
 * the `B = 9` interval. One run re-tunes nothing, and re-tuning moves `B`; the
 * value stays because it holds `B` at 9, not because that worker measures it.
 * Nothing compares the two any more: the worker's units are its recorded
 * weight in these quanta, rounded up, so a low weight per unit is normal. The
 * runs are in the worker memory log, `batches.treeBytes`.
 *
 * What the quantum does NOT measure: the fleet's actual use per held slot.
 * Admission's own fleet reading, copied on every change for 45 min the same
 * afternoon (81 readings with a slot held): ops used p50 1.0 GB per held slot
 * (p90 1.5, max 2.1) — a held slot reserves 3.6, so reservations, not use,
 * closed the window in 24 of them (a queued build read "6 slots held, 2.0 GB
 * measured, charged 21.6 GB"). That was how a share was charged (every held
 * slot reserved a whole quantum until measured use exceeded the total), not a
 * wrong quantum: a smaller one would re-size `B` and every weight with it. A
 * share is now reserved what holders of its kind of work were measured to
 * peak at (`holders.ts`, `holderReserve`); this quantum stays the slot
 * arithmetic, and the reservation of work nobody has measured yet.
 */
export const PER_UNIT_BYTES = 3.6e9;

/**
 * The host facts every size here is a pure function of. `thisHost()` reads the
 * running machine; a check evaluates the same functions on a fixed reference
 * host instead, so its verdict is a property of the source — not of whichever
 * box (an 18-core Mac, a 4-core VPS) happens to run it.
 */
export interface HostFacts {
  cpus: number;
  ramBytes: number;
}

/** The running machine's facts. */
export function thisHost(): HostFacts {
  return { cpus: cpus().length, ramBytes: totalmem() };
}

/** Host CPU ceiling: one admission unit per logical core. */
export function hostCpuCeiling(host: HostFacts = thisHost()): number {
  return host.cpus;
}

/** Host RAM ceiling for admission: half of physical memory. */
export function hostRamCeiling(host: HostFacts = thisHost()): number {
  return host.ramBytes * 0.5;
}

/**
 * Cores one headless Chromium takes at its heavy end — what sizes the `e2e`
 * pool (`hostPoolsFor`): p90 5.7 cores of a browser among the host's top
 * processes over 2026-11-06 → 12-06 (main's owner sampler), max 13.4.
 */
export const E2E_BROWSER_CORES = 6;

/**
 * The `e2e` slots only an agent-browser call may take, beside the script
 * slots (`hostPoolsFor`'s `e2e` entry).
 */
export const E2E_CALL_SLOTS = 1;

/** One host pool's declared admission footprint. */
export interface HostPoolEntry {
  /** Number of host-wide slots (flock files) — a pure function of host facts. */
  size: number;
  /**
   * A laned pool's `background` window (`1 … size`): the high
   * `size - backgroundLimit` slots are the `interactive` lane's alone. Absent:
   * the pool is not laned.
   */
  backgroundLimit?: number;
  /**
   * Why a test queues in the machine's pool rather than one on its own data
   * root: the pool bounds load on a service tests share with the machine.
   * Absent: a test's pool is its own.
   */
  testsShare?: string;
}

/**
 * The non-CPU host pools, declared ONCE here so the pools themselves and the
 * `host-budget` check read the *same* numbers, and so `data-dirs/index.ts` can
 * derive one `locks/<id>` declaration per entry.
 *
 * **A size is a cardinality cap, not a claim on a budget.** It answers only "how
 * many holders of this kind may exist at once" — a mutual-exclusion /
 * anti-stampede bound (one Chromium, two forks). It withholds nothing from the
 * fleet: `B` is computed from host facts alone and cannot move when a pool is
 * added, removed or resized. That is what makes double-counting inexpressible —
 * a caller may hold a pool slot AND spend a CPU grant unit, and neither has been
 * paid for twice. See
 * `research/2026-09-09-global-host-pools-stop-reserving-cpu.md`.
 *
 * Sizes are pure functions of stable host facts (never env-overridable — the size
 * names the flock slot-file set, so it must be identical in every backend),
 * matching the formulas the pools themselves size to.
 */
export function hostPoolsFor(host: HostFacts) {
  const e2eScriptSlots = Math.max(
    2,
    Math.floor(hostCpuCeiling(host) / E2E_BROWSER_CORES),
  );
  return {
    "heavy-read": { size: Math.max(1, Math.floor(hostCpuCeiling(host) / 4)) },
    "worktree-mutate": {
      size: Math.max(2, Math.floor(hostCpuCeiling(host) / 6)),
    },
    "db-fork": {
      size: 2,
      testsShare:
        "a test forks databases on the machine's own clusters, whose restore load this bounds",
    },
    // A headless-Chromium page render. `size` is a CONSTANT (like `db-fork`, unlike
    // the `cpus()`-derived pools): a browser launch costs roughly the same on every
    // box, and the size names the flock slot files, so it must be identical in
    // every backend.
    "browser-fetch": { size: 2 },
    "layout-geometry": { size: 1 },
    push: { size: 1 },
    // One repo-program type-check worker (7–14 GB resident when sized on
    // maxRSS; 6.4–8.1 GB physical footprint with its batches, an upper bound,
    // 2026-11-13, type-check `core/worker-weight.ts`). The CPU grant
    // cannot bound these: its weight (two units or more) clamps to each holder's own share, so
    // up to `B` holders ran one each — 2–4 at once on 2026-10-14, the box in
    // memory duress, every warm worker burning 718–2211 CPU-s instead of 29–162.
    // Two is what fits beside everything else on the 64 GB box that measured it;
    // a CONSTANT (like `db-fork`), because the size names the slot files. The
    // owner lanes it (background may use 1, the interactive lane — the push
    // holder, main — keeps the other). See
    // research/2026-10-15-global-push-typecheck-lane-priority-and-cap.md.
    "type-check-worker": { size: 2 },
    // One SMALL type-check worker: a run whose every program holds at most
    // `TYPE_CHECK_LIGHT_SOURCES` source files (type-check/core), refused by the
    // worker itself past that bound and re-admitted through the slot above.
    // Measured over 150 runs (2026-11-02..05): 63 % of runs fit, peak RSS ≤ 3.9
    // GB, ≤ 34 CPU-s — and they took 72 % of the heavy pool's slot wait,
    // queued behind whole-tree runs holding its one background slot 8–12 min
    // (a 4 s run waited 977 s). Three of them beside the two heavy ones; laned
    // by its owner like the heavy pool (background may hold 2). By physical
    // footprint (2026-11-13, n = 14) a light run peaks at 0.2–3.4 GB, so three
    // are ≤ ~10 GB (≤ ~12 GB by the maxRSS they were sized on).
    // A CONSTANT: the size names the slot files.
    "type-check-light": { size: 3 },
    // One e2e script run (`./equin run plugins/…/e2e/x.ts`) or agent-browser
    // call: one Chromium driving a deployed app. It used to take a 1-unit
    // `cpu` grant, which put a 20 s screenshot in the same 6-slot background
    // window as builds holding theirs for 30–60 min (2026-10-09..16: 23 % of
    // 1,492 e2e runs waited ≥ 100 s, worst 2,502 s), hence a pool of its own.
    //
    // Script slots sized from the CPU a browser takes, not a constant: one
    // slot per `E2E_BROWSER_CORES` cores, at least 2. Measured on main's owner sampler
    // (2026-11-06 → 12-06, 4,330 readings of a headless Chromium among the
    // host's top processes): p50 0.2 cores, p90 5.7, max 13.4 (a film render
    // rasterizing every frame) — so 6 cores a browser at its heavy end, 3 on
    // this 18-core box. The memory side needs no cap here: an e2e run is an
    // op, so its process tree is charged against the `cpu` window like any.
    //
    // Why 3, not the old constant 2: e2e holds now run p50 37 s but p99
    // 727 s — film renders and screen sweeps held a slot up to 2 h
    // (2026-11-22 → 12-06: 29 holds over 10 min, 10.2 of 48.9 slot-hours) —
    // so one long holder left a single slot for every other browser. Replaying
    // those 14 days of op-log requests: 2 slots → 55 waits over 60 s, 172 min
    // waited in total (p99 115 s; observed p99 157 s); 3 slots → 2 waits over
    // 60 s, 8 min in total. During the heaviest hours measured (load 25–74,
    // 2026-11-30 → 12-04) 5–8 of 18 cores stood idle on average, so a third
    // browser fits. The size names the slot files, so it is a pure function
    // of the core count, identical in every backend.
    //
    // Plus `E2E_CALL_SLOTS` slots only an agent-browser call may take (the
    // `interactive` lane; every script run is `background`, whatever its
    // checkout). A call is one bounded page action an agent is blocked on
    // (≈0.2–30 s); a script run holds its slot p50 11 s but up to 51 min.
    // Sharing one FIFO, a call queued behind them: on 2026-12-08 15:08 one
    // checkout's two 533-state crawls held 2 of 3 slots for 41 and 51 min,
    // three runs of 64–106 s queued for the third, and two agent calls went
    // unanswered 110 s and 226 s until main's restarts cut them. The reserved
    // slot is BESIDE the script slots, not carved out of them: replaying the
    // op log's e2e runs of 2026-12-06 16:10 → 12-08 19:30 (524 runs), 3
    // script slots waited 37 min in total, 2 of 3 would wait 461 min (153
    // waits over 30 s, p99 2,252 s), and a per-checkout cap of 2 184 min. A
    // call never waits behind a script, only behind other calls.
    e2e: {
      size: e2eScriptSlots + E2E_CALL_SLOTS,
      backgroundLimit: e2eScriptSlots,
    },
    // One agent checkout being prepared (`worktree.prepare`'s supervised
    // child), held from BEFORE the child boots until it exits — its
    // `admission` pool. A child boots the whole plugin graph and opens database
    // connections through the one host-wide pgbouncer, so unbounded children
    // are unbounded connections: on 2026-10-28 ten launches at once booted
    // twenty children (prepare + fork), ran pgbouncer out of `max_client_conn`
    // (318 refusals) and lost three tasks' launches. Waiting for the slot
    // before boot means a queued launch holds no connection. Four keeps a
    // handful of launches in parallel (a checkout is ~2.5 min, mostly its
    // install; the git step inside is already bounded by `worktree-mutate`). A
    // CONSTANT: a child's cost is the same on every box, and the size names
    // the slot files.
    "worktree-prepare": { size: 4 },
    // One copy of the dependency-store pool's seed (`cp -cR`: an APFS clone
    // per FILE, ~140k entries, `infra/worktree`'s dep-store-pool.ts). The
    // load is filesystem METADATA, which no CPU or memory window sees: on
    // 2026-12-20 12:57–13:29 two to four ran at once, and main's reads went
    // 0.7–1.4 s (task-1797773143-ytvy0p: lstat ×3,000 max 155 ms with none
    // running, 1,077 ms with two). One at a time: a copy is 30–75 s held in
    // the foreground, and copies are rare once the pool has stock. A
    // CONSTANT: the size names the slot files.
    "dep-store-copy": { size: 1 },
  } as const satisfies Record<string, HostPoolEntry>;
}

/** A declared host pool's id — a key of the pool table. */
export type HostPoolId = keyof ReturnType<typeof hostPoolsFor>;

/** The pool table on THIS host — what every pool and its readers size to. */
export const HOST_POOLS = hostPoolsFor(thisHost());

/**
 * The fleet's ceiling BEFORE the `≥ 1` floor: the smaller of the host's cores and
 * how many worker-sized resident sets fit in `hostRamCeiling()`. Memory is what
 * actually binds on this box, so the RAM term is normally the winner.
 *
 * Nothing from the pool table enters here. A value `< 1` therefore means only
 * that the host has less than one quantum of usable RAM — "this box is smaller
 * than one worker", not "the pools overcommitted the ceiling" — which the `max(1,
 * …)` floor in `cpuBudget()` handles.
 */
export function rawFleetCeiling(host: HostFacts = thisHost()): number {
  return Math.min(
    hostCpuCeiling(host),
    Math.floor(hostRamCeiling(host) / PER_UNIT_BYTES),
  );
}

/** The CPU pool's derived size and its interactive/background lane split. */
export interface CpuBudget {
  /** CPU pool size — the fleet ceiling, floored to `≥ 1` so a holder always gets a slot. */
  B: number;
  /** Reserved interactive floor — high slots background work can never take. */
  reservedInteractive: number;
  /** Background lane window: `B − reservedInteractive`. */
  backgroundLimit: number;
}

/** The static pool's split, plus what it decides for every measured window of it. */
export interface CpuPoolBudget extends CpuBudget {
  /**
   * Whether the background lane shares the reserved interactive slot of a
   * one-slot measured window (`laneCapacity`), admitted at `low` priority
   * there (`grantPriority`). True exactly when the static background window is
   * a single slot (`B ≤ 2`: an 8 or 16 GB Mac):
   *
   * - background can never hold more than that one slot on such a host, so
   *   sharing admits at most one background op beside interactive work;
   * - and a one-slot window is the host's steady state, not a passing squeeze.
   *   A 16 GB Mac (`B = 2`) running macOS, a browser, an editor and equin
   *   measures under two quanta left for the fleet — the window sits at 1 for
   *   hours, and a background lane kept off it never ran: every agent build,
   *   check and test, and every dependency install inside a job, waited for
   *   ever (2026-11-16 onboarding audit).
   *
   * The cost, accepted: there, an interactive op can queue behind ONE running
   * background op. It never queues behind a waiting one (`low` yields to it).
   * From `B = 3` (24 GB) up the window widens with ordinary use, and a one-slot
   * window stays the interactive lane's alone.
   */
  backgroundSharesLastSlot: boolean;
}

/**
 * The CPU pool size `B` is the whole elastic fleet: `B = max(1,
 * min(hostCpuCeiling, floor(hostRamCeiling / PER_UNIT_BYTES)))`. The reserved
 * interactive floor is `max(1, floor(B / 3))`; the background lane gets the rest.
 *
 * **Small hosts (`B === 1`) collapse the lane split.** On a host with less than
 * two workers' worth of usable RAM — a 4-core/8 GB VPS, i.e. any target the
 * release artifact ships to — `rawFleetCeiling()` is 1 (or 0), `B` floors to 1,
 * and the reserved interactive floor claims that one slot, leaving the background
 * lane a window of 0. That is not a budget, it is a deadlocked pool, and
 * `defineHostPool` (rightly) refuses to build it — which made the whole app
 * unbootable on such a host rather than merely slow. With a single slot there is
 * nothing to partition: the honest degenerate is one shared slot, so the
 * background window floors to 1 and the pool behaves as unlaned. The reserved
 * interactive floor only becomes meaningful again at `B >= 2`, and a measured
 * window's only from `B >= 3` (`backgroundSharesLastSlot`).
 */
export function cpuBudget(host: HostFacts = thisHost()): CpuPoolBudget {
  const split = laneSplit(Math.max(1, rawFleetCeiling(host)));
  return { ...split, backgroundSharesLastSlot: split.backgroundLimit === 1 };
}

/**
 * The priority a `cpu` acquire is admitted at: the caller's own, except a
 * background acquire on a host whose background lane shares the last slot
 * (`backgroundSharesLastSlot`), which is `low` — so a slot freed while an
 * interactive op waits goes to that op, never to the agent fleet. (Every
 * background acquire there is `low`, so the sidequest track's `low` keeps
 * FIFO order with the main track's on such a host.)
 */
export function grantPriority(
  lane: Lane,
  priority: Priority,
  host: HostFacts = thisHost(),
): Priority {
  return lane === "background" && cpuBudget(host).backgroundSharesLastSlot
    ? "low"
    : priority;
}

/**
 * The reserved-floor split of a `B`-slot window: the static pool (`cpuBudget`)
 * and the measured memory window (`fleetWindow` → `laneCapacity`) reserve the
 * same `reservedInteractive`, so a shrunken window keeps its top slot(s) for
 * interactive work. Only the static pool floors its background window to 1 (a
 * pool's `backgroundLimit` is ≥ 1, `defineHostPool`); a measured one-slot
 * window leaves background none — see `laneCapacity`.
 */
export function laneSplit(B: number): CpuBudget {
  const reservedInteractive = Math.max(1, Math.floor(B / 3));
  const backgroundLimit = Math.max(1, B - reservedInteractive);
  return { B, reservedInteractive, backgroundLimit };
}

/**
 * Whether a RIGID share — `units` slots at once, never fewer (`withHostGrant`'s
 * `min: max`) — can EVER be granted in `lane` on a host. A static fact of the
 * host, never of the moment: the lane's static window (`cpuBudget`: the
 * background lane's `backgroundLimit`, the interactive lane's whole `B`) is
 * the most it can ever hold, whatever the measured memory window does.
 *
 * `withHostGrant` asks it before any wait, so a share that can never be
 * granted is refused loudly, in words. Work that knows its weight asks
 * `rigidWeightShare` instead, whose slots always fit the lane.
 */
export type RigidShareFit =
  | { fits: true }
  | {
      fits: false;
      lane: Lane;
      units: number;
      /** The most this lane can ever hold on this host. */
      ceiling: number;
      /** The smallest host this share fits on: its RAM and cores. */
      needs: HostFacts;
      /** What a person reads: what it needs, what this machine has. */
      words: string;
    };

/** The most a lane's static window holds on a `B`-slot pool. */
function laneCeiling(lane: Lane, B: number): number {
  return lane === "interactive" ? B : laneSplit(B).backgroundLimit;
}

export function rigidShareFit(
  share: { lane: Lane; units: number },
  host: HostFacts = thisHost(),
): RigidShareFit {
  const { lane, units } = share;
  if (!Number.isInteger(units) || units < 1) {
    throw new Error(
      `rigidShareFit: units must be a positive integer, got ${String(units)}`,
    );
  }
  const ceiling = laneCeiling(lane, cpuBudget(host).B);
  if (units <= ceiling) return { fits: true };
  // The smallest pool whose lane holds `units`, and the host that sizes the
  // pool to it: `B = min(cpus, floor(ram × 0.5 / PER_UNIT_BYTES))`.
  let B = 1;
  while (laneCeiling(lane, B) < units) B++;
  const needs: HostFacts = { cpus: B, ramBytes: (B * PER_UNIT_BYTES) / 0.5 };
  return {
    fits: false,
    lane,
    units,
    ceiling,
    needs,
    words:
      `${needsWords(needs)} (${units} ${lane} slots at once); ${hasWords(host)}, ` +
      `so its ${lane} lane never holds more than ${ceiling}`,
  };
}

// Binary gigabytes, as the OS sells and shows them ("a 16 GB Mac"): the need
// rounded up, what the host has rounded to the nearest.
const needsWords = (needs: HostFacts): string =>
  `needs a machine with at least ${Math.ceil(needs.ramBytes / 2 ** 30)} GB of RAM and ${needs.cpus} cores`;
const hasWords = (host: HostFacts): string =>
  `this one has ${Math.round(host.ramBytes / 2 ** 30)} GB and ${host.cpus} cores`;

/**
 * The background share of ONE holder that weighs `weightBytes` and cannot
 * narrow, on a host: the slots it takes, or why this host can never run it.
 */
export type RigidWeightShare =
  | {
      fits: true;
      /** Its weight in quanta, never above the background lane's window. */
      units: number;
    }
  | { fits: false; needs: HostFacts; words: string };

/**
 * Slots and memory are two questions, answered apart:
 *
 * - **Can this host ever hold it?** In BYTES, against the whole fleet's budget
 *   (`B` quanta): a running holder is charged what it measures, so its weight
 *   comes out of that budget, whichever lane it is in.
 * - **How many slots?** Its weight in quanta, capped at the background lane:
 *   the lane's width is how many slots background may take from interactive
 *   work, not how large one holder may be. A holder heavier than the lane's
 *   quanta takes the whole lane, and is reserved its whole weight beside it
 *   (`withHostGrant`'s `weightBytes`).
 *
 * Asked in slots alone, a holder one byte over the lane's quanta "never fits":
 * on a 64 GB host (lane 6, 21.6 GB) the type-check backstop, which had been
 * running there nightly, would have been unscheduled for good at a 21.7 GB
 * mean (2026-12-26).
 */
export function rigidWeightShare(
  weightBytes: number,
  host: HostFacts = thisHost(),
): RigidWeightShare {
  if (!Number.isFinite(weightBytes) || weightBytes <= 0) {
    throw new Error(
      `rigidWeightShare: weightBytes must be a positive number, got ${String(weightBytes)}`,
    );
  }
  const quanta = Math.ceil(weightBytes / PER_UNIT_BYTES);
  const { B, backgroundLimit } = cpuBudget(host);
  if (quanta <= B)
    return { fits: true, units: Math.min(quanta, backgroundLimit) };
  const needs: HostFacts = {
    cpus: quanta,
    ramBytes: (quanta * PER_UNIT_BYTES) / 0.5,
  };
  const gb = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`;
  return {
    fits: false,
    needs,
    words:
      `${needsWords(needs)} (one process of ${gb(weightBytes)}); ${hasWords(host)}, ` +
      `so agent work there never holds more than ${gb(B * PER_UNIT_BYTES)}`,
  };
}
