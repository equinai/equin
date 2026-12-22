import type { OpSleep, OpWait } from "./types";

// Interval arithmetic on an op's WALL axis (ms after `requestedAt`), shared by
// the fold's breakdown and the phase table: both split the same axis, so they
// must agree on what a sleep or a wait covers.

export type Span = readonly [start: number, end: number];

/** Sorted, disjoint spans covering exactly the input, clipped to `[0, limit]`. */
export function union(spans: readonly Span[], limit = Infinity): Span[] {
  const clipped = spans
    .map(([a, b]): Span => [Math.max(0, a), Math.min(limit, b)])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of clipped) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export const length = (spans: readonly Span[]): number =>
  spans.reduce((t, [a, b]) => t + (b - a), 0);

/** The parts of two disjoint span sets that lie in both. */
export function intersect(xs: readonly Span[], ys: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const [a, b] of xs)
    for (const [c, d] of ys) {
      const start = Math.max(a, c);
      const end = Math.min(b, d);
      if (end > start) out.push([start, end]);
    }
  return out;
}

/** Total overlap of two disjoint span sets. */
export const overlap = (xs: readonly Span[], ys: readonly Span[]): number =>
  length(intersect(xs, ys));

/** The parts of the disjoint set `xs` outside the disjoint, sorted set `ys`. */
export function subtract(xs: readonly Span[], ys: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const [a, b] of xs) {
    let from = a;
    for (const [c, d] of ys) {
      if (d <= from || c >= b) continue;
      if (c > from) out.push([from, c]);
      from = Math.max(from, d);
    }
    if (from < b) out.push([from, b]);
  }
  return out;
}

export const sleepSpan = (sl: OpSleep): Span => [
  sl.startMs,
  sl.startMs + sl.durationMs,
];

/**
 * A wait on the wall axis: its wall fields when it has them, else (a legacy
 * line) its `t` offsets — on an op with no sleep stamps the two clocks agree.
 */
export const waitSpan = (w: OpWait): Span =>
  w.atMs !== undefined && w.wallMs !== undefined
    ? [w.atMs, w.atMs + w.wallMs]
    : [w.startMs, w.startMs + w.durationMs];

/**
 * The wall span of `awakeMs` of AWAKE time starting at `startMs`: it runs on
 * through every sleep it meets. How a step (wall start, awake length) sits on
 * the wall axis. `asleep` is sorted and disjoint (`union`).
 */
export function wallSpanOf(
  startMs: number,
  awakeMs: number,
  asleep: readonly Span[],
): Span {
  let end = startMs + awakeMs;
  for (const [a, b] of asleep) {
    if (b <= startMs) continue;
    if (a >= end) break;
    end += b - Math.max(a, startMs);
  }
  return [startMs, end];
}
