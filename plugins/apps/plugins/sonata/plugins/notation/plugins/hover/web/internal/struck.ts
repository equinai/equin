import type {
  PlacedNote,
  SheetSystem,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";

/** Notes printed to be struck together, in both hands. */
export interface Struck {
  /** The first one's id: what tells it from another. */
  readonly id: string;
  readonly x0: number;
  readonly x1: number;
  /** From the highest down. */
  readonly notes: readonly PlacedNote[];
}

/** Onsets closer than this (beats) are one: voices round their tuplets apart. */
const TOGETHER = 1 / 64;

const read = new WeakMap<SheetSystem, readonly Struck[]>();

/**
 * The notes of a line by the moment they are struck, as printed: a repeat does
 * not count twice. A notehead tied from an earlier one is held, not struck: it
 * is left out, unless nothing else is there. An ornament stands for itself.
 */
export function struckOn(system: SheetSystem): readonly Struck[] {
  let all = read.get(system);
  if (all === undefined) {
    all = groups(system.notes);
    read.set(system, all);
  }
  return all;
}

function groups(notes: readonly PlacedNote[]): Struck[] {
  const inTime = [...notes].sort(
    (a, b) => a.note.bar - b.note.bar || a.note.beat - b.note.beat,
  );
  const out: PlacedNote[][] = [];
  const ornaments = new Map<string, PlacedNote[]>();
  let last: PlacedNote | null = null;
  for (const n of inTime) {
    if (n.note.grace) {
      const key = n.note.chord ?? n.note.id;
      const same = ornaments.get(key);
      if (same) same.push(n);
      else ornaments.set(key, [n]);
      continue;
    }
    if (
      last !== null &&
      last.note.bar === n.note.bar &&
      n.note.beat - last.note.beat < TOGETHER
    )
      out.at(-1)!.push(n);
    else out.push([n]);
    last = n;
  }
  return [...out, ...ornaments.values()].map((group) => {
    const struck = group.filter((n) => !n.note.tied);
    const shown = struck.length > 0 ? struck : group;
    return {
      id: shown[0]!.note.id,
      x0: Math.min(...shown.map((n) => n.x)),
      x1: Math.max(...shown.map((n) => n.x + n.w)),
      notes: shown.sort((a, b) => b.note.midi - a.note.midi),
    };
  });
}

/** How close to a notehead is on it, in sheet units. */
const ON_NOTE = { x: 30, y: 85 };

/**
 * The notes meant at a place: those of the notehead under it, else of the
 * moment nearest from side to side, whatever the height.
 */
export function struckAt(
  all: readonly Struck[],
  x: number,
  y: number,
): Struck | null {
  const exact = all.find((s) =>
    s.notes.some(
      (n) =>
        x > n.x - ON_NOTE.x &&
        x < n.x + n.w + ON_NOTE.x &&
        Math.abs(n.y - y) < ON_NOTE.y,
    ),
  );
  if (exact !== undefined) return exact;
  // Inside two at once, the one whose middle is nearer.
  const off = (s: Struck) =>
    Math.max(s.x0 - x, x - s.x1, 0) + Math.abs((s.x0 + s.x1) / 2 - x) / 1000;
  let best: Struck | null = null;
  for (const s of all) if (best === null || off(s) < off(best)) best = s;
  return best;
}
