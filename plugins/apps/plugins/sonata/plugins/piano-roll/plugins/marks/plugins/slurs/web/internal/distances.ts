/** What a slur lasts, in beats. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

const EPS = 1e-6;

/** Whether `outer` runs around `inner`. Two alike do not run around each other. */
export const surrounds = (outer: Span, inner: Span): boolean =>
  outer.start <= inner.start + EPS &&
  outer.end >= inner.end - EPS &&
  outer.end - outer.start > inner.end - inner.start + EPS;

/**
 * How far out each arc runs, 0 the nearest to the notes, for the slurs of one
 * voice: a slur around others runs outside them, and of two that partly overlap
 * the later one does. Every slur another must clear ends no later than it, so one
 * pass by their ends settles them all.
 */
export function arcDistances(spans: readonly Span[]): number[] {
  const order = spans
    .map((_, i) => i)
    .sort((i, j) => {
      const [a, b] = [spans[i]!, spans[j]!];
      const byEnd = a.end - b.end;
      return Math.abs(byEnd) > EPS ? byEnd : b.start - a.start || i - j;
    });
  const out = spans.map(() => 0);
  order.forEach((i, k) => {
    for (const j of order.slice(0, k))
      if (spans[j]!.end > spans[i]!.start + EPS)
        out[i] = Math.max(out[i]!, out[j]! + 1);
  });
  return out;
}
