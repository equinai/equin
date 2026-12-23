import type { SleepNow } from "@plugins/infra/plugins/host/plugins/machine-sleep/core";
import type { OpKind } from "@plugins/infra/plugins/worktree/core";
import { isTerminalState, resolve } from "./fold";
import {
  intersect,
  length,
  overlap,
  sleepSpan,
  subtract,
  union,
  waitSpan,
  wallSpanOf,
  type Span,
} from "./spans";
import type { OpFoldState, WaitKind } from "./types";

// Phases: what a person calls the parts of an op ("Rebase", "Checks"). They
// are DERIVED from the steps and waits an op records, never recorded, so an op
// stored before a phase existed has it too, and renaming one rewrites nothing.

interface OpPhaseDef {
  id: string;
  label: string;
  /**
   * The steps that belong to it. A step is matched on its GROUP: its name up
   * to the first `/` (`build:codegen/pluginDocs` → `build:codegen`).
   */
  steps: readonly string[];
  /**
   * The waits that belong to it when no step was under way. A phase with waits
   * is a WAIT phase: its time is time spent waiting.
   */
  waits: readonly WaitKind[];
}

/**
 * Every phase of every kind, in order. An empty list: the kind has no phases (it shows its
 * count instead). THE list of step names too: `OpStepName` is read off it, so
 * a writer's step that belongs to no phase does not compile.
 *
 * A build names its steps `<span phase>/<span id>` (`buildStepName`), where the
 * span phase is the one its profile spans already carry. `BuildSpanPhase` is
 * this table's build steps, so the mapping is total: a new span phase must be
 * given its phase here before a build can use it.
 */
export const OP_PHASES = {
  push: [
    {
      id: "prepare",
      label: "Prepare",
      steps: ["boot", "commit", "normalize-inherited"],
      waits: [],
    },
    {
      id: "wait",
      label: "Wait",
      steps: [],
      waits: ["push-mutex", "host-grant"],
    },
    {
      id: "rebase",
      label: "Rebase",
      steps: [
        "fetch",
        "ff-main",
        "rebase",
        "one-commit",
        "land-boot",
        "normalize",
      ],
      waits: [],
    },
    { id: "checks", label: "Checks", steps: ["checks"], waits: [] },
    {
      id: "publish",
      label: "Publish",
      steps: ["push-branch", "push-main", "ff-merge"],
      waits: [],
    },
  ],
  build: [
    {
      id: "wait",
      label: "Wait",
      steps: ["build:queue"],
      waits: ["build-lock", "host-grant", "duress-valve"],
    },
    {
      id: "generate",
      label: "Generate",
      steps: [
        "build:preflight",
        "build:setup",
        "build:codegen",
        "build:database",
      ],
      waits: [],
    },
    {
      id: "check",
      label: "Check",
      steps: ["build:validation", "build:checks"],
      waits: [],
    },
    { id: "bundle", label: "Bundle", steps: ["build:frontend"], waits: [] },
    { id: "deploy", label: "Deploy", steps: ["build:deploy"], waits: [] },
  ],
  check: [],
  test: [],
  e2e: [],
  script: [],
  project: [],
  upgrade: [],
} as const satisfies Record<OpKind, readonly OpPhaseDef[]>;

/** Every phase id of `K` (of any kind, by default). */
export type OpPhaseId<K extends OpKind = OpKind> =
  (typeof OP_PHASES)[K][number]["id"];

type StepGroup<K extends OpKind> =
  (typeof OP_PHASES)[K][number]["steps"][number];

/** The phase a build's profile span carries. */
export type BuildSpanPhase = StepGroup<"build">;

/** The step names a `K` writer may record; any name for a kind without phases. */
export type OpStepName<K extends OpKind> = K extends "build"
  ? `${BuildSpanPhase}/${string}`
  : [StepGroup<K>] extends [never]
    ? string
    : StepGroup<K>;

/** The step a build records for one of its profile spans. */
export function buildStepName(
  phase: BuildSpanPhase,
  spanId: string,
): OpStepName<"build"> {
  return `${phase}/${spanId}`;
}

/** Whether ops of this kind have phases (else they show a count, or nothing). */
export function hasPhases(kind: OpKind): boolean {
  return OP_PHASES[kind].length > 0;
}

/**
 * - `done`: it ran and nothing of it is under way.
 * - `running`: one of its steps is under way (or was the last to be, between
 *   two steps).
 * - `waiting`: the op is parked in a wait there.
 * - `upcoming`: nothing recorded yet.
 * - `skipped`: nothing recorded, and the op ended or is already past it.
 */
export type OpPhaseState =
  "done" | "running" | "waiting" | "upcoming" | "skipped";

export interface OpPhase {
  id: OpPhaseId;
  label: string;
  state: OpPhaseState;
  /**
   * The phase the op is in: the furthest one with a step under way. At most
   * one; none on a closed op, nor when nothing recorded says where a live one
   * is (an older CLI, which writes its steps only at the end). A build's
   * phases overlap, so another may be `running` without being it.
   */
  current: boolean;
  /**
   * Time in the phase, machine sleep excluded, waits in the middle of it
   * included. Overlapping phases both count a shared stretch, and time no
   * step or wait explains is in none: these do not sum to the op's total.
   */
  elapsedMs: number;
  /**
   * What the phase is judged on against its usual duration: `elapsedMs` minus
   * the waits in the middle of it — for a wait phase, all of it.
   */
  ownMs: number;
}

/**
 * The step a wait is recorded as when the log has no `WaitKind` for it, or when
 * another wait is open: `waiting/build lock`. No phase lists the group, so it
 * moves none. A new `WaitKind` would break older readers, which look their
 * kinds up in a table of their own.
 */
export const waitingStepName = (words: string): string =>
  `${WAITING_GROUP}/${words}`;

/**
 * A check that holds up the pass an op runs in a child process, beside the step
 * that is the whole pass: `check/type-check`. In no phase, like a wait.
 */
export const checkStepName = (checkId: string): string =>
  `${CHECK_GROUP}/${checkId}`;

/**
 * Whether a step is a detail of another: a recorded wait, or one check of a
 * pass. It overlaps the step it is inside, so a sum over an op's steps leaves
 * these out.
 */
export const isDetailStep = (name: string): boolean =>
  name.includes("/") && DETAIL_GROUPS.includes(stepGroup(name));

const WAITING_GROUP = "waiting";
const CHECK_GROUP = "check";
const DETAIL_GROUPS: readonly string[] = [WAITING_GROUP, CHECK_GROUP];

const stepGroup = (name: string): string => {
  const slash = name.indexOf("/");
  return slash === -1 ? name : name.slice(0, slash);
};

/**
 * The op's phases at `now`, in order, each with its state and time; `[]` for a
 * kind without phases or a headless op. Works on a live state and on a closed
 * one (whose times no longer depend on `now` / `sleepNow`).
 *
 * A step or wait whose name no phase lists (a newer writer's) counts in none.
 */
export function phasesOf(
  s: OpFoldState,
  now: number,
  sleepNow: SleepNow,
): OpPhase[] {
  if (s.identity === null) return [];
  const defs: readonly (OpPhaseDef & { id: OpPhaseId })[] =
    OP_PHASES[s.identity.kind];
  if (defs.length === 0) return [];

  const closed = isTerminalState(s);
  const at = resolve(s, now, sleepNow);
  // Not clipped to the op's length: a killed op has none (0), yet has phases.
  const asleep = union((closed ? s.sleeps : at.sleeps).map(sleepSpan));
  const awake = (spans: readonly Span[]): number =>
    length(spans) - overlap(spans, asleep);

  const phaseOfStep = (name: string): number =>
    defs.findIndex((d) => d.steps.includes(stepGroup(name)));
  const phaseOfWait = (kind: WaitKind): number =>
    defs.findIndex((d) => d.waits.includes(kind));

  // Each phase's steps on the wall axis. A step from a writer without `atMs`
  // has a length but no reliable place, so it only adds its (awake) length.
  const placed: Span[][] = defs.map(() => []);
  const unplacedMs = defs.map(() => 0);
  const seen = defs.map(() => false);
  for (const step of at.steps) {
    const i = phaseOfStep(step.name);
    if (i === -1) continue;
    seen[i] = true;
    if (step.atMs === undefined) unplacedMs[i]! += step.durationMs;
    else placed[i]!.push(wallSpanOf(step.atMs, step.durationMs, asleep));
  }
  const stepSpans = placed.map((spans) => union(spans));

  // Each instant waited belongs to ONE phase: the furthest whose step was
  // under way, else the wait phase of its kind.
  let waited = union(at.waits.map(waitSpan));
  const waitedInside = defs.map((): Span[] => []);
  for (let i = defs.length - 1; i >= 0; i--) {
    waitedInside[i] = intersect(waited, stepSpans[i]!);
    waited = subtract(waited, stepSpans[i]!);
  }
  const waitSpans: Span[][] = defs.map(() => []);
  for (const wait of at.waits) {
    const i = phaseOfWait(wait.kind);
    if (i === -1) continue;
    seen[i] = true;
    waitSpans[i]!.push(...intersect([waitSpan(wait)], waited));
  }

  const open = new Set(s.openSteps.map((o) => phaseOfStep(o.name)));
  open.delete(-1);
  const current = closed ? -1 : currentPhase(s, open, seen, phaseOfWait);
  const reached = Math.max(current, seen.lastIndexOf(true));

  const stateOf = (i: number): OpPhaseState => {
    const waits = defs[i]!.waits.length > 0;
    if (i === current)
      return waits || s.openWait !== null ? "waiting" : "running";
    if (!closed && open.has(i)) return waits ? "waiting" : "running";
    if (seen[i]) return "done";
    return closed || i < reached ? "skipped" : "upcoming";
  };

  return defs.map((def, i) => {
    const elapsedMs =
      awake(union([...stepSpans[i]!, ...waitSpans[i]!])) + unplacedMs[i]!;
    return {
      id: def.id,
      label: def.label,
      state: stateOf(i),
      current: i === current,
      elapsedMs,
      ownMs:
        def.waits.length > 0 ? elapsedMs : elapsedMs - awake(waitedInside[i]!),
    };
  });
}

/** The index of the phase a live op is in, or -1 when nothing recorded says. */
function currentPhase(
  s: OpFoldState,
  open: ReadonlySet<number>,
  seen: readonly boolean[],
  phaseOfWait: (kind: WaitKind) => number,
): number {
  if (open.size > 0) return Math.max(...open);
  if (s.openWait !== null) return phaseOfWait(s.openWait.kind);
  // Between two steps: still in the furthest phase reached — unless that is a
  // wait phase, whose wait is over. What comes next has not said so yet.
  const last = seen.lastIndexOf(true);
  if (last === -1) return -1;
  const defs: readonly OpPhaseDef[] = OP_PHASES[s.identity!.kind];
  return defs[last]!.waits.length > 0 ? -1 : last;
}
