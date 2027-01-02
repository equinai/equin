// What stands where in the loudness column. Time runs up, so a sign stands on its
// beat and what is written with it stands on top of it.

/** A dynamic, or words, to stand in the column. */
export interface ColumnItem {
  readonly id: string;
  readonly beat: number;
  readonly kind: "dynamic" | "words";
  /** Px it takes upwards. */
  readonly height: number;
}

/** Where it stands: its foot, and its top above it (a smaller y). */
export interface Stood {
  readonly foot: number;
  readonly top: number;
}

/** Px between a beat's line and what stands on it, and between two of a stack. */
const LIFT = 3;
const GAP = 4;
/** The most px words are pushed off their beat, to clear what is under them. */
const PUSH = 44;

/**
 * Stand the items: each on its beat. Words written with a sign, or too close
 * after one, are pushed up over it, but not far; a dynamic leaves its beat only for
 * another written on it, as when two parts differ.
 */
export function standColumn(
  items: readonly ColumnItem[],
  beatToY: (beat: number) => number,
): ReadonlyMap<string, Stood> {
  const out = new Map<string, Stood>();
  const order = (i: ColumnItem) => (i.kind === "dynamic" ? 0 : 1);
  let taken = Infinity;
  let dynamic = { beat: -Infinity, top: 0 };
  for (const item of [...items].sort(
    (a, b) => a.beat - b.beat || order(a) - order(b),
  )) {
    const own = beatToY(item.beat) - LIFT;
    const foot =
      item.kind === "dynamic"
        ? item.beat - dynamic.beat < 1e-3
          ? dynamic.top - GAP
          : own
        : Math.max(own - PUSH, Math.min(own, taken - GAP));
    const top = foot - item.height;
    out.set(item.id, { foot, top });
    if (item.kind === "dynamic") dynamic = { beat: item.beat, top };
    taken = Math.min(taken, top);
  }
  return out;
}

/** Px a hairpin stops short of its beats, and of a sign standing at either. */
const SHORT = 6;
const CLEAR = 12;
/** A hairpin is at least this tall, whatever stands at its ends. */
const LEAST = 14;

/** The foot and the top of a hairpin, clear of what stands at its two ends. */
export function hairpinEnds(
  { start, end }: { start: number; end: number },
  stood: Iterable<Stood>,
  beatToY: (beat: number) => number,
): Stood {
  const [y0, y1] = [beatToY(start), beatToY(end)];
  let foot = y0 - SHORT;
  let top = y1 + SHORT;
  for (const s of [...stood].sort((a, b) => b.foot - a.foot)) {
    // Standing on its first beat, or reaching over it.
    if (s.foot >= foot - GAP && s.top < foot) foot = s.top - GAP;
    // Standing at its last beat.
    if (Math.abs(s.foot + LIFT - y1) < 2) top = y1 + CLEAR;
  }
  return foot - top >= LEAST
    ? { foot, top }
    : { foot: Math.max(y0, y1 + LEAST), top: y1 };
}
