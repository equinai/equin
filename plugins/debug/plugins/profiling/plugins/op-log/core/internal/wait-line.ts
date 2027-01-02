import type { Lane } from "@plugins/infra/plugins/host/plugins/host-admission/core";
import type { OpKind } from "@plugins/infra/plugins/worktree/core";
import type { OpenWait } from "./types";

// Where an op stands in the line it waits in — "3rd in line" — derived on the
// READ side from the in-flight ops, never written to the log. The host queues
// serve each line first come, first served (`packages/ticket-line`), so the
// waiters of one line that started waiting earlier are exactly the ones ahead.
// A host pool keeps one line per CLASS — lane and priority — so a sidequest
// (`low`) op is placed among `low` waiters only, and is told separately how
// many `normal` waiters it yields to (`yieldsTo`): before, it read "next in
// line" for an hour while eleven later `normal` ops went first
// (task-1796149454-inf5k0).
// The push mutex has one slot, so its waiters are ONE line whatever their
// priority: a sidequest push's place counts the main-track pushes that go
// before it, later ones included (`compareInLine`).
// Reading it here, rather than as a new op-log event, keeps the wire unchanged:
// every backend on the host folds the same log, older code included.

/** The slice of an in-flight op a position needs. */
export interface LineOp {
  kind: OpKind;
  lane: Lane | null;
  /** When it was let start, null before (`grantPoolOf`). */
  grantedAt: string | Date | null;
  openWait:
    | (Pick<OpenWait, "kind" | "startedAt"> &
        Partial<Pick<OpenWait, "priority" | "promotedAt">>)
    | null;
}

/**
 * The line an op is waiting in, or `null` when its wait is not a first-come
 * line (the per-checkout build lock, an identical run's verdict). The host
 * grant has one line per pool and lane — e2e runs queue on their own pool.
 */
export function waitLineOf(op: LineOp): string | null {
  const wait = op.openWait;
  if (!wait) return null;
  switch (wait.kind) {
    case "push-mutex":
    case "duress-valve":
      return wait.kind;
    case "host-grant":
      // An older writer's wait carries no priority: it queued `normal`.
      return `host-grant:${grantPoolOf(op)}:${op.lane ?? "background"}:${wait.priority ?? "normal"}`;
    case "build-lock":
    case "in-flight":
      return null;
  }
}

/**
 * The order two waiters of one line are served in: negative when `a` goes
 * first, for `Array.sort`. A `low` waiter yields to every `normal` one, however
 * long it has waited, until it is promoted; within each, first come, first
 * served. An op that is not waiting sorts last.
 *
 * The mutex and the pools serve them so (`packages/host-semaphore`, `Priority`),
 * but for one race: a promoted waiter competes with the `normal` head for the
 * next free slot, and either may win. It is placed by when it started waiting,
 * which is off by that one waiter at most.
 */
export function compareInLine(a: LineOp, b: LineOp): number {
  const [yieldsA, sinceA] = turnOf(a);
  const [yieldsB, sinceB] = turnOf(b);
  if (yieldsA !== yieldsB) return yieldsA - yieldsB;
  // Not a subtraction: two that wait for nothing are both at Infinity.
  return sinceA === sinceB ? 0 : sinceA < sinceB ? -1 : 1;
}

const turnOf = ({ openWait }: LineOp): readonly [number, number] =>
  openWait === null
    ? [2, Infinity]
    : [
        openWait.priority === "low" && openWait.promotedAt === undefined
          ? 1
          : 0,
        Date.parse(openWait.startedAt),
      ];

/**
 * How many in-flight ops are ahead of `op` in its line (`compareInLine`) — 0 at
 * the head — or `null` when it is not waiting in a first-come line. `inFlight`
 * is every in-flight op on the host (`op` among them or not).
 */
export function waitersAhead<T extends LineOp>(
  op: T,
  inFlight: readonly T[],
): number | null {
  const line = waitLineOf(op);
  if (line === null || !op.openWait) return null;
  return inFlight.filter(
    (other) =>
      other !== op &&
      waitLineOf(other) === line &&
      compareInLine(other, op) < 0,
  ).length;
}

/**
 * The host pool `op`'s host-grant wait queues on. An `e2e` op's is `e2e`. A
 * `script` op waits for `cpu` before it is granted (a heavy one), and once it
 * runs only for the `e2e` slot its first browser needs.
 */
export const grantPoolOf = (
  op: Pick<LineOp, "kind" | "grantedAt">,
): "cpu" | "e2e" =>
  op.kind === "e2e" || (op.kind === "script" && op.grantedAt !== null)
    ? "e2e"
    : "cpu";

/**
 * What a `low` host-grant wait yields to: the `normal` (or promoted) waiters
 * of its pool in any lane — they take a freed slot first — until it has
 * waited host-admission's `LOW_PRIORITY_MAX_WAIT_MS` of AWAKE time (the
 * writer counts it, and says so with `wait-promoted`; its queue-time notice
 * names the bound). No instant is derived here: a nap would make one wrong,
 * and the bound is not read here either — this module runs in a browser.
 * `promoted: true` once it competes with them. `null` for any other wait: a
 * push's place in the mutex's line already counts whom it yields to.
 */
export type YieldsTo =
  | { promoted: false; normalWaiting: number }
  | { promoted: true; since: string };

export function yieldsTo<T extends LineOp>(
  op: T,
  inFlight: readonly T[],
): YieldsTo | null {
  const wait = op.openWait;
  if (wait?.kind !== "host-grant" || wait.priority !== "low") return null;
  if (wait.promotedAt !== undefined)
    return { promoted: true, since: wait.promotedAt };
  const normalWaiting = inFlight.filter(
    (other) =>
      other !== op &&
      other.openWait?.kind === "host-grant" &&
      grantPoolOf(other) === grantPoolOf(op) &&
      (other.openWait.priority !== "low" ||
        other.openWait.promotedAt !== undefined),
  ).length;
  return { promoted: false, normalWaiting };
}

/** Where a waiting op stands: its place in its class line, and what it yields to. */
export interface LinePosition {
  /** `waitersAhead`: 0 at the head, `null` when the wait is no line. */
  ahead: number | null;
  /** `yieldsTo`: set for a `low` host-grant wait only. */
  yields: YieldsTo | null;
}

/** `op`'s {@link LinePosition} among `inFlight` (every in-flight op on the host). */
export function linePosition<T extends LineOp>(
  op: T,
  inFlight: readonly T[],
): LinePosition {
  return { ahead: waitersAhead(op, inFlight), yields: yieldsTo(op, inFlight) };
}

/**
 * ` · next in line` / ` · 3rd in line`, or `""` when there is no line (or no
 * position known yet); for a `low` wait, what it yields to (`yieldsTo`).
 */
export function linePositionText(position: LinePosition | null): string {
  if (position === null || position.ahead === null) return "";
  const { ahead, yields } = position;
  const place = ahead === 0 ? "next in line" : `${ordinal(ahead + 1)} in line`;
  if (yields === null) return ` · ${place}`;
  if (yields.promoted)
    return ` · ${place} of the low-priority ops, competing with main-track ops since ${clockOf(yields.since)}`;
  const first =
    yields.normalWaiting === 0
      ? "no main-track op waiting"
      : `${yields.normalWaiting} main-track op${yields.normalWaiting === 1 ? "" : "s"} waiting go${yields.normalWaiting === 1 ? "es" : ""} first`;
  return ` · ${place} of the low-priority ops; ${first} until its low-priority wait runs out, then it competes with them`;
}

// `17:46 UTC` — a wait line names times of day, never a full instant.
const clockOf = (iso: string): string => `${iso.slice(11, 16)} UTC`;

/** `1st`, `2nd`, `11th`. */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  const suffix = ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${suffix}`;
}
