/**
 * Where a part sits, read against the part around it — never against the
 * frame alone. A frame-relative `y` moves on every part below a header that
 * grew 3px: one cause, a row per descendant (49 of 538 off rows on one run).
 * Read as an inset from the nearest mapped part enclosing it on BOTH sides,
 * a shifted ancestor moves its own row only; what is inside it reads
 * where it sits in it.
 */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One measured entry, as the parent search reads it. */
export interface Placed {
  key: string;
  /** Measured hovered: its box is the hovered state's, never a parent. */
  hover: boolean;
  mock: Box;
  app: Box;
}

const EPS = 0.5;

const contains = (outer: Box, inner: Box): boolean =>
  inner.x >= outer.x - EPS &&
  inner.y >= outer.y - EPS &&
  inner.x + inner.width <= outer.x + outer.width + EPS &&
  inner.y + inner.height <= outer.y + outer.height + EPS;

const area = (b: Box): number => b.width * b.height;

/**
 * Each entry's position parent: the smallest other resting entry whose box
 * holds it on the mock side AND on the app side (in mapping order; of two
 * entries reading one box, the earlier is the later's parent, so the pair
 * never reads each other and the earlier keeps its own position). `null`:
 * nothing holds it on both sides — its position is read from the frame.
 */
export function positionParents(
  placed: readonly Placed[],
): Map<string, string | null> {
  const out = new Map<string, string | null>();
  placed.forEach((e, i) => {
    let best: { key: string; area: number } | null = null;
    placed.forEach((p, j) => {
      if (j === i || p.hover) return;
      const a = area(p.mock);
      const ea = area(e.mock);
      // Strictly larger, or the same box mapped earlier.
      if (!(a > ea + EPS || (Math.abs(a - ea) <= EPS && j < i))) return;
      if (!contains(p.mock, e.mock) || !contains(p.app, e.app)) return;
      if (best === null || a < best.area) best = { key: p.key, area: a };
    });
    out.set(e.key, best === null ? null : (best as { key: string }).key);
  });
  return out;
}
