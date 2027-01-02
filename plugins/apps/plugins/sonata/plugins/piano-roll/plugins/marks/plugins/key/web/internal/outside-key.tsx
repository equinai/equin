import {
  isAlter,
  outsideKeySign,
  type Alter,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import { MUSIC_FONT } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";
import {
  rimmedInk,
  type LaidSign,
  type RollSign,
  type RollSpace,
} from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import {
  keyFifths,
  keyFinder,
  signatureAlter,
  type Note,
  type PitchSpelling,
  type Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { ACCIDENTALS } from "./accidentals";

/** Whether the song has a key, at some point. */
export function hasKey(score: Score): boolean {
  return keyFinder(score)(Infinity) !== undefined;
}

/** Beats a written beat may be off by, got back from a strike's. */
const ROUNDING = 1e-6;

/** A note the signature does not give: what it writes, in a key of `fifths`. */
interface Outside {
  readonly step: PitchSpelling["step"];
  readonly alter: Alter;
  readonly fifths: number;
}

/**
 * Tells the notes of a score their key signature does not give, by the key where
 * they are written; `null` for the others, and for a strike that only repeats one.
 */
export function outsideKey(score: Score): (note: Note) => Outside | null {
  const keyAt = keyFinder(score);
  return (note) => {
    const key = keyAt(note.start - (note.offBeat ?? 0) + ROUNDING);
    const { spelling } = note;
    if (key === undefined || spelling === undefined || note.restrike)
      return null;
    const fifths = keyFifths(key);
    const { step, alter } = spelling;
    return alter === signatureAlter(fifths, step) || !isAlter(alter)
      ? null
      : { step, alter, fifths };
  };
}

/** An accidental for every note its key signature does not give. */
export function outsideKeySigns(score: Score): RollSign[] {
  const outside = outsideKey(score);
  return score.notes.flatMap((note): RollSign[] => {
    const found = outside(note);
    if (found === null) return [];
    const { step, alter, fifths } = found;
    const says = outsideKeySign({ step, alter }, note.pitch, fifths);
    return [
      {
        id: note.id,
        from: note.start,
        to: note.start,
        layer: "over",
        lay: (space) => layAccidental(space, note, alter, says),
      },
    ];
  });
}

/** Px between the accidental and its note, and its line over the note's foot. */
const GAP = 5;
const RISE = 10;

const sizeOf = ({ keyWidth }: RollSpace) =>
  Math.max(18, Math.min(36, keyWidth * 1.6));

/** Px from a note's foot to the top of its accidental, for what stands over it. */
export const accidentalTop = (space: RollSpace, alter: Alter): number =>
  RISE + ACCIDENTALS[alter].up * sizeOf(space);

/** Left of the note's foot, or right of it at the lane's edge. */
function layAccidental(
  space: RollSpace,
  note: Note,
  alter: Alter,
  says: LaidSign["says"],
): LaidSign | null {
  const bar = space.noteToRect(note);
  if (bar === null) return null;
  const size = sizeOf(space);
  const { char, width, up, down } = ACCIDENTALS[alter];
  const w = width * size;
  const left = bar.x - GAP - w;
  const x = left >= 0 ? left : bar.x + bar.w + GAP;
  const y = bar.y + bar.h - RISE;
  return {
    drawing: (
      <text
        x={x}
        y={y}
        fontFamily={MUSIC_FONT}
        fontSize={size}
        {...rimmedInk(space)}
        data-outside-key={note.id}
      >
        {char}
      </text>
    ),
    boxes: [{ x0: x, y0: y - up * size, x1: x + w, y1: y + down * size }],
    lines: [],
    says,
  };
}
