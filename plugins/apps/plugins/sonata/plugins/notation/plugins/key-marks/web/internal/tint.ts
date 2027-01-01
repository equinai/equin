import {
  clefAt,
  keyAlter,
  keyAt,
  STAFF_STEP,
  type SheetSystem,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";

/** One line or space of a staff, along which the key signature holds. */
export interface TintedRow {
  readonly x: number;
  readonly width: number;
  readonly y: number;
}

/** Narrower than this it is a sliver between two signs, not a place for notes. */
const LEAST = 400;

/**
 * The lines and spaces the key signature alters, one ledger space on either
 * side included, each cut where a clef or a key changes.
 */
export function tintedRows(
  system: Pick<SheetSystem, "staves" | "musicX">,
): TintedRow[] {
  return system.staves.flatMap((st) => {
    // What opens the line holds from its very start.
    const cuts = [
      st.x0,
      ...st.clefs.slice(1).map((c) => c.x),
      ...st.keys.map((k) => k.x).filter((x) => x > system.musicX),
      st.x1,
    ].sort((a, b) => a - b);
    const rows = Math.round((st.bottom - st.top) / STAFF_STEP);
    return cuts.slice(0, -1).flatMap((x, i) => {
      const width = cuts[i + 1]! - x;
      const topLine = clefAt(st, x + 1);
      const fifths = keyAt(system, st, x + 1);
      if (width < LEAST || topLine === null || fifths === 0) return [];
      return Array.from({ length: rows + 3 }, (_, r) => r - 1)
        .filter((row) => keyAlter(fifths, topLine - row) !== 0)
        .map((row) => ({ x, width, y: st.top + (row - 0.5) * STAFF_STEP }));
    });
  });
}
