import { preferOomKill } from "./oom-preference";
import {
  withHostGrant,
  withE2eGrant,
  inheritedGrant,
} from "@plugins/infra/plugins/host/plugins/host-admission/server";
import {
  LOW_PRIORITY_MAX_WAIT_MS,
  type Grant,
  type GrantHooks,
  type HolderWork,
  type Lane,
  type Priority,
} from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { z } from "zod";
import { readEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import {
  actAsCheckoutNamespace,
  worktreeArtifacts,
} from "@plugins/infra/plugins/paths/server";
import {
  singleFlight,
  tryLead,
  type FlightLeader,
} from "@plugins/packages/plugins/single-flight/core";
import {
  MAIN_WORKTREE_NAME,
  type Namespace,
} from "@plugins/infra/plugins/namespace/core";
import {
  getWorktreeRoot,
  spawnCaptured,
} from "@plugins/infra/plugins/spawn/core";
import type { OpKind } from "@plugins/infra/plugins/worktree/core";
import { markWorktreeOpStart } from "@plugins/infra/plugins/worktree/server";
import {
  createOpProfiler,
  readOpStates,
  type OpProfiler,
} from "@plugins/debug/plugins/profiling/plugins/op-log/cli";
import type { OutcomeByKind } from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import { stampOfWallInstant } from "@plugins/infra/plugins/host/plugins/machine-sleep/server";
import { clockStampNow } from "@plugins/packages/plugins/sleep-clock/core";
import { awakeBetween } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { checkBroadcasts } from "./broadcasts";
import { reportInterruptedPredecessorSync } from "./build-receipt";
import { installFatalSignalExit } from "./fatal-signals";
import { signalOriginTap } from "./signal-origin-tap";
import { publishLane } from "./lane";
import { opPriority } from "./priority";

// The lifecycle of a DIRECT op — one whose only entry ticket is the host CPU
// grant: `check`, `test`, and an `e2e` script run — plus the one op that may be
// recorded with NO grant, a plain script run (`script`; see `OP_POOL`). Before this file the whole
// sequence lived inline in the check command, and `test` / `e2e` needed the
// identical sequence: identity, the broadcast banner, the interrupted
// predecessor, the lane, the per-op liveness marker,
// the op-log profiler (requested → granted → completed), a graceful exit on a
// catchable fatal signal with signal-origin attribution, and the grant itself —
// or the parent's INHERITED grant when this process is nested inside another op.
// Three hand-rolled copies of that sequence is how the three copies of
// `PushContentionRecord` drifted; so it is one function, and the commands own
// only what is genuinely theirs: what to run under the grant, and what the
// outcome means.
//
// `build` and `push` are NOT direct ops. A build's entry ticket is the
// per-worktree build lock and it later queues on the duress valve and the host
// grant; a push's is the global push mutex. They keep their own lifecycles.

/** What the body learns about the op it runs inside. */
export interface DirectOpContext<K extends OpKind> {
  /** The op-marker slug: this checkout's namespace. */
  slug: Namespace;
  branch: string;
  lane: Lane;
  /** This run's id — names its op-log record, its kill line, its transcript. */
  opId: string;
  /**
   * True iff this process inherited its grant from a parent op (a check spawned
   * by `build` / `push`). A nested op writes no marker, no op-log record, and
   * installs no signal handlers — the parent already owns all three, and a
   * second set would double-count the time and churn the status.
   */
  nested: boolean;
  /** `undefined` exactly when `nested`: a nested op records nothing of its own. */
  profiler: OpProfiler<K> | undefined;
  /**
   * The op runs only because the host is idle (`EQUIN_OP_OPPORTUNISTIC=1`):
   * it acquires on the background lane at low priority and its marker and
   * op-log record say so, so the host idle signal does not count it as work.
   * Always false when `nested` (a nested op acquires and records nothing).
   */
  opportunistic: boolean;
  /**
   * The body's `failed` is no verdict on the work: a process it ran was killed
   * by `signal` (the OOM killer, a crash) and that is the whole failure. Call
   * it before returning `failed`; a joiner then adopts the failure as killed
   * (`JoinedRun.killedBy`) and can exit the way a killed run does, instead of
   * reading it as a verdict.
   */
  markKilled: (signal: string) => void;
  /**
   * Run `fn` holding one `e2e` slot, taken now: for an op whose work turns out
   * to open a browser after it started (a `script` run). Same pool, priority
   * and named holder as an `e2e` op; `signal` cancels the wait. Its lines go to
   * stderr, since the op's own output has begun.
   *
   * Never call it from an op that holds a `cpu` share, its own or a parent's:
   * an `e2e` holder may wait for `cpu` (a script that starts a check), so a
   * `cpu` holder waiting for `e2e` closes a cycle. Such an op is admitted
   * already, and it throws.
   */
  withBrowserSlot: (
    fn: () => Promise<void>,
    signal: AbortSignal,
  ) => Promise<void>;
}

/**
 * The outcomes one run may hand to an identical concurrent request: a verdict
 * about the work. `error` (the body threw) is not one — it says nothing about
 * the work, so a joiner runs the work itself instead.
 */
export type SharedOutcome = "success" | "failed";

const SharedVerdictSchema = z.object({
  outcome: z.enum(["success", "failed"]),
  /** Set on a `failed` whose body called `markKilled`: no verdict, a kill. */
  killedBy: z.string().optional(),
});
type SharedVerdict = z.infer<typeof SharedVerdictSchema>;

function isSharedOutcome(outcome: string): outcome is SharedOutcome {
  return outcome === "success" || outcome === "failed";
}

/** What a joiner learns about the in-flight run whose verdict it adopted. */
export interface JoinedRun {
  outcome: SharedOutcome;
  /**
   * The signal the leader's `failed` was only (`DirectOpContext.markKilled`):
   * no verdict on the work. `null` for a real verdict.
   */
  killedBy: string | null;
  /** The run that produced the verdict: its op id (`opId`), pid and start. */
  leader: FlightLeader;
}

/**
 * Opt-in run-level coalescing: N identical requests in this worktree at once
 * cost one run. See `DirectOpOptions.flight`.
 */
export interface DirectOpFlight<K extends OpKind> {
  /**
   * What makes two requests the same run — everything that changes the
   * answer, INCLUDING the content hash of the tree it runs on (the correctness
   * bar: a verdict is only ever adopted from a run that started on the tree the
   * joiner's own request saw). The op kind is prepended here, so two kinds can
   * never share a key.
   */
  key: string;
  /**
   * The joiner's side: render the adopted verdict (the leader's transcript, its
   * failure list) and return the outcome to stamp on this op. Called instead of
   * `body`; no grant is taken.
   */
  adopt: (joined: JoinedRun, ctx: DirectOpContext<K>) => OutcomeByKind[K];
}

export interface DirectOpOptions<K extends OpKind = OpKind> {
  /**
   * How many host CPU units to ask for when acquiring a grant of our own. The
   * acquire is elastic — it hands back the slots it could get, `>= 1` — so this
   * is a ceiling, not a demand: `cpuBudget().B` for work that fans out (a check
   * pass, the DOM suites' worker pool), `1` for a single process driving a browser.
   * Unread by an op that runs unadmitted (`admitted: false`).
   */
  max: number;
  /**
   * `false` runs the op RECORDED but not ADMITTED: its marker and op-log
   * record, no slot waited for or held, and a `null` grant for its body. Only
   * a kind whose admission is optional (`OP_POOL`: a plain script, admitted
   * only once it was measured heavy) may say so; any other kind throws.
   */
  admitted?: boolean;
  /**
   * The share is RIGID where a rigid share exists — the background lane at
   * normal priority: exactly `max` units or keep waiting (`withHostGrant`'s
   * `min`) — for an op that is one process as large as what it runs, which
   * cannot narrow to a short share. An interactive op (the main checkout) or
   * a low-priority one (a sidequest checkout, an opportunistic op) acquires
   * elastically: it may be granted, and is then reserved, fewer units than
   * it asked for — still charged its measured tree at every reading.
   */
  rigid?: boolean;
  /**
   * What this op's process was measured to peak at, when its caller knows
   * (`withHostGrant`'s `weightBytes`): its `cpu` share is reserved this,
   * whatever units it is granted.
   */
  weightBytes?: number;
  /**
   * What this op runs, in words — a script's path. Recorded on the op, and for
   * an e2e run joined with the checkout as the words its `e2e` slot is held
   * under (`withE2eGrant`'s `holder`), so a browser call or e2e run queued
   * behind it names it.
   */
  subject?: string;
  /**
   * Adopt a parent-supplied id rather than minting one. Nested-only by
   * contract (the check command's `--run-id`): a top-level op must mint its
   * own, because that id also names its op-log row, and adopting a parent's
   * would collide with the parent's records. The caller validates that rule —
   * this primitive only honours the id it is handed.
   */
  opId?: string;
  /**
   * Coalesce with an identical run already in flight in this worktree, BEFORE
   * the host grant. Omitted, every request runs.
   *
   * A request whose key is in flight JOINS: it still writes its marker and its
   * `requested` record, opens an `in-flight` wait naming the leader, never
   * calls `withHostGrant`, and completes with the leader's outcome via
   * `flight.adopt`. A run that could not be adopted (the leader died, threw, or
   * published nothing) is run by the joiner itself, which then leads.
   *
   * Joining happens before the grant because a `Grant` cannot be released
   * early: a duplicate that queued for a grant first would hold host CPU for a
   * run it never does.
   *
   * A NESTED op (a parent's grant inherited) leads when the key is free — so a
   * top-level duplicate can still join it — but never waits: a leader still
   * queued for a host grant may be waiting on exactly the units the nested
   * op's parent holds, and waiting on it would close a cycle. It runs unshared
   * instead.
   */
  flight?: DirectOpFlight<K>;
}

/** An `e2e` acquire: it names its holder, shown to whoever queues behind it. */
type E2eGrantAcquire = <T>(
  opts: {
    lane: Lane;
    /** A direct op is a script run: it never takes a slot kept for agent-browser calls. */
    use: "script";
    priority: Priority;
    max: number;
    holder: string;
    hooks?: GrantHooks;
  },
  fn: (grant: Grant) => Promise<T>,
) => Promise<T>;

/** A `cpu` acquire: it names its kind of work, which sets its memory reservation. */
type CpuGrantAcquire = <T>(
  opts: {
    lane: Lane;
    priority: Priority;
    max: number;
    min?: number;
    work: HolderWork;
    weightBytes?: number;
    hooks?: GrantHooks;
  },
  fn: (grant: Grant) => Promise<T>,
) => Promise<T>;

/**
 * The host pool a direct op's grant comes from. An `e2e` run — one browser,
 * p50 21 s — has a pool of its own: in `cpu` it shared the 6-slot background
 * window with builds holding theirs for 30–60 min, and 23 % of e2e runs waited
 * ≥ 100 s for a 20 s screenshot (`HOST_POOLS.e2e`).
 */
type GrantPool = "cpu" | "e2e";

/**
 * How one kind is admitted: a `cpu` share of the kind of work it is (its memory
 * reservation is what that work was measured to peak at — `holderReserve`), an
 * `e2e` slot, or `none`: a kind that is recorded and never admitted, `why`
 * saying so (its body is handed `null`). `optional` marks a kind its caller may
 * run unadmitted (`DirectOpOptions.admitted`).
 */
type OpAdmission =
  | { pool: "cpu"; work: HolderWork; optional?: true }
  | { pool: "e2e"; optional?: undefined }
  | { pool: "none"; why: string; optional?: undefined };

/**
 * Which pool each kind's grant comes from. A `Record` over every kind, so a
 * new kind states its admission rather than inheriting one.
 *
 * A plain `./equin run` script (`script`) is the one OPTIONAL kind: every run
 * writes its marker and op-log record — so the Ops views show it and the
 * machine-usage sampler charges its process tree to `agent ops` — but it
 * waits on and holds a share only when its caller says it is heavy (the run
 * command, from that script's own measured peaks). A one-off script must not
 * queue behind builds, and its weight is not known before it has run once.
 */
const OP_POOL = {
  build: { pool: "cpu", work: "build" },
  push: { pool: "cpu", work: "push" },
  check: { pool: "cpu", work: "check" },
  test: { pool: "cpu", work: "test" },
  e2e: { pool: "e2e" },
  script: { pool: "cpu", work: "script", optional: true },
  project: { pool: "cpu", work: "project" },
  upgrade: {
    pool: "none",
    why: "an orchestrator: every check, test and build it spawns is an op of its own that takes its own grant — one held here would be held idle for hours, and its children would queue behind it",
  },
} as const satisfies Record<OpKind, OpAdmission>;

/**
 * What a direct op's body is handed: the grant it runs under — or, for a kind
 * whose admission is optional, `null` when it runs unadmitted: it holds no
 * slots, so there is nothing to spend and nothing to hand a child (a
 * `./equin check` it spawns acquires its own grant).
 */
export type OpGrant<K extends OpKind> = (typeof OP_POOL)[K] extends {
  pool: "none";
}
  ? null
  : (typeof OP_POOL)[K] extends {
        optional: true;
      }
    ? Grant | null
    : Grant;

function admissionFor(kind: OpKind): OpAdmission {
  return OP_POOL[kind];
}

/**
 * `in flight: build att-… (12m), test att-… (3m); 2 more queued` — the ops on
 * `pool` other than this one, from the folded op log. A HOLDER is an open op
 * past `granted` that is not itself parked on a host grant; that is an
 * approximation (a build's `granted` is its build lock, and it takes `cpu`
 * units per stage), which is why the line says "in flight", not "held by".
 */
function describeQueueFromOpLog(pool: GrantPool, selfOpId: string): string {
  const now = clockStampNow();
  const holders: string[] = [];
  let queued = 0;
  for (const st of readOpStates().values()) {
    const id = st.identity;
    if (st.opId === selfOpId || st.closedBy !== null || !id) continue;
    // An optional kind is left out: its op record does not say whether that
    // run holds a share, and most do not (a dev server, a one-off script).
    const admission = admissionFor(id.kind);
    if (admission.pool !== pool || admission.optional) continue;
    const who = `${id.kind} ${id.opSlug ?? "?"}`;
    if (st.openWait?.kind === "host-grant") queued++;
    else if (st.grantedAt !== null) {
      // awake: a nap since the grant is not time held.
      const held = awakeBetween(
        stampOfWallInstant(Date.parse(st.grantedAt), now),
        now,
      );
      const mins = Math.round(held.awakeMs / 60_000);
      holders.push(`${who} (${mins}m)`);
    }
  }
  const shown = holders.slice(0, 6).join(", ");
  const more = holders.length > 6 ? ` and ${holders.length - 6} more` : "";
  const ahead = queued > 0 ? `; ${queued} other(s) queued` : "";
  return holders.length > 0 || queued > 0
    ? `in flight: ${shown || "none recorded"}${more}${ahead}`
    : "no holder recorded in the op log";
}

/**
 * The seams a test injects. Every one defaults to the real thing; nothing here
 * is a mock in production. The shape follows `ValveDeps` in admission-valve.ts.
 */
export interface DirectOpDeps {
  inheritedGrant: () => Grant | undefined;
  withHostGrant: CpuGrantAcquire;
  /** The `e2e` pool's grant — what an `e2e` op acquires instead of `cpu`. */
  withE2eGrant: E2eGrantAcquire;
  /**
   * What this op is queued behind, for the line printed when its grant wait
   * starts: the other ops in flight on the same pool. Read from the op log.
   */
  describeQueue: (pool: GrantPool, selfOpId: string) => string;
  identity: () => Promise<{ slug: Namespace; branch: string }>;
  /**
   * Whether this op is human-blocking (the `interactive` lane). A direct op
   * derives it from its checkout — the main checkout, not opportunistic; a
   * foreign op (`withForeignOp`) is told by its caller.
   */
  isInteractiveOrigin: (slug: Namespace, opportunistic: boolean) => boolean;
  /**
   * The admission priority a top-level op acquires at — `low` for a checkout
   * whose task is on the sidequest track (see ./priority.ts). Asked only when
   * the op actually acquires: a nested op or a single-flight joiner never does.
   */
  priority: (kind: OpKind, isMainCheckout: boolean) => Promise<Priority>;
  /**
   * Whoever started this op marked it opportunistic — it runs only because the
   * host is idle and must yield to any other work (`EQUIN_OP_OPPORTUNISTIC`).
   */
  opportunistic: () => boolean;
  checkBroadcasts: (kind: OpKind) => Promise<void>;
  reportInterruptedPredecessor: (slug: Namespace) => void;
  publishLane: (isInteractiveOrigin: boolean) => void;
  createOpProfiler: typeof createOpProfiler;
  markWorktreeOpStart: typeof markWorktreeOpStart;
  /** Register an exit-time cleanup (`process.on("exit", …)`). */
  onExit: (fn: () => void) => void;
  installFatalSignalExit: (opId: string, slug: Namespace) => Promise<void>;
  /**
   * Make this op process the kernel's first OOM victim (spawn-priority's
   * `preferOomKill`). Only a top-level op calls it; a nested one inherited the
   * value from its parent at fork.
   */
  preferOomKill: () => Promise<void>;
  singleFlight: typeof singleFlight;
  tryLead: typeof tryLead;
  /** The progress line a joiner prints. */
  log: (line: string) => void;
}

// This worktree's identity: the op-marker slug (this checkout's namespace,
// matching what `build` / `push` write — see worktree-op.ts) and the branch the
// op record carries. `getWorktreeRoot()` is the shared, process-memoized
// git-root helper (one spawn regardless of caller count); the branch is one
// more `git rev-parse`. Moved here verbatim from the check command, which was
// the one direct op until test and e2e joined it.
async function getWorktreeIdentity(): Promise<{
  slug: Namespace;
  branch: string;
}> {
  const root = await getWorktreeRoot();
  const branchResult = await spawnCaptured(
    ["git", "rev-parse", "--abbrev-ref", "HEAD"],
    // Wedge-breaker for a metadata-only git read; the op body this precedes is
    // the genuinely long-running part, and it is the one marked `unbounded`.
    { timeoutMs: 60_000 },
  );
  const branch = branchResult.stdout.trim();
  if (branchResult.exitCode !== 0 || !branch) {
    console.error(
      `Could not determine the current branch (git rev-parse said: ${branchResult.stdout.trim()})`,
    );
    process.exit(1);
  }
  // A direct op runs against the main composition only — same reading as
  // `build`, where the checkout is the variable half of the pair, which is what
  // `checkoutNamespace` names (acted as, so the namespace records this checkout).
  return { slug: await actAsCheckoutNamespace(root), branch };
}

const realDeps: DirectOpDeps = {
  inheritedGrant,
  withHostGrant,
  withE2eGrant,
  describeQueue: describeQueueFromOpLog,
  identity: getWorktreeIdentity,
  isInteractiveOrigin: (slug, opportunistic) =>
    slug === MAIN_WORKTREE_NAME && !opportunistic,
  priority: async (kind, isMainCheckout) =>
    opPriority(await getWorktreeRoot(), kind, isMainCheckout),
  opportunistic: () => readEnv("OP_OPPORTUNISTIC") === "1",
  checkBroadcasts,
  reportInterruptedPredecessor: reportInterruptedPredecessorSync,
  publishLane,
  createOpProfiler,
  markWorktreeOpStart,
  onExit: (fn) => process.on("exit", fn),
  // The tap arms here, and its sink is a direct op's ONLY record of a death: a
  // direct op owns no deploy receipt, so without the line an externally-killed
  // check/test leaves nothing behind but a cleared marker. The signal→exit-code
  // map is shared with `build` and `push`; see ./fatal-signals.ts.
  installFatalSignalExit: async (opId, slug) =>
    installFatalSignalExit(await signalOriginTap({ opId, worktree: slug })),
  preferOomKill: async () => {
    await preferOomKill();
  },
  singleFlight,
  tryLead,
  log: (line) => console.log(line),
};

/**
 * Run `body` as a direct op of `kind`.
 *
 * Sequence, on the top-level path: broadcasts → identity → interrupted
 * predecessor → lane → locked liveness marker → profiler `requested` + exit
 * handler + fatal-signal exit → host grant (its queue recorded as a
 * `host-grant` wait) → profiler `granted` → `body` → profiler `completed` →
 * marker released. The marker is published BEFORE `requested` and released
 * AFTER `completed` is appended, on every graceful exit — the `finally` below,
 * and the exit handler for a `process.exit` inside `body` — so a reader never
 * sees an op in the log with no marker unless its process really died. A
 * SIGKILL drops the marker's flock with the process, and the op-store
 * reconciler closes the op as interrupted.
 *
 * On the NESTED path (a parent's grant in the environment) only the lane is
 * published — not-clobbered, so the parent's classification wins — and `body`
 * runs on the inherited grant with `ctx.nested === true` and no profiler.
 *
 * With `opts.flight`, the grant step is wrapped in a single-flight on the
 * key: an identical request already in flight is JOINED (an `in-flight` wait,
 * no grant, the leader's outcome via `flight.adopt`) — see `DirectOpFlight`.
 *
 * `body` returns the outcome to stamp on the terminal record, and it owns the
 * process exit code: this primitive never calls `process.exit`. A `body` that
 * throws stamps no outcome; the exit handler's `write()` lands it as `error`,
 * which is the truth about it.
 */
export async function withDirectOp<K extends OpKind>(
  kind: K,
  opts: DirectOpOptions<K>,
  body: (
    grant: OpGrant<K>,
    ctx: DirectOpContext<K>,
  ) => Promise<OutcomeByKind[K]>,
  deps: DirectOpDeps = realDeps,
): Promise<OutcomeByKind[K]> {
  // NESTING, resolved before anything acts on it. A parent op hands this child
  // its host CPU grant in the environment; we spend those units WITHOUT
  // acquiring host-wide again — no double-acquire, no deadlock. Its presence is
  // also the single answer to "did a parent already do this?", which every
  // gate below reads. "This op has a marker of its own" and "this op contends
  // for a grant of its own" are one fact, not two.
  const inherited = deps.inheritedGrant();
  const nested = inherited !== undefined;

  // The parent printed the same banner before it spawned us, and a nested op
  // re-printing it is pure noise.
  if (!nested) await deps.checkBroadcasts(kind);

  const { slug, branch } = await deps.identity();

  // An interrupted build prints no verdict and sets no exit code its caller
  // can see, so the next op is where it surfaces. Direct ops are very often
  // run to validate what a build just deployed. Gated for the same reason as
  // the banner: the parent already announced its predecessor.
  if (!nested) deps.reportInterruptedPredecessor(slug);

  // A direct op on the main worktree is human-blocking (interactive), any other
  // is background. `publishLane` not-clobbers: a parent op's grant share (`share.env()`)
  // always sets EQUIN_LANE, so a nested op reads the parent's
  // classification here rather than reclassifying off its own branch — that
  // is how a push-nested check keeps `interactive` even on an agent branch.
  // Left UNCONDITIONAL; a `!nested` gate would be a second rule saying the
  // same thing. See ./lane.ts.
  //
  // An OPPORTUNISTIC op (it runs only because the host is idle: the idle test
  // batch, started on main) is never interactive, whatever checkout it runs
  // in — nobody waits on it, and it must yield to anyone who does: background
  // lane, low priority (below).
  const opportunistic = !nested && deps.opportunistic();
  const isInteractiveOrigin = deps.isInteractiveOrigin(slug, opportunistic);
  const lane: Lane = isInteractiveOrigin ? "interactive" : "background";
  deps.publishLane(isInteractiveOrigin);

  const opId = opts.opId ?? crypto.randomUUID();

  const profiler = nested
    ? undefined
    : deps.createOpProfiler(kind, {
        opId,
        branch,
        opSlug: slug,
        lane,
        opportunistic,
        subject: opts.subject,
      });

  // The marker first, THEN `requested`: an op in the log with no locked marker
  // is one the reconciler closes as interrupted. The terminal is appended
  // before the release for the same reason (see `finish`).
  const marker = nested
    ? undefined
    : deps.markWorktreeOpStart(slug, kind, opId, { opportunistic });
  // The terminal record then the release, on every graceful exit — including a
  // `process.exit(1)` inside `body`, which skips the `finally`. Idempotent (both
  // halves are), and an outcome already stamped by `complete()` wins; a path
  // that exits without one lands as "error", which is the truth about it.
  const finish = (): void => {
    profiler?.write();
    marker?.release();
  };
  if (!nested) {
    profiler?.markRequested();
    deps.onExit(finish);
    // Catchable fatal signals → graceful exit so the exit handler above runs
    // (the wrapper's orphan SIGTERM tears this worker down cleanly). SIGKILL is
    // uncatchable; the kernel drops the marker's flock with the process.
    await deps.installFatalSignalExit(opId, slug);
    // A check, test or script run is tooling: out of memory, the kernel kills
    // it before the gateway, Postgres or a backend.
    await deps.preferOomKill();
  }

  // The pool records this wait in the op log itself (packages/wait-record).
  // These lines make it visible to whoever ran the command: before them a
  // run queued for 30 min printed nothing, so an agent could not tell a queue
  // from a hang.
  const grantHooks = (
    pool: GrantPool,
    log: (line: string) => void = deps.log,
  ): GrantHooks => {
    let waited = false;
    let window: string | undefined;
    return {
      onAdmissionWindow: (text) => {
        window = text;
      },
      onWaitStart: () => {
        waited = true;
        log(
          `Waiting for a host ${pool} slot (every slot open to this ${kind} is taken — ${deps.describeQueue(pool, opId)}${window ? `; ${window}` : ""}). This is a queue, not a hang; the ${kind} starts as soon as a slot frees.`,
        );
      },
      onPromoted: () => {
        log(
          `This ${kind} has waited ${Math.round(LOW_PRIORITY_MAX_WAIT_MS / 60_000)} min at low priority — it now competes with main-track ops for the next host ${pool} slot.`,
        );
      },
      onAcquired: (waitMs) => {
        if (waited)
          log(
            `Got a host ${pool} slot after ${Math.round(waitMs / 1000)}s — starting the ${kind}.`,
          );
      },
    };
  };
  const priorityOf = async (as: OpKind): Promise<Priority> =>
    opportunistic ? "low" : await deps.priority(as, isInteractiveOrigin);
  /** What holds an `e2e` slot, in the words a waiter behind it is shown. */
  const e2eHolder = `${kind} ${opts.subject ?? "(unnamed)"} (${slug})`;
  let holdsCpu = false;

  // What the body said its failure was (`markKilled`), shared with joiners.
  let killedBy: string | null = null;
  const ctx: DirectOpContext<K> = {
    slug,
    branch,
    lane,
    opId,
    nested,
    profiler,
    opportunistic,
    markKilled: (signal) => {
      killedBy = signal;
    },
    withBrowserSlot: async (fn, signal) => {
      if (nested || holdsCpu)
        throw new Error(
          `withDirectOp(${kind}): this op runs on a cpu share, which admits its browser too — waiting for an e2e slot while holding it can deadlock`,
        );
      await deps.withE2eGrant(
        {
          lane,
          use: "script",
          priority: await priorityOf("e2e"),
          max: 1,
          holder: e2eHolder,
          hooks: {
            ...grantHooks("e2e", (line) => console.error(line)),
            signal,
          },
        },
        fn,
      );
    },
  };

  try {
    const admission = admissionFor(kind);
    const runUnder = async (grant: Grant | null): Promise<OutcomeByKind[K]> => {
      // The grant is now held (or, for an unadmitted kind, there is none to
      // wait for). The host grant IS a direct op's entry ticket: it does no
      // further waiting after this point.
      profiler?.markGranted();
      // `grant` is null only for an optional kind run unadmitted, which is
      // what `OpGrant<K>` spells; tsc cannot follow that through the generic.
      const outcome = await body(grant as OpGrant<K>, ctx);
      profiler?.complete(outcome);
      return outcome;
    };
    const run = async (): Promise<OutcomeByKind[K]> => {
      if (opts.admitted === false) {
        if (!admission.optional)
          throw new Error(
            `withDirectOp(${kind}): a ${kind} is always admitted — only a kind whose admission is optional may run with \`admitted: false\``,
          );
        // Recorded, not admitted: no slot to wait for, none to hold.
        return await runUnder(null);
      }
      // A kind that is never admitted (`pool: "none"`): recorded only.
      if (admission.pool === "none") return await runUnder(null);
      if (inherited) return await runUnder(inherited);
      const priority = await priorityOf(kind);
      holdsCpu = admission.pool === "cpu";
      const acquireOpts = {
        lane,
        priority,
        max: opts.max,
        hooks: grantHooks(admission.pool),
      };
      return admission.pool === "e2e"
        ? await deps.withE2eGrant(
            {
              ...acquireOpts,
              use: "script",
              holder: e2eHolder,
            },
            runUnder,
          )
        : await deps.withHostGrant(
            {
              ...acquireOpts,
              work: admission.work,
              ...(opts.weightBytes === undefined
                ? {}
                : { weightBytes: opts.weightBytes }),
              // A rigid share exists only in the background lane at normal
              // priority (host-semaphore refuses any other): elsewhere the
              // acquire is elastic.
              ...(opts.rigid && lane === "background" && priority === "normal"
                ? { min: opts.max }
                : {}),
            },
            runUnder,
          );
    };
    const { flight } = opts;
    if (!flight) return await run();

    const flightOpts = {
      dir: worktreeArtifacts.opFlights(slug),
      key: `${kind}\n${flight.key}`,
      run: kind,
      id: opId,
    };
    // The leader's side: run, then hand the verdict to whoever joined. Only a
    // verdict about the work is shared; `error` is not one.
    const lead = async (
      publish: (v: SharedVerdict) => void,
    ): Promise<OutcomeByKind[K]> => {
      const outcome = await run();
      if (isSharedOutcome(outcome))
        publish(
          outcome === "failed" && killedBy !== null
            ? { outcome, killedBy }
            : { outcome },
        );
      return outcome;
    };

    if (inherited) {
      const led = await deps.tryLead(flightOpts, lead);
      if (led.role === "led") return led.result;
      deps.log(
        `An identical ${kind} is already running in this worktree — running anyway: a nested ${kind} never waits on another run (it may be queued behind this op's own parent's grant).`,
      );
      return await run();
    }

    const result = await deps.singleFlight(
      {
        ...flightOpts,
        schema: SharedVerdictSchema,
        // Only `success` / `failed` are ever published, and both are verdicts.
        adoptable: () => true,
        onJoin: (leader) => {
          deps.log(
            `An identical ${kind} is already running in this worktree (${leader ? `${leader.id}, started ${ago(leader.startedAt)}` : "starting"}) — waiting for its verdict instead of running again.`,
          );
        },
      },
      lead,
    );
    if (result.role === "led") return result.result;

    const outcome = flight.adopt(
      {
        outcome: result.verdict.outcome,
        killedBy:
          result.verdict.outcome === "failed"
            ? (result.verdict.killedBy ?? null)
            : null,
        leader: result.leader,
      },
      ctx,
    );
    profiler?.complete(outcome);
    return outcome;
  } finally {
    finish();
  }
}

/** Who a foreign op runs for: what `withDirectOp` derives from its own checkout. */
export interface ForeignOpIdentity {
  /**
   * The op-marker slug: a namespace-shaped name for a checkout that is NOT an
   * equin checkout (`repo-<project>-<attempt | main>`). Its markers live under
   * `~/.equin/worktrees/<opSlug>/ops/`; nothing is written in the foreign
   * checkout itself.
   */
  opSlug: Namespace;
  /** The branch the op record carries (the foreign checkout's). */
  branch: string;
  /** Who waits: `interactive` for a person, `background` for an agent's run. */
  lane: Lane;
  /** The admission priority (the task track's: `low` for a sidequest). */
  priority: Priority;
}

/**
 * Run `body` as an op of `kind` for a checkout that is NOT this process's own
 * equin checkout — a registered external project's command, run by
 * `./equin project-exec` from equin's checkout. The same lifecycle as
 * {@link withDirectOp} (marker, op-log record, fatal-signal exit, host grant),
 * with the identity, lane and priority the caller states instead of derived
 * from equin's git root: no broadcast banner and no interrupted-predecessor
 * warning (both are about an equin checkout's builds).
 */
export async function withForeignOp<K extends OpKind>(
  kind: K,
  identity: ForeignOpIdentity,
  opts: DirectOpOptions<K>,
  body: (
    grant: OpGrant<K>,
    ctx: DirectOpContext<K>,
  ) => Promise<OutcomeByKind[K]>,
): Promise<OutcomeByKind[K]> {
  return await withDirectOp(kind, opts, body, foreignOpDeps(identity));
}

/** The real deps with a foreign op's identity, lane and priority. */
export function foreignOpDeps(
  identity: ForeignOpIdentity,
  base: DirectOpDeps = realDeps,
): DirectOpDeps {
  return {
    ...base,
    identity: async () => ({ slug: identity.opSlug, branch: identity.branch }),
    isInteractiveOrigin: () => identity.lane === "interactive",
    priority: async () => identity.priority,
    // Nothing is EQUIN_OP_OPPORTUNISTIC about a project's run.
    opportunistic: () => false,
    checkBroadcasts: async () => {},
    reportInterruptedPredecessor: () => {},
  };
}

/** `12s ago` — how long ago an epoch-ms instant was. */
function ago(epochMs: number): string {
  return `${Math.max(0, Math.round((wallNow("human-time") - epochMs) / 1000))}s ago`;
}
