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
  type Segment,
  type Step,
} from "../../core";
import { opSlugOf, timesOf } from "./op-lines";

// The panel's pure half: which group an activity sits in, in what order, the
// words it reads in, the segments of its progress mark, when it is slow, and
// what the conversation's own op says at the top. Everything here is a function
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

/** Who runs what no agent asked for. */
const BACKGROUND_DETAIL = "Run by equin, not by an agent";

/**
 * How each kind of op reads here: `noun` names one whose conversation is not
 * known ("Build in att-…"), `doing` / `waiting` are its status and its headline,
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
    doing: "Browser",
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

const segment = (
  tone: Segment["tone"],
  share: number | null = null,
): Segment => ({ tone, share });

function phaseSegment(phase: OpPhase, slow: boolean): Segment {
  switch (phase.state) {
    case "done":
    case "skipped":
      return segment("done");
    case "waiting":
      return segment("waiting");
    case "running":
      return segment(slow && phase.current ? "slow" : "running");
    case "upcoming":
      return segment("upcoming");
  }
}

/** The one segment of an op without phases: hollow in a wait, its done share, or running. */
function runSegment(row: OpRow): Segment {
  if (row.openWait !== null) return segment("waiting");
  return segment("running", shareOf(row));
}

const shareOf = ({ progress }: OpRow): number | null =>
  progress === null || progress.total <= 0
    ? null
    : Math.min(1, progress.done / progress.total);

function segmentsOf(op: OpReading): Segment[] {
  return op.phases === null
    ? [runSegment(op.row)]
    : op.phases.map((p) => phaseSegment(p, op.slowAgainstMs !== null));
}

const countOf = ({ progress }: OpRow): string | null =>
  progress === null ? null : `${progress.done} of ${progress.total}`;

/** The few words of a row's status column. */
function statusOf(op: OpReading, ops: readonly OpRow[]): string {
  const { row, current } = op;
  const words = KIND_WORDS[row.kind];
  if (row.openWait !== null) {
    if (row.kind !== "push") return words.waiting;
    const ahead =
      row.openWait.kind === "push-mutex" ? waitersAhead(row, ops) : null;
    return ahead === null
      ? "Waiting for a slot"
      : `${ordinal(ahead + 1)} in line`;
  }
  if (row.kind === "push") {
    if (current?.id === "prepare") return "Preparing";
    if (row.grantedAt === null) return words.doing;
    return current === null
      ? "Landing"
      : `Landing, ${current.label.toLowerCase()}`;
  }
  const detail = current?.label.toLowerCase() ?? countOf(row);
  return detail === null ? words.doing : `${words.doing}, ${detail}`;
}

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
  e2e: "test",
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

/** What an activity is ordered by: its rank in its group, then the oldest. */
interface Placed {
  rank: number;
  since: number;
  /** Set for a push parked in the queue: the queue's own order decides. */
  queued: OpRow | null;
  row: ActivityRow;
}

/**
 * An op's place in its group.
 *
 * - The push queue is a line: the push that holds it, those waiting in it in
 *   the order it serves them (`compareInLine`: a sidequest push lets the
 *   main-track ones by), then those that have not reached it.
 * - The work, in each of its groups: what runs, then what waits.
 * - The background: oldest first.
 */
function placeOf({ row }: OpReading): Omit<Placed, "row"> {
  const asked = { since: row.requestedAt.getTime(), queued: null };
  switch (groupOf(row)) {
    case "push":
      if (row.grantedAt !== null)
        return { rank: 0, since: row.grantedAt.getTime(), queued: null };
      return row.openWait?.kind === "push-mutex"
        ? { ...asked, rank: 1, queued: row }
        : { ...asked, rank: 2 };
    case "build":
    case "check":
    case "test":
    case "other":
      return { ...asked, rank: row.openWait === null ? 0 : 1 };
    case "background":
      return { ...asked, rank: 0 };
  }
}

function comparePlaced(a: Placed, b: Placed): number {
  return (
    ACTIVITY_GROUPS.indexOf(a.row.section) -
      ACTIVITY_GROUPS.indexOf(b.row.section) ||
    a.rank - b.rank ||
    (a.queued !== null && b.queued !== null
      ? compareInLine(a.queued, b.queued)
      : 0) ||
    a.since - b.since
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
  const placed: Placed[] = [
    ...ops
      .map((row) => readOp(row, usual, clocks))
      .filter(isShown)
      .map((op) => ({
        ...placeOf(op),
        row: opActivity(op, ops, usual, titleBySlug, selfSlug),
      })),
    ...(jobs ?? []).flatMap((job) => {
      const row = jobActivity(job, clocks.now);
      return row === null
        ? []
        : [{ rank: 0, since: job.startedAt.getTime(), queued: null, row }];
    }),
  ];
  return placed.sort(comparePlaced).map((p) => p.row);
}

function opActivity(
  op: OpReading,
  ops: readonly OpRow[],
  usual: UsualDurations | null,
  titleBySlug: Readonly<Record<string, string>>,
  selfSlug: string,
): ActivityRow {
  const { row } = op;
  return {
    id: row.opId,
    title: titleOf(row, titleBySlug),
    state: row.openWait === null ? "running" : "waiting",
    status: statusOf(op, ops),
    elapsed: op.times.elapsedMs,
    section: groupOf(row),
    segments: segmentsOf(op),
    slow: op.slowAgainstMs !== null,
    isSelf: opSlugOf(row) === selfSlug,
    steps: tooltipSteps(op, ops, usual),
    asleep: op.times.asleepMs,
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
    state: "running",
    status: doing,
    elapsed,
    section: "background",
    segments: [segment("running")],
    slow: false,
    isSelf: false,
    steps: [
      {
        id: "run",
        label: doing,
        segment: segment("running"),
        when: "current",
        ms: elapsed,
        skipped: false,
        usualMs: null,
        detail: BACKGROUND_DETAIL,
      },
    ],
    asleep: 0,
    opId: null,
    conversationId: null,
  };
}

/** How many of the listed activities are other people's work: not this op, not the background. */
export function othersCount(
  rows: readonly ActivityRow[],
  ownOpId: string,
): number {
  return rows.filter((r) => r.section !== "background" && r.id !== ownOpId)
    .length;
}

// ── the conversation's own op ───────────────────────────────────────────────

export interface OwnOp {
  /** Where it stands, in a few words: "3rd in line to land". */
  headline: string;
  /** What to expect, or how far it got; `null` when that cannot be said. */
  detail: string | null;
  /** Its steps, shown while the list is folded. */
  steps: Step[];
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
  return {
    headline: headlineOf(op, ops),
    detail: detailOf(op, ops, usual, clocks),
    steps: stepsOf(op, ops, usual),
  };
}

function headlineOf(op: OpReading, ops: readonly OpRow[]): string {
  const { row, current } = op;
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
  return current?.id === "prepare" ? "Preparing to push" : words.doing;
}

function detailOf(
  op: OpReading,
  ops: readonly OpRow[],
  usual: UsualDurations | null,
  clocks: Clocks,
): string | null {
  const { row } = op;
  if (row.openWait?.kind === "push-mutex")
    return queuedLanding(row, ops, usual, clocks);
  if (row.openWait !== null) {
    // Queued for a slot: its place. Anything else it waits for is told: a host
    // under duress lets nobody through, and a push's place would read as its
    // place to land.
    const ahead =
      row.openWait.kind === "host-grant" && row.kind !== "push"
        ? waitersAhead(row, ops)
        : null;
    return ahead === null
      ? WAIT_KINDS[row.openWait.kind].sentence(row.openWait.reason)
      : `${ordinal(ahead + 1)} in line`;
  }
  if (op.slowAgainstMs !== null) return "longer than usual";
  if (row.kind === "push") {
    const left = landingLeftMs(op, usual);
    return left === null ? null : `${about(left)} left`;
  }
  if (row.kind === "build") {
    const total = usual === null ? null : usualTotalMs(usual, "build");
    const left = total === null ? 0 : total - op.times.elapsedMs;
    return left > 0 ? `${about(left)} left` : null;
  }
  return countOf(row);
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

/** "about 4 min", or "under a minute". */
function about(ms: number): string {
  return ms < 60_000
    ? "under a minute"
    : `about ${Math.round(ms / 60_000)} min`;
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
        segment: segment(waiting ? "waiting" : "done"),
        when: waiting ? "current" : "past",
        ms: told(times.waitingMs),
        skipped: false,
        usualMs: null,
        detail: waiting ? detail : null,
      },
      {
        id: "run",
        label: "Run",
        segment: waiting ? segment("upcoming") : runSegment(row),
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
      segment: phaseSegment(p, slowAgainstMs !== null),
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
