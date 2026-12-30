import {
  WAIT_KINDS,
  compareInLine,
  hasPhases,
  linePosition,
  linePositionText,
  opOwner,
  ordinal,
  phasesOf,
  waitersAhead,
  type OpLiveTimes,
  type OpPhase,
  type OpPhaseId,
} from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import {
  opRowToFoldState,
  usualPhaseMs,
  usualTotalMs,
  type OpRow,
  type UsualDurations,
} from "@plugins/debug/plugins/profiling/plugins/op-log/plugins/op-store/core";
import type { SleepNow } from "@plugins/infra/plugins/host/plugins/machine-sleep/core";
import type { RunningJob } from "@plugins/infra/plugins/jobs/plugins/supervised-job/plugins/running/core";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";
import type { OpKind } from "@plugins/infra/plugins/worktree/core";
import {
  ACTIVITY_GROUPS,
  type ActivityGroup,
  type ActivityRow,
  type ActivityState,
  type BarPiece,
  type Step,
  type TimeTone,
} from "../../core";
import { opSlugOf, timesOf } from "./op-lines";

// The panel's pure half: which group an activity sits in, in what order, what
// it is called, its bar and its times, when it is slow, and what the
// conversation's own op says at the top. Everything here is a function
// of the live rows and a clock.

/** The clocks everything is measured at. */
export interface Clocks {
  now: number;
  sleepNow: SleepNow;
}

/** A script shows once it has run this long: most end before anyone reads them. */
export const SCRIPT_SHOWN_AFTER_MS = 10_000;

/** A phase is never called slow before this long, however short it usually is. */
const SLOW_FLOOR_MS = 60_000;
const SLOW_FACTOR = 3;

/** Under a second is not worth a line of its own. */
const WORTH_SAYING_MS = 1_000;

/** What a full bar stands for at least: short work must look short. */
const SCALE_FLOOR_MS = 120_000;

/** Who runs what no agent asked for. */
const BACKGROUND_DETAIL = "Run by equin, not by an agent";

/**
 * How each kind of op reads here: `noun` names one whose conversation is not
 * known ("Build in att-…"), `doing` / `waiting` are its headline,
 * `unit` what its count counts.
 */
const KIND_WORDS: Record<
  OpKind,
  { noun: string; doing: string; waiting: string; unit: string }
> = {
  push: {
    noun: "Push",
    doing: "Pushing",
    waiting: "Waiting to push",
    unit: "checks",
  },
  build: {
    noun: "Build",
    doing: "Building",
    waiting: "Waiting to build",
    unit: "checks",
  },
  check: {
    noun: "Check",
    doing: "Checking",
    waiting: "Waiting to check",
    unit: "checks",
  },
  test: {
    noun: "Test run",
    doing: "Testing",
    waiting: "Waiting to test",
    unit: "test files",
  },
  e2e: {
    noun: "Browser run",
    doing: "Browser run",
    waiting: "Waiting to run",
    unit: "steps",
  },
  script: {
    noun: "Script",
    doing: "Running",
    waiting: "Waiting to run",
    unit: "steps",
  },
  project: {
    noun: "Project command",
    doing: "Running",
    waiting: "Waiting to run",
    unit: "steps",
  },
  upgrade: {
    noun: "Dependency upgrade",
    doing: "Upgrading",
    waiting: "Waiting to upgrade",
    unit: "steps",
  },
};

// ── one op ──────────────────────────────────────────────────────────────────

/** An op with everything derived from it once per tick. */
interface OpReading {
  row: OpRow;
  times: OpLiveTimes;
  /**
   * Its phases, or `null` when it shows none: its kind has none, or it runs
   * without having recorded a single step (an older CLI writes them only at
   * the end), so where it is cannot be said.
   */
  phases: OpPhase[] | null;
  /** The phase it is in; `null` when nothing recorded says. */
  current: OpPhase | null;
  /** The usual length of `current`, when `current` is far past it. */
  slowAgainstMs: number | null;
}

function readOp(
  row: OpRow,
  usual: UsualDurations | null,
  { now, sleepNow }: Clocks,
): OpReading {
  const says =
    row.openWait !== null || row.steps.length > 0 || row.openSteps.length > 0;
  const phases =
    hasPhases(row.kind) && says
      ? phasesOf(opRowToFoldState(row), now, sleepNow)
      : null;
  const current = phases?.find((p) => p.current) ?? null;
  return {
    row,
    times: timesOf(row, now, sleepNow),
    phases,
    current,
    slowAgainstMs:
      current !== null && current.state === "running"
        ? slowAgainst(current.ownMs, phaseUsual(usual, row.kind, current.id))
        : null,
  };
}

const phaseUsual = (
  usual: UsualDurations | null,
  kind: OpKind,
  id: OpPhaseId,
): number | null => (usual === null ? null : usualPhaseMs(usual, kind, id));

/**
 * The usual length a phase is far past, or `null` while it is not: more than a
 * minute AND more than three times its usual. A phase whose usual is not known
 * is never slow.
 */
export function slowAgainst(
  ownMs: number,
  usualMs: number | null,
): number | null {
  if (usualMs === null) return null;
  return ownMs > Math.max(SLOW_FLOOR_MS, SLOW_FACTOR * usualMs)
    ? usualMs
    : null;
}

/** The tone of a phase's own time. */
function phaseTone(phase: OpPhase, slow: boolean): TimeTone {
  switch (phase.state) {
    case "done":
    case "skipped":
      return "done";
    case "waiting":
      return "waiting";
    case "running":
      return slow && phase.current ? "slow" : "running";
    case "upcoming":
      return "upcoming";
  }
}

const stateOf = (row: OpRow): ActivityState =>
  row.openWait === null ? "running" : "waiting";

/** How long an op has done what it does now: all its work, or all its waits. */
const inStateMs = ({ row, times }: OpReading): number =>
  stateOf(row) === "running" ? times.workingMs : times.waitingMs;

/** The wait a running op has behind it; `null` while it waits, or for one too short to tell. */
const pastWaitOf = (op: OpReading): number | null =>
  stateOf(op.row) === "running" && op.times.waitingMs >= WORTH_SAYING_MS
    ? op.times.waitingMs
    : null;

/**
 * An op's time as it went: the work before its line, its waits, the work since.
 * One that waits has no work since, so all of it is before.
 */
function barOf(op: OpReading): BarPiece[] {
  const { row, times, phases, slowAgainstMs } = op;
  const { workingMs, waitingMs } = times;
  const runs = stateOf(row) === "running";
  const tone: TimeTone = !runs
    ? "done"
    : slowAgainstMs === null
      ? "running"
      : "slow";
  const line = phases?.findIndex((p) => p.id === "wait") ?? -1;
  const before = !runs
    ? workingMs
    : (phases ?? [])
        .slice(0, Math.max(0, line))
        .reduce((sum, p) => sum + p.ownMs, 0);
  const first = waitingMs > 0 ? Math.min(before, workingMs) : 0;
  return [
    { tone, ms: first },
    { tone: "waiting" as const, ms: waitingMs },
    { tone, ms: workingMs - first },
  ].filter((p) => p.ms > 0);
}

const countOf = ({ progress }: OpRow): string | null =>
  progress === null ? null : `${progress.done} of ${progress.total}`;

/** The wait an op is parked in, as a sentence with its place in that line. */
function waitSentence(row: OpRow, ops: readonly OpRow[]): string | null {
  const wait = row.openWait;
  if (wait === null) return null;
  const requeue = wait.cycle > 0 ? ` · requeue #${wait.cycle}` : "";
  return `${capitalised(WAIT_KINDS[wait.kind].sentence(wait.reason))}${requeue}${linePositionText(linePosition(row, ops))}`;
}

const capitalised = (s: string): string =>
  s.charAt(0).toUpperCase() + s.slice(1);

/**
 * What the current step says under its name: what it waits for, or how far it
 * got. `null` when nothing recorded says.
 */
function currentDetail(op: OpReading, ops: readonly OpRow[]): string | null {
  const { row } = op;
  if (row.openWait !== null)
    return pushesAhead(row, ops) ?? waitSentence(row, ops);
  if (op.phases === null) {
    const counted = countedOf(row);
    if (counted !== null) return counted;
  }
  if (row.subject !== null) return fileName(row.subject);
  return isBackground(row) ? BACKGROUND_DETAIL : null;
}

/** "29 of 41 checks". */
function countedOf(row: OpRow): string | null {
  const count = countOf(row);
  return count === null ? null : `${count} ${KIND_WORDS[row.kind].unit}`;
}

/**
 * The phase whose work a phased op counts. A build bundles while its checks
 * run, so it is not always the current one.
 */
const COUNTED_PHASE: ReadonlySet<OpPhaseId> = new Set(["checks", "check"]);

/**
 * Where an op that runs is, in a word and a count: "checks 29/41", "bundle",
 * or the count alone for a kind with no phases. `null` for one that waits (its
 * hourglass says it) and when nothing recorded says.
 */
function stepNow({ row, phases, current }: OpReading): string | null {
  if (row.openWait !== null) return null;
  const { progress } = row;
  const count = progress === null ? null : `${progress.done}/${progress.total}`;
  if (phases === null) return count;
  if (current === null) return null;
  const label = current.label.toLowerCase();
  return count !== null && COUNTED_PHASE.has(current.id)
    ? `${label} ${count}`
    : label;
}

const fileName = (path: string): string =>
  path.slice(path.lastIndexOf("/") + 1);

/** "Queued behind 2 pushes": the one landing and those ahead in the line. */
function pushesAhead(row: OpRow, ops: readonly OpRow[]): string | null {
  if (row.openWait?.kind !== "push-mutex") return null;
  const waiting = waitersAhead(row, ops);
  if (waiting === null) return null;
  const ahead = waiting + (landingPush(ops) === undefined ? 0 : 1);
  if (ahead === 0) return null;
  return ahead === 1
    ? "Queued behind another push"
    : `Queued behind ${ahead} pushes`;
}

/** The push that holds the queue. */
const landingPush = (ops: readonly OpRow[]): OpRow | undefined =>
  ops.find(
    (o) =>
      o.kind === "push" &&
      o.grantedAt !== null &&
      o.openWait?.kind !== "push-mutex",
  );

/**
 * The steps a row's tooltip lists: every phase, or — for an op without phases
 * — the wait and the run it had, the run named by what it does.
 */
function tooltipSteps(
  op: OpReading,
  ops: readonly OpRow[],
  usual: UsualDurations | null,
): Step[] {
  const steps = stepsOf(op, ops, usual);
  if (op.phases !== null) return steps;
  return steps
    .filter((s) => s.when === "current" || s.ms !== null)
    .map((s) =>
      s.id === "run" ? { ...s, label: KIND_WORDS[op.row.kind].doing } : s,
    );
}

/**
 * What an activity is called: its conversation's title, else what it is and
 * which script it runs, or where.
 */
function titleOf(
  row: OpRow,
  titleBySlug: Readonly<Record<string, string>>,
): string {
  const { noun } = KIND_WORDS[row.kind];
  if (row.opportunistic)
    return row.kind === "test"
      ? "Run main's tests while idle"
      : `${noun} while idle`;
  const slug = opSlugOf(row);
  const title = titleBySlug[slug];
  if (title !== undefined) return title;
  if (row.subject !== null)
    return `${noun}: ${fileName(row.subject).replace(/\.tsx?$/, "")}`;
  const onMain = slug === MAIN_WORKTREE_NAME;
  if (onMain && row.kind === "build") return "Build main";
  return `${noun} in ${onMain ? "main" : slug}`;
}

// ── the list ────────────────────────────────────────────────────────────────

export interface ActivityInput {
  /** Every op in flight on the machine. */
  ops: readonly OpRow[];
  /** The background jobs running now; `null` while that is not known. */
  jobs: readonly RunningJob[] | null;
  /** The usual durations; `null` while they are not known. */
  usual: UsualDurations | null;
  titleBySlug: Readonly<Record<string, string>>;
  /** The slug this conversation's ops are filed under. */
  selfSlug: string;
  clocks: Clocks;
}

/** The group each kind of op is listed in, when somebody asked for it. */
const KIND_GROUP: Record<OpKind, Exclude<ActivityGroup, "background">> = {
  push: "push",
  build: "build",
  check: "check",
  test: "test",
  e2e: "browser",
  script: "other",
  project: "other",
  upgrade: "other",
};

/**
 * What equin runs by itself: main's automatic build, a job's own run, the idle
 * tests. A push stays in its queue whoever made it: the line is one.
 */
const isBackground = (row: OpRow): boolean =>
  row.kind !== "push" && (row.opportunistic || opOwner(row) === "equin");

const groupOf = (row: OpRow): ActivityGroup =>
  isBackground(row) ? "background" : KIND_GROUP[row.kind];

/**
 * Whether an op is listed yet. Its age is measured awake, like every clock of
 * the panel.
 */
const isShown = (op: OpReading): boolean =>
  op.row.kind !== "script" || op.times.elapsedMs >= SCRIPT_SHOWN_AFTER_MS;

/** What an activity is ordered by: its rank in its group, then its time. */
interface Placed {
  rank: number;
  /** Set for a push parked in the queue: the queue's own order decides. */
  queued: OpRow | null;
  row: ActivityRow;
}

/**
 * An op's place in its group: what runs, then what waits, each the longest
 * first. The push that holds the queue stands above the others, and those
 * waiting in it keep the order it serves them (`compareInLine`: a sidequest
 * push lets the main-track ones by).
 */
function placeOf({ row }: OpReading): Omit<Placed, "row"> {
  if (row.kind === "push" && row.grantedAt !== null)
    return { rank: 0, queued: null };
  if (stateOf(row) === "running") return { rank: 1, queued: null };
  return row.openWait?.kind === "push-mutex"
    ? { rank: 2, queued: row }
    : { rank: 3, queued: null };
}

function comparePlaced(a: Placed, b: Placed): number {
  return (
    ACTIVITY_GROUPS.indexOf(a.row.section) -
      ACTIVITY_GROUPS.indexOf(b.row.section) ||
    a.rank - b.rank ||
    (a.queued !== null && b.queued !== null
      ? compareInLine(a.queued, b.queued)
      : 0) ||
    b.row.elapsed - a.row.elapsed
  );
}

/** Every activity as a row, group by group, each group in its own order. */
export function activityRows({
  ops,
  jobs,
  usual,
  titleBySlug,
  selfSlug,
  clocks,
}: ActivityInput): ActivityRow[] {
  const shown = ops.map((row) => readOp(row, usual, clocks)).filter(isShown);
  // One scale for every bar, so their lengths compare.
  const scaleMs = Math.max(
    SCALE_FLOOR_MS,
    ...shown.flatMap((op) => (isBackground(op.row) ? [] : op.times.elapsedMs)),
  );
  const placed: Placed[] = [
    ...shown.map((op) => ({
      ...placeOf(op),
      row: opActivity(op, {
        ops,
        usual,
        titleBySlug,
        selfSlug,
        clocks,
        scaleMs,
      }),
    })),
    ...(jobs ?? []).flatMap((job) => {
      const row = jobActivity(job, clocks.now);
      return row === null ? [] : [{ rank: 1, queued: null, row }];
    }),
  ];
  return placed.sort(comparePlaced).map((p) => p.row);
}

function opActivity(
  op: OpReading,
  {
    ops,
    usual,
    titleBySlug,
    selfSlug,
    clocks,
    scaleMs,
  }: Omit<ActivityInput, "jobs"> & { scaleMs: number },
): ActivityRow {
  const { row, times } = op;
  const background = isBackground(row);
  const state = stateOf(row);
  return {
    id: row.opId,
    title: titleOf(row, titleBySlug),
    step: background ? null : stepNow(op),
    total: times.elapsedMs,
    waited: background ? null : pastWaitOf(op),
    state,
    elapsed: background ? times.elapsedMs : inStateMs(op),
    section: groupOf(row),
    bar: background
      ? null
      : { pieces: barOf(op), share: times.elapsedMs / scaleMs },
    slow: op.slowAgainstMs !== null,
    isSelf: opSlugOf(row) === selfSlug,
    steps: tooltipSteps(op, ops, usual),
    estimate: estimateOf(op, ops, usual, clocks),
    asleep: times.asleepMs,
    opId: row.opId,
    conversationId: row.conversationId,
  };
}

/** A job's row, or `null` for one without words: its child's op is the row. */
function jobActivity(job: RunningJob, now: number): ActivityRow | null {
  const { title, doing } = job;
  if (title === null || doing === null) return null;
  // The two clocks are the server's and the browser's: never below zero.
  const elapsed = Math.max(0, now - job.startedAt.getTime());
  return {
    id: job.id,
    title,
    step: null,
    total: elapsed,
    waited: null,
    state: "running",
    elapsed,
    section: "background",
    bar: null,
    slow: false,
    isSelf: false,
    steps: [
      {
        id: "run",
        label: doing,
        tone: "running",
        when: "current",
        ms: elapsed,
        skipped: false,
        usualMs: null,
        detail: BACKGROUND_DETAIL,
      },
    ],
    estimate: null,
    asleep: 0,
    opId: null,
    conversationId: null,
  };
}

/** How many activities run and how many wait, the background left out. */
export function countStates(
  rows: readonly ActivityRow[],
): Record<ActivityState, number> {
  const counts = { running: 0, waiting: 0 };
  for (const r of rows) if (r.section !== "background") counts[r.state]++;
  return counts;
}

// ── the conversation's own op ───────────────────────────────────────────────

export interface OwnOp {
  /** Where it stands, in a few words: "3rd in line to land". */
  headline: string;
  /** Where it is, when it runs and the headline does not say: "checks 29/41". */
  step: string | null;
  state: ActivityState;
  slow: boolean;
  /** How long it has done what it does now. */
  elapsed: number;
  /** The wait it has behind it, while it runs. */
  waited: number | null;
  /** Its time so far, then what its next steps usually take: the folded bar. */
  bar: BarPiece[];
  steps: Step[];
  estimate: string | null;
  asleep: number;
}

/** What the panel says at the top about the conversation's own op. */
export function readOwnOp(
  row: OpRow,
  {
    ops,
    usual,
    clocks,
  }: { ops: readonly OpRow[]; usual: UsualDurations | null; clocks: Clocks },
): OwnOp {
  const op = readOp(row, usual, clocks);
  const steps = tooltipSteps(op, ops, usual);
  return {
    headline: headlineOf(op, ops),
    step: isPreparing(op) ? null : stepNow(op),
    state: stateOf(row),
    slow: op.slowAgainstMs !== null,
    elapsed: inStateMs(op),
    waited: pastWaitOf(op),
    bar: [
      ...barOf(op),
      ...steps.flatMap(({ when, usualMs }) =>
        when === "upcoming" && usualMs !== null
          ? [{ tone: "upcoming" as const, ms: usualMs }]
          : [],
      ),
    ],
    steps,
    estimate: estimateOf(op, ops, usual, clocks),
    asleep: op.times.asleepMs,
  };
}

function headlineOf(op: OpReading, ops: readonly OpRow[]): string {
  const { row } = op;
  const words = KIND_WORDS[row.kind];
  if (row.kind !== "push")
    return row.openWait === null ? words.doing : words.waiting;
  if (row.openWait?.kind === "push-mutex") {
    const ahead = waitersAhead(row, ops);
    if (ahead === null) return words.waiting;
    return ahead === 0
      ? "Next to land"
      : `${ordinal(ahead + 1)} in line to land`;
  }
  if (row.grantedAt !== null) return words.doing;
  if (row.openWait !== null) return words.waiting;
  return isPreparing(op) ? "Preparing to push" : words.doing;
}

/** A push not in the queue yet, which its headline tells. */
const isPreparing = ({ row, current }: OpReading): boolean =>
  row.kind === "push" && row.grantedAt === null && current?.id === "prepare";

/** When an op should be over; `null` when that cannot be said. */
function estimateOf(
  op: OpReading,
  ops: readonly OpRow[],
  usual: UsualDurations | null,
  clocks: Clocks,
): string | null {
  const { row } = op;
  if (row.openWait?.kind === "push-mutex")
    return queuedLanding(row, ops, usual, clocks);
  if (row.openWait !== null || op.slowAgainstMs !== null) return null;
  if (row.kind === "push") {
    const left = landingLeftMs(op, usual);
    return left === null ? null : `${about(left)} left`;
  }
  if (row.kind === "build") {
    const total = usual === null ? null : usualTotalMs(usual, "build");
    const left = total === null ? 0 : total - op.times.elapsedMs;
    return left > 0 ? `${about(left)} left` : null;
  }
  return null;
}

// ── when a push lands ───────────────────────────────────────────────────────

/** The phases a push goes through while it holds the queue. */
const LANDING = [
  "rebase",
  "checks",
  "publish",
] as const satisfies readonly OpPhaseId<"push">[];

/** What `phases` usually take together, or `null` when one is not known. */
function usualSum(
  usual: UsualDurations | null,
  phases: readonly OpPhaseId<"push">[],
): number | null {
  if (usual === null) return null;
  let sum = 0;
  for (const id of phases) {
    const ms = usualPhaseMs(usual, "push", id);
    if (ms === null) return null;
    sum += ms;
  }
  return sum;
}

/**
 * How long a landing push still has, or `null` when that cannot be said: it is
 * already far past its usual, it waits, or where it is or what a phase usually
 * takes is not known.
 */
function landingLeftMs(
  op: OpReading,
  usual: UsualDurations | null,
): number | null {
  const { current, row, slowAgainstMs } = op;
  if (current === null || row.openWait !== null || slowAgainstMs !== null)
    return null;
  const at = LANDING.findIndex((id) => id === current.id);
  if (at === -1) return null;
  const own = phaseUsual(usual, "push", current.id);
  const later = usualSum(usual, LANDING.slice(at + 1));
  if (own === null || later === null) return null;
  return Math.max(0, own - current.ownMs) + later;
}

/**
 * When a push waiting in the queue lands: what the one landing has left, a
 * whole landing for each push ahead, and its own. With only the first of those
 * unknown it counts from the end of the current push; with any other unknown
 * it says nothing.
 */
function queuedLanding(
  row: OpRow,
  ops: readonly OpRow[],
  usual: UsualDurations | null,
  clocks: Clocks,
): string | null {
  const ahead = waitersAhead(row, ops);
  const each = usualSum(usual, LANDING);
  if (ahead === null || each === null) return null;
  const queued = (ahead + 1) * each;
  const holder = landingPush(ops);
  if (holder === undefined) return `${about(queued)} left`;
  const left = landingLeftMs(readOp(holder, usual, clocks), usual);
  return left === null
    ? `${about(queued)} after the current push`
    : `${about(left + queued)} left`;
}

/** "About 4 min", or "Under a minute". */
function about(ms: number): string {
  return ms < 60_000
    ? "Under a minute"
    : `About ${Math.round(ms / 60_000)} min`;
}

// ── its steps ───────────────────────────────────────────────────────────────

function stepsOf(
  op: OpReading,
  ops: readonly OpRow[],
  usual: UsualDurations | null,
): Step[] {
  const { phases, row, times, slowAgainstMs } = op;
  const told = (ms: number): number | null =>
    ms >= WORTH_SAYING_MS ? ms : null;
  const detail = currentDetail(op, ops);
  if (phases === null) {
    const waiting = row.openWait !== null;
    return [
      {
        id: "wait",
        label: "Wait",
        tone: waiting ? "waiting" : "done",
        when: waiting ? "current" : "past",
        ms: told(times.waitingMs),
        skipped: false,
        usualMs: null,
        detail: waiting ? detail : null,
      },
      {
        id: "run",
        label: "Run",
        tone: waiting ? "upcoming" : "running",
        when: waiting ? "upcoming" : "current",
        ms: told(times.workingMs),
        skipped: false,
        usualMs: null,
        detail: waiting ? null : detail,
      },
    ];
  }
  return phases.map((p) => {
    const upcoming = p.state === "upcoming";
    // A wait is as long as the line: its usual says nothing about this one.
    const usualMs =
      upcoming || (p.current && p.state === "running")
        ? phaseUsual(usual, row.kind, p.id)
        : null;
    return {
      id: p.id,
      label: p.label,
      tone: phaseTone(p, slowAgainstMs !== null),
      when: p.current ? "current" : upcoming ? "upcoming" : "past",
      ms: told(p.elapsedMs),
      skipped: p.state === "skipped",
      usualMs: usualMs === null ? null : told(usualMs),
      detail:
        COUNTED_PHASE.has(p.id) && p.state === "running"
          ? (countedOf(row) ?? (p.current ? detail : null))
          : p.current
            ? detail
            : null,
    };
  });
}
