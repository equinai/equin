import {
  alteredLetters,
  clefAt,
  naturalMidi,
  spelledName,
  STAFF_SPACE,
  STAFF_STEP,
  type SheetSystem,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import type {
  KeyLight,
  LineKeys,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { isAccidental } from "@plugins/apps/plugins/sonata/plugins/score/core";

/** A lit key: its row, and where its middle stands from the row's. */
export interface SideLight {
  readonly row: number;
  readonly black: boolean;
  /** Steps of the staff from the row, downwards. */
  readonly off: number;
  readonly color: string;
  readonly look: KeyLight["look"];
  /** Written beside it, when it has room. */
  readonly name: string | null;
}

/** The keys beside one staff. A row is one white key: a line or a space. */
export interface SideStaff {
  readonly staff: number;
  /** y of row 0, the staff's top line. */
  readonly top: number;
  readonly first: number;
  readonly last: number;
  /** Rows with a black key on their upper edge. */
  readonly blacks: readonly number[];
  /** Rows that are a C, with its octave. */
  readonly octaves: readonly { row: number; octave: number }[];
  readonly lights: readonly SideLight[];
}

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/**
 * The piano beside a line, read at `keys.x`: under the clef in force there, and
 * moved by the octave sign of what is lit.
 */
export function sideKeys(
  system: Pick<SheetSystem, "staves" | "notes">,
  keys: LineKeys,
  neutral: string,
): SideStaff[] {
  const { staves } = system;
  return staves.flatMap((st, i) => {
    const topLine = clefAt(st, keys.x);
    if (topLine === null) return [];
    const lit =
      keys.kind === "notes"
        ? keys.lights.filter((l) => l.staff === st.staff)
        : [];
    const shift = lit[0]?.octaveShift ?? 0;
    const diatonic = (row: number) => topLine + shift - row;

    // Down to half way to the next staff, or as far as the notes go.
    const between = (a: number, b: number) =>
      Math.floor((staves[b]!.top - staves[a]!.bottom) / STAFF_SPACE - 0.5);
    const rows = [
      ...system.notes
        .filter((n) => n.note.staff === st.staff)
        .map((n) => Math.round((n.y - st.top) / STAFF_STEP)),
      ...lit.map((l) => diatonic(0) - l.diatonic),
    ];
    const lines = Math.round((st.bottom - st.top) / STAFF_STEP);
    const first = i > 0 ? -between(i - 1, i) : Math.min(-4, ...rows) - 1;
    const last =
      i < staves.length - 1
        ? lines + between(i, i + 1)
        : Math.max(lines + 4, ...rows) + 1;

    const blacks: number[] = [];
    const octaves: { row: number; octave: number }[] = [];
    for (let row = first; row <= last; row++) {
      // No black key above an E or a B.
      if (row > first && ![2, 6].includes(mod(diatonic(row), 7)))
        blacks.push(row);
      if (mod(diatonic(row), 7) === 0)
        octaves.push({ row, octave: diatonic(row) / 7 });
    }

    const lights: SideLight[] = [];
    const light = (
      row: number,
      alter: number,
      paint: Pick<SideLight, "color" | "look">,
      name: string | null,
    ) => {
      const midi = naturalMidi(diatonic(row)) + alter;
      const black = isAccidental(midi);
      // The white key it is, or the one a black key stands on the edge above:
      // B sharp and F double sharp are white keys of other rows.
      const white = [-2, -1, 0, 1, 2].find(
        (d) => naturalMidi(diatonic(row + d)) === (black ? midi - 1 : midi),
      )!;
      const off = black ? white - 0.5 : white;
      // Two voices on one key are one key: the brightest, which comes first.
      if (lights.some((l) => l.row + l.off === row + off)) return;
      lights.push({ row, black, off, ...paint, name });
    };
    const named: number[] = [];
    for (const l of lit) {
      const row = diatonic(0) - l.diatonic;
      const free = !named.some((r) => Math.abs(r - row) < 2);
      if (free) named.push(row);
      light(row, l.alter, l, free ? spelledName(l, { octave: false }) : null);
    }
    if (keys.kind === "signature") {
      const letters = alteredLetters(keys.fifths);
      for (let row = first; row <= last; row++)
        if (letters.includes(mod(diatonic(row), 7)))
          light(
            row,
            Math.sign(keys.fifths),
            { color: neutral, look: "full" },
            null,
          );
    }
    return [
      {
        staff: st.staff,
        top: st.top,
        first,
        last,
        blacks,
        octaves: octaves.filter(
          ({ row }) => !named.some((r) => Math.abs(r - row) < 2),
        ),
        lights,
      },
    ];
  });
}
