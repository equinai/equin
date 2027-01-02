import { askWait } from "@plugins/packages/plugins/wait-record/core";
import {
  envEntries,
  readEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { createSemaphore } from "@plugins/packages/plugins/semaphore/core";
import {
  cpuBudget,
  describeE2eHolders,
  describeHolders,
  E2E_HOLDER_MAX_CHARS,
  E2eHolderMarkerSchema,
  FLEET_MEMORY_UNMEASURED_KIND,
  fleetMemoryUnmeasuredMessage,
  admissionSlots,
  grantPriority,
  HOST_POOLS,
  laneCapacity,
  rigidShareFit,
  type FleetAdmission,
  type FleetMemoryUnmeasuredPayload,
  type Grant,
  type GrantHooks,
  type GrantShare,
  type HolderWork,
  type Lane,
  type Priority,
} from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { withForegroundPriority } from "@plugins/packages/plugins/spawn-priority/server";
import { defineHostPool, type HostPool } from "./pool";
import type { CapacityFeed } from "@plugins/packages/plugins/host-semaphore/server";
import { fileReportFromProcess } from "@plugins/reports/plugins/outbox/plugins/file/core";
import {
  claimUnmeasuredEpisode,
  fleetCapacity,
  followFleetAdmission,
  readFleetAdmission,
} from "./fleet-memory";
import {
  publishCpuHolder,
  republishCpuHolder,
  type HeldCpuShare,
} from "./holders";
import { createCoalescer } from "@plugins/packages/plugins/coalesce/core";
import { listMarkers, publishMarker } from "./markers";
import { e2eHoldersDir } from "../../data-dirs";
import { shareBrowserSlot } from "@plugins/infra/plugins/host/plugins/browser-slot/core";

// The laned host CPU pool + the grant that subdivides it. This is where the fleet
// ceiling `B` — host cores vs. how many worker-sized resident sets fit under the
// RAM ceiling, see `PER_UNIT_BYTES` — becomes a real flock pool, and where a
// build/check/push turns one host admission into a bundle of tokens it spends
// across its own fan-out (type-check workers, vite, nested check subprocess)
// without any of them re-acquiring host-wide.

/**
 * The single host CPU pool. `size = B` (the whole elastic fleet), laned so the
 * high `B - backgroundLimit` slots are reserved for the interactive lane and a
 * saturated background (agent) lane can never starve a main build / push.
 */
export const cpuPool = defineHostPool({
  id: "cpu",
  size: cpuBudget().B,
  laned: true,
  backgroundLimit: cpuBudget().backgroundLimit,
  // Not a `pool.run` holder: a grant holder is lifted whole, in both lanes, by
  // `withPoolGrant` (a spawn-scoped lift could not reach the children a
  // grant's work spawns later). The slot itself stays `inherit`.
  holder: "inherit",
});

// Build a grant over a unit count, backed by an in-process semaphore. Used
// both by `withHostGrant` (after a host acquire) and `inheritedGrant` (the
// units already held by the parent). The semaphore is what bounds a holder's
// fan-out to `units`; nothing here touches flock.
//
// Each `run` hands its body the share it holds: a subprocess child is given
// exactly those units (`share.env()`), which this semaphore keeps from every
// other spender until the body settles — so a child and its parent never spend
// the same unit twice.
//
// `grow` raises the units (a host share that took more slots) and admits the
// queued runs into them; `queued` is how many runs wait for a unit, and
// `onQueued` hears each run that starts waiting — what a growing share
// follows (`withPoolGrant`).
interface GrowableGrant extends Grant {
  grow(by: number): void;
  queued(): number;
}

function grantOfUnits(
  initialUnits: number,
  lane: Lane,
  onQueued?: () => void,
): GrowableGrant {
  let units = initialUnits;
  const sem = createSemaphore(units);
  // A run that waits for a unit records it (packages/wait-record): the wait is
  // on this holder's own other work, which no host pool sees.
  const queuedHook = (): (() => void) => {
    onQueued?.();
    const wait = askWait({ kind: "grant-units" });
    wait.blocked();
    return () => wait.end("acquired");
  };
  return {
    get units() {
      return units;
    },
    lane,
    run: (fn, opts) => {
      const weight = spendOf(opts?.units, units);
      return sem.run(() => fn(shareOf(weight, lane)), {
        weight,
        onQueued: queuedHook,
      });
    },
    grow: (by) => {
      units += by;
      sem.grow(by);
    },
    queued: () => sem.stats().queued,
  };
}

function shareOf(units: number, lane: Lane): GrantShare {
  return {
    units,
    lane,
    env: () => envEntries({ HOST_GRANT: String(units), LANE: lane }),
  };
}

// How much of a grant one `run` occupies. A nonsense request (fractional, zero,
// negative) is a wiring bug and throws; a request LARGER than the grant is not —
// it is a heavy child meeting a small grant, and the grant is the ceiling, so it
// clamps. See `Grant.run` for why that is the same rule as a reduced grant just
// running the fleet at lower concurrency. Clamping here, once, is also what keeps
// the semaphore's `weight > max` throw unreachable from any grant caller.
function spendOf(want: number | undefined, held: number): number {
  if (want === undefined) return 1;
  if (!Number.isInteger(want) || want < 1) {
    throw new Error(`grant.run: units must be a positive integer, got ${want}`);
  }
  return Math.min(want, held);
}

/**
 * Acquire a host CPU share for `lane` (up to `max` slots, and never beyond the
 * fleet's MEASURED memory window — `fleetCapacity`: what RAM is left beside
 * the rest of the machine's actual use, less what the fleet already uses or
 * reserves, holders included; FOLLOWED while the acquire waits, so a window
 * that widens is taken at once; the two-slot floor, reported, while nothing
 * measures the machine), run `fn` with a grant
 * over exactly the slots held, and release the share afterwards. `acquireShare`
 * guarantees `>= 1` slot, so a grant always has `units >= 1`: a 1-unit grant
 * merely serializes the holder's children — no starvation branch, and no two
 * holders each waiting with part of a share (only a rigid share, `opts.min`,
 * gathers, and only at the head of the background line: one per pool).
 *
 * `opts.hooks` are the acquire's observability seam, forwarded to the pool. They
 * were dropped here for the pool's whole life, which is what made EVERY host-grant
 * wait — build's, check's, push's nested one — unobservable by construction. The
 * pool has always honoured them (`AcquireHooks`); this only stops swallowing them.
 * `lane` is applied AFTER the spread: it is this function's own opt and must win,
 * so a hooks object can never redirect the acquire to the other lane's slot window.
 *
 * `opts.hooks.signal` rides the same spread and cancels a PENDING acquire (the
 * call then throws `signal.reason`). It deliberately does not drop the share
 * mid-`fn` the way `pool.run` does — see `GrantHooks.signal` for why a grant's
 * inheritable tokens make that unsafe.
 *
 * `opts.priority` is required, so every acquirer decides: `low` (the sidequest
 * track) takes a share only while no `normal` acquire of the pool is waiting,
 * and yields one it won to a `normal` waiter that appeared meanwhile — see
 * `Priority`. It is applied after the spread for the same reason as `lane`.
 *
 * **A grant runs its holder in the foreground, in both lanes.** While `fn` runs
 * the process leaves macOS's darwinbg tier (`withForegroundPriority`), and every
 * child it spawns meanwhile — a build's check subprocess, a type-check worker,
 * vite — inherits that. An agent session is darwinbg as a whole, so a demoted
 * holder bought slots but not cores, and everyone queued for the grant waited
 * out its stretched hold: a push's lock-holding type-check ran at 718–2211
 * CPU-s for a 99.9 %-warm program
 * (research/2026-10-15-global-push-typecheck-lane-priority-and-cap.md), and on
 * 2026-10-29 agent builds' granted steps ran 4–17× slower than main's while 9
 * ops queued on a 35–47 % idle host
 * (research/2026-10-29-global-cpu-grant-holders-run-foreground.md). The grant
 * itself bounds what this lifts — at most the slots of the lane's window are
 * held — so the agent fleet outside it (sessions, backends, ungranted
 * codegen) stays darwinbg. There is no spelling for a demoted grant holder.
 */
export async function withHostGrant<T>(
  opts: {
    lane: Lane;
    priority: Priority;
    max: number;
    /**
     * The fewest units this share may be granted (default 1: ELASTIC — under
     * load the share comes back with fewer than `max`, and the holder narrows
     * its fan-out to fit, as a batched type-check worker shrinks its profile).
     * `min: max` makes it RIGID: exactly `max` units or keep waiting. For a
     * holder whose peak cannot shrink — one process that is as large as what
     * it runs, such as the type-check backstop's whole-program oracle — an
     * elastic share admits it on a fraction of what it then takes, and
     * reserves it only that fraction while its work has no record
     * (`holderReserve`'s per-unit quantum of the units granted). A rigid share
     * is reserved its whole weight from the first run.
     *
     * Background lane only, and never above the lane's window on this host
     * (`backgroundLimit`): both throw (`AcquireHooks.min`).
     */
    min?: number;
    /**
     * What kind of work this share is: required, because the share's memory
     * reservation is what holders of that work were measured to peak at
     * (`holderReserve`). Published as the share's holder marker for its
     * whole life, which is how main's owner sampler measures it.
     */
    work: HolderWork;
    /**
     * What this holder was measured to peak at, when the caller knows it (a
     * heavy script's own recorded peak): the share is reserved this instead
     * of its work's record, whatever units it is granted
     * (`CpuHolderMarker.weightBytes`).
     */
    weightBytes?: number;
    hooks?: GrantHooks;
  },
  fn: (grant: Grant) => Promise<T>,
): Promise<T> {
  // A rigid share this host can never hold is refused before any wait, in
  // the words that say what machine it needs (`rigidShareFit`). The acquire
  // would refuse it too.
  // Background only: an interactive rigid share is refused by the acquire
  // for being interactive, whatever its size.
  if (opts.min !== undefined && opts.lane === "background") {
    const fit = rigidShareFit({ lane: opts.lane, units: opts.min });
    if (!fit.fits)
      throw new Error(
        `withHostGrant(${opts.work}): a rigid share of ${opts.min} slots can never be granted here — it ${fit.words}`,
      );
  }
  // Filed at most once per acquire, at the first unmeasured state it acts on;
  // awaited before the grant returns, so a process cannot exit with it still
  // in flight. Its outcome is captured as a value the moment it settles (a
  // rejection left pending until the `finally` would be an unhandled one), and
  // a failure is thrown once the grant is done — unless the body threw, whose
  // error is the one the caller needs.
  let unmeasuredReport: Promise<{ failed: unknown } | null> | undefined;
  let window: string | null = null;
  const capacity = fleetCapacity(opts.lane, (admission) => {
    window = describeAdmission(admission, opts.lane);
    opts.hooks?.onAdmissionWindow?.(window);
    if (admission.kind === "unmeasured")
      unmeasuredReport ??= reportUnmeasured(admission, opts.lane).then(
        () => null,
        (failed: unknown) => ({ failed }),
      );
  });
  const markerOf = (units: number, since: number) => ({
    work: opts.work,
    units,
    lane: opts.lane,
    since,
    ...(opts.weightBytes === undefined
      ? {}
      : { weightBytes: opts.weightBytes }),
  });
  // The share's live marker, and the `since` it was first published with —
  // its identity, kept when it grows. Grown, the old marker goes first and
  // the new one follows under the same identity (`republishCpuHolder`): for
  // that moment the held slots are charged as unmarked, a whole quantum
  // each (the safe side); two markers of one share are never live at once.
  let held: HeldCpuShare | undefined;
  let result: T;
  try {
    result = await withPoolGrant(
      cpuPool,
      // A background acquire on a host whose background lane shares the
      // last slot is `low` there (`grantPriority`), so it never takes the
      // slot an interactive op is waiting for.
      {
        ...opts,
        priority: grantPriority(opts.lane, opts.priority),
        capacity,
        waitReason: () => window,
        growth: {
          follow: (onCapacity, onFail) =>
            followFleetAdmission(
              (admission) =>
                onCapacity(laneCapacity(admissionSlots(admission), opts.lane)),
              onFail,
            ),
          onGrown: async (units) => {
            if (held === undefined) return;
            const { since } = held;
            await held.release();
            held = await republishCpuHolder(markerOf(units, since));
          },
        },
      },
      async (grant, { stopGrowth }) => {
        // Published once the slots are held and removed before they are
        // released, so a marker never claims slots nobody holds; between the
        // two, the slots are charged as unrecorded (a whole quantum each).
        // `publishCpuHolder` may move `since` to keep it unique per process;
        // a regrown marker repeats the one it wrote (`held.since`).
        held = await publishCpuHolder(markerOf(grant.units, Date.now()));
        try {
          return await fn(grant);
        } finally {
          // No growth may publish a marker after this one is down.
          await stopGrowth();
          await held.release();
        }
      },
    );
  } catch (err) {
    await unmeasuredReport;
    throw err;
  }
  const report = await unmeasuredReport;
  if (report) throw report.failed;
  return result;
}

// A cpu grant admitted with nothing measuring the machine. Main's sampler
// stopped (or main is down): a broken assumption, so it is said on stderr and
// filed as a report — once per episode host-wide, through the outbox, since
// main may be the thing that is down — never left as a reason string only the
// op log carries. A failing claim throws: the grant is not taken unreported.
async function reportUnmeasured(
  admission: Extract<FleetAdmission, { kind: "unmeasured" }>,
  lane: Lane,
): Promise<void> {
  const data: FleetMemoryUnmeasuredPayload = {
    cause: admission.cause,
    ageMs: admission.ageMs,
    slots: admission.slots,
    lane,
    pid: process.pid,
    command: process.argv.slice(1).join(" ").slice(0, 300),
  };
  const message = fleetMemoryUnmeasuredMessage(data);
  // Every acquire that acts on it says so; the first of the episode, host-wide,
  // also files it.
  console.error(`[host-admission] ${message}`);
  if (!(await claimUnmeasuredEpisode(admission))) return;
  await fileReportFromProcess({
    kind: FLEET_MEMORY_UNMEASURED_KIND,
    message,
    data,
  });
}

const gb = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`;

/**
 * The `cpu` admission window as it stands NOW, in the words a waiter in
 * `lane` is shown (`onAdmissionWindow`'s). A wait records the window it
 * queued against; whoever reports on a wait still in progress reads this, so
 * its line names the current window and holders rather than the ones of
 * when it queued (task-1796149454-inf5k0: an hour of the same line).
 */
export async function admissionWindowNow(lane: Lane): Promise<string> {
  return describeAdmission(await readFleetAdmission(), lane);
}

// The window in words, for whoever waits on it.
function describeAdmission(admission: FleetAdmission, lane: Lane): string {
  if (admission.kind === "unmeasured")
    return fleetMemoryUnmeasuredMessage(admission);
  const { window, reading } = admission;
  // A lane the window leaves no slot (background, at a one-slot window) waits
  // for memory, not for a holder: say so, or its wait reads as a stuck line.
  const capacity = laneCapacity(window.slots, lane);
  const none =
    capacity === 0
      ? `no ${lane} slot until it widens (its one slot is kept for interactive ops) — `
      : lane === "background" && capacity >= window.slots
        ? `its one slot shared with interactive ops, which go first — `
        : "";
  return (
    `memory window ${window.slots} of ${cpuBudget().B} slots: ${none}` +
    (window.paging
      ? `the host is paging (${Math.round(reading.pageInsPerSec ?? 0)} pages in/s), so the file cache is no room: ` +
        `${gb(window.allowedBytes)} for agent ops (at most ${gb(reading.freeBytes ?? 0)} free + the ${gb(reading.opsBytes)} they hold), `
      : `${gb(window.allowedBytes)} left for agent ops beside the rest of the machine ` +
        `(${gb(reading.otherBytes)} + ${gb(reading.wiredBytes)} wired), `) +
    `ops charged ${gb(window.chargedBytes)} (${reading.heldUnits} slots held, ${gb(reading.opsBytes)} measured` +
    (window.peakRoomWork !== null
      ? ` + ${gb(window.peakRoomBytes)} for one ${window.peakRoomWork} to peak`
      : "") +
    (window.admitted > 0
      ? ` + ${gb(window.admittedBytes)} booked for ${window.admitted} admitted since the reading`
      : "") +
    (reading.holders.length > 0
      ? `; holders used/peak: ${describeHolders(reading.holders)}`
      : "") +
    `)`
  );
}

/**
 * How a share grows while its grant's runs queue (`withPoolGrant`'s
 * `growth`): the window to follow, and what to do once it grew.
 */
export interface ShareGrowth {
  /**
   * Hand `onCapacity` the pool slots this share may count on now, at once and
   * again at every event that may have freed one (a reading written, a holder
   * released); `onFail` hears a follow that broke.
   */
  follow(
    onCapacity: (capacity: number) => void,
    onFail: (err: unknown) => void,
  ): Promise<{ stop(): Promise<void> }>;
  /** The share now holds `units` (more than before). */
  onGrown(units: number): Promise<void>;
}

/** What `withPoolGrant` hands its body beside the grant. */
export interface PoolGrantControl {
  /**
   * Stop growing the share, once any growth in flight has settled — so a
   * body that publishes what it holds (a holder marker) can take it down
   * knowing no growth will publish it again. Idempotent; the grant ends with
   * it anyway.
   */
  stopGrowth(): Promise<void>;
}

/**
 * `withHostGrant` over any pool's `acquireShare` — the grant logic without the
 * real host `cpu` pool, so a test can drive it against a share it controls. A
 * test that acquired the real pool instead waited on whatever the host's
 * background lane was running (a build holds its slots for tens of minutes),
 * and its pass/fail tracked host occupancy rather than the code.
 *
 * **A share grows while its runs queue** (with `growth`). An elastic share
 * admitted narrow — the host paging for a minute — used to keep that width
 * for its whole life: a full test suite granted 1 slot ran one file at a
 * time for 37–44 min on 2026-12-14 (10.5 min at 6), long after the host had
 * calmed (task-1797271755). So while any `grant.run` waits for a unit, each
 * event that may have freed a slot (`growth.follow`) asks the share for more
 * (`HostShare.grow`: only free slots of the window, only while nobody waits
 * for the pool), up to `max`, and the grant admits the queued runs into
 * them. A holder that sizes its fan-out once from `grant.units` queues
 * nothing and never grows: only work that is waiting for a unit takes one.
 */
export async function withPoolGrant<T>(
  pool: Pick<HostPool, "acquireShare">,
  opts: {
    lane: Lane;
    priority: Priority;
    max: number;
    /** The fewest units the share may be granted (`withHostGrant`'s `min`). */
    min?: number;
    hooks?: GrantHooks;
    /** The pool slots this acquire may count on, followed while it waits (`AcquireHooks.capacity`). */
    capacity?: CapacityFeed;
    /** The recorded wait's reason (`AcquireHooks.waitReason`). */
    waitReason?: () => string | null;
    /** Grow the share while the grant's runs queue. Absent: it keeps its first width. */
    growth?: ShareGrowth;
  },
  fn: (grant: Grant, control: PoolGrantControl) => Promise<T>,
): Promise<T> {
  const share = await pool.acquireShare(opts.max, {
    ...opts.hooks,
    lane: opts.lane,
    priority: opts.priority,
    ...(opts.min === undefined ? {} : { min: opts.min }),
    ...(opts.capacity === undefined ? {} : { capacity: opts.capacity }),
    ...(opts.waitReason === undefined ? {} : { waitReason: opts.waitReason }),
  });
  // A growth failure (a broken follow, a failed grow or marker write) stops
  // the growing, is said on stderr the moment it happens, and is thrown once
  // the grant is done — unless the body threw, whose error is the one the
  // caller needs. Its follow reads the same files every acquire reads, so it
  // breaks only on a broken host; never left as a rejection nobody awaits.
  let growthFailed: { err: unknown } | undefined;
  const failGrowth = (err: unknown): void => {
    if (growthFailed) return;
    growthFailed = { err };
    growing = false;
    console.error(
      `[host-admission] the grant stopped growing and will fail once its work ends: ${err instanceof Error ? err.message : String(err)}`,
    );
  };
  let growing = false;
  let capacityNow: number | undefined;
  const growth = opts.growth;
  const grower = createCoalescer({
    name: "host-grant.grow",
    run: async () => {
      if (!growing || growth === undefined || capacityNow === undefined) return;
      if (grant.queued() === 0 || grant.units >= opts.max) return;
      try {
        const before = grant.units;
        const now = await share.grow(opts.max, capacityNow);
        if (now <= before) return;
        grant.grow(now - before);
        await growth.onGrown(now);
      } catch (err) {
        failGrowth(err);
      }
    },
  });
  const grant = grantOfUnits(share.slots, opts.lane, () => {
    if (growing) grower.trigger();
  });
  let follow: { stop(): Promise<void> } | undefined;
  const stopGrowth = async (): Promise<void> => {
    growing = false;
    const f = follow;
    follow = undefined;
    await f?.stop();
    await grower.settled();
  };
  try {
    // A share at its max (a rigid one, a one-unit ask) has nowhere to grow.
    if (growth !== undefined && share.slots < opts.max) {
      growing = true;
      follow = await growth.follow((capacity) => {
        capacityNow = capacity;
        if (growing) grower.trigger();
      }, failGrowth);
    }
    let result: T;
    try {
      result = await withForegroundPriority(() => fn(grant, { stopGrowth }));
    } finally {
      await stopGrowth();
    }
    if (growthFailed) throw growthFailed.err;
    return result;
  } finally {
    await share.release();
  }
}

/**
 * The e2e pool: how many browsers e2e script runs and agent-browser calls may
 * drive at once, host-wide. Its own cardinality cap rather than a unit of
 * `cpu`, so a short browser run never queues behind the builds that fill the
 * fleet's background window for tens of minutes (see `HOST_POOLS.e2e`).
 * Laned by what holds the slot (`withE2eGrant`'s `use`): script runs share
 * the `background` window, and the slots above it are agent-browser calls'
 * alone, so a call never queues behind a script run.
 */
export const e2ePool = defineHostPool({
  id: "e2e",
  size: HOST_POOLS.e2e.size,
  laned: true,
  backgroundLimit: HOST_POOLS.e2e.backgroundLimit,
  // `inherit`: decided from measured waits, like `browser-fetch` — with two
  // slots for a 21 s median hold, the queue behind a holder is short. The
  // script run itself is lifted by its caller (`./equin run` spawns it in the
  // foreground, so its Chromium measures the page rather than scheduler
  // waits); the browser MCP host's per-call drives need no lift.
  holder: "inherit",
});

/**
 * Who holds the `e2e` slots NOW, in the words a waiter is shown
 * (`describeE2eHolders`): each live holder's marker, longest-held first.
 * `./equin await` shows it for an e2e wait still in progress, since the
 * recorded reason is the holders of when it queued.
 */
export async function e2eHoldersNow(): Promise<string> {
  return describeE2eHolders(
    await listMarkers(e2eHoldersDir.path, E2eHolderMarkerSchema),
    HOST_POOLS.e2e,
    Date.now(),
  );
}

/**
 * `withHostGrant`'s twin for an e2e script run or an agent-browser call:
 * acquire ONE `e2e` slot, run `fn`, release. Same shape, so a direct op picks
 * the pool without changing shape. The grant it hands `fn` carries one unit
 * for the holder's own fan-out but its shares carry **no env**: it holds no
 * `cpu` units, so a child must not inherit a `EQUIN_HOST_GRANT` claiming some
 * — a `./equin check` an e2e script spawns acquires its own `cpu` grant like
 * any top-level op.
 *
 * **A holder names itself** (`holder`, required): published as its marker
 * for the slot's life, so whoever queues behind it is told who holds the
 * slots and for how long — `onAdmissionWindow` carries those words, read
 * before the acquire (one readdir and a try-lock per held slot). An unnamed
 * slot was the gap: browser calls waited up to 170 s for "a browser slot"
 * while film renders held them for hours, and nothing said so.
 *
 * **`use` picks the slots, not `lane`.** `lane` is the holder op's own
 * classification (the grant it hands `fn`); the e2e slot window follows what
 * the holder IS: a `script` run (any checkout's, main's too) takes one of the
 * script slots, a `call` (one agent-browser page action, bounded per call)
 * may also take the slots reserved for calls. Read off the op's lane instead,
 * a main checkout's hour-long render would sit in a call slot.
 *
 * **A script run started by a run that holds a slot shares that slot**
 * (`shareBrowserSlot`) instead of queueing: its starter usually waits for it,
 * and runs holding one slot while waiting for another could fill the pool with
 * runs none of which can go on. It publishes no marker: the slot has one.
 */
export async function withE2eGrant<T>(
  opts: {
    lane: Lane;
    /** `script`: an e2e script run. `call`: one agent-browser call. */
    use: "script" | "call";
    priority: Priority;
    max: number;
    /** What holds the slot, in words: `e2e <script> (<checkout>)`, `browser call of <conversation>`. */
    holder: string;
    hooks?: GrantHooks;
  },
  fn: (grant: Grant) => Promise<T>,
): Promise<T> {
  const unitGrant = (): Grant => {
    const sem = createSemaphore(1);
    // Its shares carry no env: they hold no `cpu` units to hand down.
    const unit: GrantShare = { units: 1, lane: opts.lane, env: () => ({}) };
    return {
      units: 1,
      lane: opts.lane,
      run: (body, runOpts) =>
        sem.run(() => body(unit), { weight: spendOf(runOpts?.units, 1) }),
    };
  };
  const shared = opts.use === "script" ? await shareBrowserSlot() : null;
  if (shared !== null) {
    opts.hooks?.onAcquired?.(0);
    try {
      return await fn(unitGrant());
    } finally {
      shared.release();
    }
  }
  const holders = await e2eHoldersNow();
  opts.hooks?.onAdmissionWindow?.(holders);
  const share = await e2ePool.acquireShare(1, {
    ...opts.hooks,
    lane: opts.use === "call" ? "interactive" : "background",
    priority: opts.priority,
    waitReason: () => holders,
  });
  try {
    const held = await publishMarker(
      e2eHoldersDir.path,
      E2eHolderMarkerSchema,
      {
        v: 1,
        pid: process.pid,
        // Display words: cut rather than refused, so a long script path
        // never fails the run it names.
        holder: opts.holder.slice(0, E2E_HOLDER_MAX_CHARS),
        since: Date.now(),
      },
    );
    try {
      return await fn(unitGrant());
    } finally {
      await held.release();
    }
  } finally {
    await share.release();
  }
}

/**
 * The grant this process inherited from its parent via the environment, or
 * `undefined` if there is none (a fresh top-level invocation). Reads
 * `EQUIN_HOST_GRANT` (a positive int) and rebuilds an in-process semaphore
 * of that many units — it acquires NOTHING host-wide, because the parent already
 * holds the slots and this child is their only spender. An absent or invalid
 * value returns `undefined` so the caller falls back to `withHostGrant`.
 */
export function inheritedGrant(): Grant | undefined {
  const raw = readEnv("HOST_GRANT");
  if (raw === undefined) return undefined;
  const units = Number(raw);
  if (!Number.isInteger(units) || units < 1) return undefined;
  const lane: Lane =
    readEnv("LANE") === "interactive" ? "interactive" : "background";
  return grantOfUnits(units, lane);
}
