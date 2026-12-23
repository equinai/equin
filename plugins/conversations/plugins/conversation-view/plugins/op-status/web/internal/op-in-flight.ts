import {
  OP_PHASES,
  type OpCount,
  type OpStep,
  type OpWait,
  type OpenStep,
  type OpenWait,
  type WaitKind,
} from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import type { OpRow } from "@plugins/debug/plugins/profiling/plugins/op-log/plugins/op-store/core";
import type { OpKind } from "@plugins/infra/plugins/worktree/core";

/** An op in flight, described by where its time went — see {@link opInFlight}. */
export type OpInFlightSpec = {
  opId: string;
  kind: OpKind;
  /** The checkout it runs in. */
  slug: string;
  conversationId?: string | null;
  opportunistic?: boolean;
  /** Who started it, where no conversation says so. */
  startedBy?: OpRow["startedBy"];
  /** The script it runs. */
  subject?: string;
  progress?: OpCount;
  /** The kind of its open wait (default: its kind's first). */
  waitKind?: WaitKind;
  waitReason?: string;
  /** Its track, on its open wait: a sidequest op waits as `low`. */
  waitPriority?: "low" | "normal";
  cycle?: number;
} & (
  | {
      /** A phased kind: seconds spent in each phase, the last one under way. */
      phases: readonly number[];
    }
  | {
      /**
       * A run with nothing said of its phases: seconds waited, then seconds
       * run (absent: still waiting).
       */
      waited: number;
      ran?: number;
    }
);

/**
 * An in-flight op as the op store serves it at `now`, its steps and waits laid
 * end to end from the seconds given.
 */
export function opInFlight(now: number, spec: OpInFlightSpec): OpRow {
  const spans = spansOf(spec);
  const totalMs = spans.reduce((sum, s) => sum + s.ms, 0);
  const requestedMs = now - totalMs;
  const waits: OpWait[] = [];
  const steps: OpStep[] = [];
  const openSteps: OpenStep[] = [];
  let openWait: OpenWait | null = null;
  let grantedAt: Date | null = null;
  let atMs = 0;
  spans.forEach((span, i) => {
    const open = i === spans.length - 1;
    if (span.wait !== null && open) {
      openWait = {
        kind: spec.waitKind ?? span.wait,
        startMs: atMs,
        startedAt: new Date(requestedMs + atMs).toISOString(),
        reason: spec.waitReason ?? null,
        cycle: spec.cycle ?? 0,
        ...(spec.waitPriority === undefined
          ? {}
          : { priority: spec.waitPriority }),
      };
    } else if (span.wait !== null) {
      waits.push({
        kind: span.wait,
        startMs: atMs,
        durationMs: span.ms,
        reason: null,
        cycle: 0,
        result: "acquired",
        atMs,
        wallMs: span.ms,
      });
      grantedAt = new Date(requestedMs + atMs + span.ms);
    } else if (span.step !== null) {
      if (span.granted) grantedAt ??= new Date(requestedMs + atMs);
      if (open) openSteps.push({ id: i, name: span.step, atMs });
      else
        steps.push({ name: span.step, startMs: 0, durationMs: span.ms, atMs });
    } else {
      grantedAt ??= new Date(requestedMs + atMs);
    }
    atMs += span.ms;
  });
  return {
    opId: spec.opId,
    kind: spec.kind,
    opSlug: spec.slug,
    branch: `claude-web/${spec.slug}`,
    conversationId: spec.conversationId ?? null,
    startedBy: spec.startedBy ?? null,
    parentId: null,
    subject: spec.subject ?? null,
    lane: "background",
    mode: spec.kind === "push" ? "worktree" : null,
    buildId: null,
    pid: null,
    opportunistic: spec.opportunistic ?? false,
    requestedAt: new Date(requestedMs),
    grantedAt,
    completedAt: null,
    outcome: null,
    interrupted: false,
    closedBy: null,
    waits,
    openWait,
    cycle: spec.cycle ?? 0,
    closedWaitMs: waits.reduce((sum, w) => sum + w.durationMs, 0),
    holdMs: 0,
    totalMs: 0,
    steps,
    openSteps,
    progress: spec.progress ?? null,
    lastSeq: 1,
    sleeps: [],
    sleepStamp: null,
  };
}

interface SpanSpec {
  ms: number;
  wait: WaitKind | null;
  step: string | null;
  /** Whether the op holds what it queued for. */
  granted: boolean;
}

function spansOf(spec: OpInFlightSpec): SpanSpec[] {
  if (!("phases" in spec)) {
    const run = { wait: null, step: null, granted: true };
    return [
      ...(spec.waited > 0 || spec.ran === undefined
        ? [
            {
              ms: spec.waited * 1000,
              wait: spec.waitKind ?? ("host-grant" as const),
              step: null,
              granted: false,
            },
          ]
        : []),
      ...(spec.ran === undefined ? [] : [{ ms: spec.ran * 1000, ...run }]),
    ];
  }
  const defs = OP_PHASES[spec.kind];
  if (spec.phases.length === 0 || spec.phases.length > defs.length)
    throw new Error(
      `opInFlight: a ${spec.kind} has ${defs.length} phases, ${spec.phases.length} given`,
    );
  const waitAt = defs.findIndex((d) => d.waits.length > 0);
  return spec.phases.flatMap((seconds, i) => {
    const def = defs[i]!;
    const last = i === spec.phases.length - 1;
    // A phase with no time was not gone through.
    if (seconds === 0 && !last) return [];
    const wait = def.waits[0] ?? null;
    return [
      {
        ms: seconds * 1000,
        wait,
        step: wait === null ? (def.steps[0] ?? null) : null,
        granted: i > waitAt,
      },
    ];
  });
}
