import {
  awakeBetween,
  type AwakeSpan,
  type ClockStamp,
} from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import type { LaunchCheck, LaunchInstant, LaunchPhase } from "./phases";
import type { CheckoutStep } from "./schemas";
import { instantOf, type LaunchSample } from "./stats";

/**
 * The two judgements of one launch, each over one stretch of AWAKE time:
 *
 * - `first-token` — request → the agent's first streamed token: the launch's
 *   prompt is being worked on (since 2026-12-20 the prompt is typed once the
 *   checkout's files are written, so this is what a person waits on).
 * - `setup` — request → the checkout child's `setupWorktree` returned: every
 *   preparation step (claim / add, dep-store, install, fsmonitor, index
 *   refresh), the ones that run on after the agent already works included.
 */
export const LAUNCH_CHECKS = {
  "first-token": { label: "request → first token", to: "first-token" },
  setup: { label: "request → setup done", to: "prepare-ended" },
} as const satisfies Record<LaunchCheck, { label: string; to: LaunchPhase }>;

/**
 * The marks whose landing can make a check ready to judge: its own end, the
 * launch prompt's typing (a first token is judged only for a launch that
 * typed one), and the checkout's end, which completes the record (its source
 * and steps are written only then). They land in any order, so each of them
 * asks; the record's claim (`judgedChecks`) files a check once.
 */
export const JUDGED_INSTANTS: ReadonlySet<LaunchInstant> = new Set([
  "prompt-typed",
  "first-token",
  "prepare-ended",
]);

/**
 * The checks this record holds everything for. The setup once the checkout
 * ended. The first token once it landed for a launch that typed a prompt
 * (`prompt-typed`: with nothing to type, the first token answers whatever a
 * person types later — their typing is not the launch's time) AND the
 * checkout ended — since 2026-12-20 the first token usually comes first, and
 * the record's checkout source and steps are written only at the checkout's
 * end — or at once for a launch with no checkout (no checkout child: it
 * starts before the files the agent runs in exist, so before the prompt).
 */
export function readyChecks(launch: LaunchSample): LaunchCheck[] {
  const has = (at: LaunchInstant) => launch.marks[at] !== undefined;
  const ready: LaunchCheck[] = [];
  if (
    has("first-token") &&
    has("prompt-typed") &&
    (has("prepare-ended") || !has("prepare-child-started"))
  )
    ready.push("first-token");
  if (has("prepare-ended")) ready.push("setup");
  return ready;
}

/** What `judgeLaunch` reads of a launch: the record, and whether it was given up. */
export interface JudgedLaunch extends LaunchSample {
  abandonedAt: Date | null;
}

export type LaunchVerdict =
  | {
      kind: "judged";
      check: LaunchCheck;
      /** The stretch's awake time (sleep between the two stamps taken out). */
      span: AwakeSpan;
      /** Where the stretch ended: the wall instant of its end mark. */
      endedAtMs: number;
      /**
       * Where the time went, in awake ms per layer, each layer a stretch or
       * a checkout step (`step <name>`, its part inside the stretch it ended
       * in) — non-overlapping, so they sum to about the span (a step's `ms`
       * is timed by the child on its own clock).
       */
      split: Record<string, number>;
      /** The slowest checkout step inside the stretch, when it has any. */
      slowestStep: { step: string; ms: number } | null;
    }
  /** Not a launch's lag: nothing to judge. */
  | { kind: "skipped"; reason: LaunchSkip };

export type LaunchSkip =
  /** A mark at either end is missing (in flight, or never reached). */
  | "not-reached"
  /** The spawn gave up (dead-lettered, Claude Code missing): its failure is its report. */
  | "abandoned"
  /**
   * The machine rebooted between the two marks: the sleep in between cannot
   * be told, and a reboot is not the launch's time.
   */
  | "rebooted";

/**
 * Judge one stretch of a launch on awake time. Pure: the caller compares the
 * span against its budget (and the slow-op funnel takes dark wakes off).
 */
export function judgeLaunch(
  launch: JudgedLaunch,
  check: LaunchCheck,
): LaunchVerdict {
  if (launch.abandonedAt !== null)
    return { kind: "skipped", reason: "abandoned" };
  const to = LAUNCH_CHECKS[check].to;
  const from = instantOf(launch, "requested");
  const end = instantOf(launch, to);
  if (from === undefined || end === undefined)
    return { kind: "skipped", reason: "not-reached" };
  if (rebootedBetween(from, end))
    return { kind: "skipped", reason: "rebooted" };
  const { split, slowestStep } = splitOf(launch, check);
  return {
    kind: "judged",
    check,
    span: awakeBetween(from, end),
    endedAtMs: end.wallMs,
    split,
    slowestStep,
  };
}

function rebootedBetween(a: ClockStamp, b: ClockStamp): boolean {
  return a.sleep !== null && b.sleep !== null && a.sleep.boot !== b.sleep.boot;
}

/**
 * Each stretch is named by the mark that ends it. A stretch ending at the
 * agent's start (it waits for the checkout's files), the prompt's typing (it
 * waits for the workspace's prepare) or the checkout's end is told by the
 * checkout steps that ended inside it (`step <name>`), its rest under the
 * stretch's own name.
 */
const LAYER_OF: Partial<Record<LaunchInstant, string>> = {
  "spawn-started": "queue",
  "prepare-child-started": "checkout child start",
  "prepare-booted": "checkout child boot",
  "agent-started": "agent start",
  "prepare-ended": "checkout",
  "cli-ready": "claude cli initialize",
  "prompt-typed": "prompt typed",
  "first-token": "model first token",
};
const STEPPED: ReadonlySet<LaunchInstant> = new Set([
  "agent-started",
  "prompt-typed",
  "prepare-ended",
]);

/**
 * The marks a check's stretch is cut at, in the order they happened. The
 * setup is the checkout's own path; the first token's is the prompt's: the
 * agent's start and the prompt's typing, never the checkout's end — the steps
 * the prompt waited on end before it is typed (all of them before
 * 2026-12-20, the files and the install's gate since), and the ones still
 * running after are not on its path.
 */
const PATH_OF: Record<LaunchCheck, readonly LaunchInstant[]> = {
  setup: [
    "spawn-started",
    "prepare-child-started",
    "prepare-booted",
    "prepare-ended",
  ],
  "first-token": [
    "spawn-started",
    "prepare-child-started",
    "prepare-booted",
    "agent-started",
    "cli-ready",
    "prompt-typed",
    "first-token",
  ],
};

function splitOf(
  launch: JudgedLaunch,
  check: LaunchCheck,
): Pick<Extract<LaunchVerdict, { kind: "judged" }>, "split" | "slowestStep"> {
  const end = instantOf(launch, LAUNCH_CHECKS[check].to)!;
  const marks = PATH_OF[check]
    .map((at) => ({ at, stamp: instantOf(launch, at) }))
    .filter(
      (m): m is { at: LaunchInstant; stamp: ClockStamp } =>
        m.stamp !== undefined && m.stamp.wallMs <= end.wallMs,
    )
    .sort((a, b) => a.stamp.wallMs - b.stamp.wallMs);
  const split: Record<string, number> = {};
  const add = (layer: string, ms: number) => {
    if (ms > 0) split[layer] = (split[layer] ?? 0) + ms;
  };
  let slowestStep: { step: string; ms: number } | null = null;
  let prev = instantOf(launch, "requested")!;
  for (const { at, stamp } of marks) {
    const ms = Math.max(0, awakeBetween(prev, stamp).awakeMs);
    let stepped = 0;
    if (STEPPED.has(at)) {
      const from = prev;
      for (const s of outermostSteps(
        launch.checkoutSteps.filter(
          (s) => s.end.wallMs > from.wallMs && s.end.wallMs <= stamp.wallMs,
        ),
      )) {
        // Only its part inside this stretch: a step that started before it
        // ran beside the stretch before, which counts that time already.
        const inside = Math.min(s.ms, s.end.wallMs - from.wallMs);
        add(`step ${s.step}`, inside);
        stepped += inside;
        if (slowestStep === null || inside > slowestStep.ms)
          slowestStep = { step: s.step, ms: inside };
      }
    }
    add(LAYER_OF[at]!, ms - stepped);
    prev = stamp;
  }
  return { split, slowestStep };
}

/**
 * The steps not inside another: `add` spans its `tree-write`
 * (infra/worktree, setup-steps), which would otherwise count twice. A step's
 * start is its end less its (awake) duration — close enough to place it.
 */
function outermostSteps(steps: readonly CheckoutStep[]): CheckoutStep[] {
  const startOf = (s: CheckoutStep) => s.end.wallMs - s.ms;
  return steps.filter(
    (s) =>
      !steps.some(
        (o) =>
          o !== s &&
          o.ms > s.ms &&
          startOf(o) <= startOf(s) &&
          o.end.wallMs >= s.end.wallMs,
      ),
  );
}
