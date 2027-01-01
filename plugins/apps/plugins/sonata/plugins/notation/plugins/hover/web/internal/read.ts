import {
  staffSpot,
  type PlacedNote,
  type StaffKey,
  type StaffSpot,
  type SystemStaff,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import type { SheetPointer } from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { struckAt, struckOn } from "./struck";

/** The three aids, by the ids of their switches. */
export const HOVER = {
  /** Name the note, the line or the space at the pointer. */
  name: "hover-name",
  /** Show every note struck together, in both hands. */
  together: "hover-together",
  /** Show what the key signature alters. */
  signature: "hover-signature",
} as const;

/** What the pointer is on, as the aids that are on read it. */
export type Pointed =
  | { kind: "signature"; staff: SystemStaff; key: StaffKey }
  | {
      kind: "notes";
      /** From the highest down. */
      notes: readonly PlacedNote[];
      /** The one at the pointer's height. */
      focus: PlacedNote | null;
      /** The line or space at the pointer's height, when no note is there. */
      spot: PointedSpot | null;
    }
  | { kind: "spot"; x: number; spot: PointedSpot };

export interface PointedSpot extends StaffSpot {
  staff: number;
}

// In sheet units, off proto-1798804415-u92s0x.
/** Around the signs of a key signature. */
const SIGNS = { before: 70, after: 40, beyond: 250 };
/** How far from a staff its lines and spaces still go on. */
const LEDGERS = 420;
/** As far from a note as this is its height. */
const LEVEL = 50;
/** The music is read from a little before its first note to past the last. */
const MUSIC = { before: 200, after: 100 };

export function pointedAt({
  line,
  x,
  y,
  isOn,
  explained,
}: SheetPointer): Pointed | null {
  const { system } = line;
  const { staves, musicX, width } = system;

  if (isOn(HOVER.signature))
    for (const staff of staves)
      for (const key of staff.keys)
        if (
          key.fifths !== 0 &&
          x > key.x - SIGNS.before &&
          x < key.x1 + SIGNS.after &&
          y > staff.top - SIGNS.beyond &&
          y < staff.bottom + SIGNS.beyond
        )
          return { kind: "signature", staff, key };

  const together = isOn(HOVER.together);
  const names = isOn(HOVER.name);
  const nearest = nearestStaff(staves, y);
  if ((!together && !names) || nearest === null) return null;

  const spotAt = (at: number): PointedSpot | null => {
    if (
      !names ||
      explained ||
      y < nearest.top - LEDGERS ||
      y > nearest.bottom + LEDGERS
    )
      return null;
    const spot = staffSpot(system, nearest, at, y);
    return spot && { ...spot, staff: nearest.staff };
  };
  const inMusic = x >= musicX - MUSIC.before && x <= width + MUSIC.after;
  const struck = inMusic ? struckAt(struckOn(system), x, y) : null;
  if (struck === null) {
    const spot = x > 0 && x < width ? spotAt(x) : null;
    return spot && { kind: "spot", x, spot };
  }

  const level = struck.notes.reduce((a, b) =>
    Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a,
  );
  const focus = names && Math.abs(level.y - y) <= LEVEL ? level : null;
  return {
    kind: "notes",
    notes: together ? struck.notes : [level],
    focus,
    spot: focus === null ? spotAt(struck.x0 + 1) : null,
  };
}

function nearestStaff(
  staves: readonly SystemStaff[],
  y: number,
): SystemStaff | null {
  const off = (s: SystemStaff) => Math.abs((s.top + s.bottom) / 2 - y);
  return staves.reduce<SystemStaff | null>(
    (a, b) => (a === null || off(b) < off(a) ? b : a),
    null,
  );
}
