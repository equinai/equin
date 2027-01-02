/** A note's bar: it is struck at its foot, `y + h`. */
export interface Bar {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** One end of an arc: on a bar, or `null` where a loop cut it, at a height. */
export interface ArcEnd {
  readonly bar: Bar | null;
  /** The beat the slur starts or ends on, in px. */
  readonly y: number;
}

export interface ArcInput {
  readonly from: ArcEnd;
  readonly to: ArcEnd;
  /** The bars of its voice it runs past, its own two included, in order. */
  readonly past: readonly Bar[];
  readonly bows: "right" | "left";
  /** How far out it runs, from 0. */
  readonly distance: number;
  /** The lane's width. */
  readonly width: number;
}

export interface Arc {
  readonly path: string;
  /** Along its middle: x and y by turns. */
  readonly line: readonly number[];
}

/** Lanes under this have arcs closer to the notes. */
const TIGHT = 640;
/** Px from a bar to its arc's end, and how far up the two bars the ends are. */
const BESIDE = 3;
const RISE = 7;
/** The arc's thickness at its middle. */
const THICK = 3;
const EDGE = 2;
const STEPS = 16;

/**
 * A slur: a thin crescent from its first note's foot to its last note, bowed
 * clear of the bars between. `null` when no bar is left to hang it on.
 */
export function slurArc({
  from,
  to,
  past,
  bows,
  distance,
  width,
}: ArcInput): Arc | null {
  const first = from.bar ?? past[0] ?? to.bar;
  const last = to.bar ?? past.at(-1) ?? from.bar;
  if (!first || !last) return null;
  const s = bows === "right" ? 1 : -1;
  const edge = (b: Bar) => (bows === "right" ? b.x + b.w : b.x);
  const clear = [first, last, ...past].map(edge);
  const [near, step] = width < TIGHT ? [14, 10] : [22, 24];
  const out =
    (bows === "right" ? Math.max(...clear) : Math.min(...clear)) +
    s * (near + step * distance);
  const peak = Math.max(EDGE, Math.min(width - EDGE, out));

  const x1 = edge(first) + s * BESIDE;
  const x2 = edge(last) + s * BESIDE;
  // A long slur starts lower and ends higher than the short ones it is around.
  const y1 = Math.min(
    from.y,
    from.bar ? from.bar.y + from.bar.h - (distance === 0 ? RISE : 0) : from.y,
  );
  const into = distance === 0 ? 26 : 40 + 10 * (distance - 1);
  const onLast =
    to.bar &&
    to.bar.y +
      to.bar.h -
      Math.min(Math.max(0, to.bar.h - (distance === 0 ? 8 : 0)), into);
  const y2 = onLast === null ? to.y : Math.min(to.y, onLast);

  // The control points that take the curve's middle to the peak.
  const c = (peak - (x1 + x2) / 8) / 0.75;
  const c2 = c + s * THICK;
  const lean = distance === 0 ? (y1 - y2) * 0.22 : 0;
  const [ya, yb] = [y1 - lean, y2 + lean];
  const n = (v: number) => v.toFixed(1);
  const line: number[] = [];
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const u = 1 - t;
    const mix = (p0: number, p1: number, p2: number, p3: number) =>
      u ** 3 * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t ** 3 * p3;
    const mid = c + (s * THICK) / 2;
    line.push(mix(x1, mid, mid, x2), mix(y1, ya, yb, y2));
  }
  return {
    path:
      `M${n(x1)} ${n(y1)}C${n(c)} ${n(ya)} ${n(c)} ${n(yb)} ${n(x2)} ${n(y2)}` +
      `C${n(c2)} ${n(yb)} ${n(c2)} ${n(ya)} ${n(x1)} ${n(y1)}Z`,
    line,
  };
}
