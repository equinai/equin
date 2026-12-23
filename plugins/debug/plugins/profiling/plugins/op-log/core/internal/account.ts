import { stepPlacement } from "./fold";
import { isDetailStep } from "./phases";
import { sleepSpan, subtract, union, waitSpan, type Span } from "./spans";
import type { OpRecord } from "./types";

// What an op's steps explain of its time, and what nothing does. Derived on
// every read from the record, never stored.

/** Shorter holes are what lies between two steps; they stay in the work. */
const MIN_GAP_MS = 1_000;

/** A stretch of an op, on its wall axis, inside no step, wait or sleep. */
export interface OpGap {
  startMs: number;
  durationMs: number;
}

/**
 * - `told`: the op recorded its steps, so what they leave open is known. `gaps`
 *   are its holes of 1 s or more and `unaccountedMs` their sum. With
 *   `workMs`, the waits and the sleep it adds up to the op's total exactly.
 * - `no-steps`: it recorded none (a browser run, a script), so its whole work
 *   is one unnamed stretch: not a hole in a record.
 * - `unplaced`: an older writer did not say where its steps were.
 */
export type OpAccount =
  | { kind: "told"; gaps: OpGap[]; unaccountedMs: number; workMs: number }
  | { kind: "no-steps"; workMs: number }
  | { kind: "unplaced"; workMs: number };

export function accountOf(
  record: Pick<
    OpRecord,
    | "requestedAt"
    | "grantedAt"
    | "totalMs"
    | "waitMs"
    | "asleepMs"
    | "steps"
    | "waits"
    | "sleeps"
  >,
): OpAccount {
  const awakeWorkMs = Math.max(
    0,
    record.totalMs - record.waitMs - record.asleepMs,
  );
  // A detail step alone (a script's recorded wait) breaks nothing down.
  const steps = record.steps.filter((s) => !isDetailStep(s.name));
  if (steps.length === 0) return { kind: "no-steps", workMs: awakeWorkMs };
  if (steps.some((s) => s.atMs === undefined))
    return { kind: "unplaced", workMs: awakeWorkMs };

  // A union, so steps that overlap count once. The detail steps are in it: a
  // recorded wait outside every other step does explain its time.
  const explained = union([
    ...record.steps.map((s): Span => {
      const at = stepPlacement(record, s);
      return [at.startMs, at.startMs + at.durationMs];
    }),
    ...record.waits.map(waitSpan),
    ...record.sleeps.map(sleepSpan),
  ]);
  const gaps = subtract([[0, record.totalMs]], explained)
    .map(([from, to]): OpGap => ({ startMs: from, durationMs: to - from }))
    .filter((g) => g.durationMs >= MIN_GAP_MS);
  const unaccountedMs = gaps.reduce((sum, g) => sum + g.durationMs, 0);
  return {
    kind: "told",
    gaps,
    unaccountedMs,
    workMs: Math.max(0, awakeWorkMs - unaccountedMs),
  };
}
