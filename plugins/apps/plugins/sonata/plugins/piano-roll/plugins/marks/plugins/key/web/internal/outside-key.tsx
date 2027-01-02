import {
  isAlter,
  outsideKeySign,
  type Alter,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import { MUSIC_FONT } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";
import type {
  LaidSign,
  RollSign,
  RollSpace,
} from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import {
  keyFifths,
  keyFinder,
  signatureAlter,
  type Note,
  type Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { ACCIDENTALS } from "./accidentals";

/** Whether the song has a key, at some point. */
export function hasKey(score: Score): boolean {
  return keyFinder(score)(Infinity) !== undefined;
}

/** Beats a written beat may be off by, got back from a strike's. */
const ROUNDING = 1e-6;

/**
 * An accidental for every note its key signature does not give: one for all the
 * strikes of a note, by the key where it is written.
 */
export function outsideKeySigns(score: Score): RollSign[] {
  const keyAt = keyFinder(score);
  return score.notes.flatMap((note): RollSign[] => {
    const key = keyAt(note.start - (note.offBeat ?? 0) + ROUNDING);
    const { spelling } = note;
    if (key === undefined || spelling === undefined || note.restrike) return [];
    const fifths = keyFifths(key);
    const { step, alter } = spelling;
    if (alter === signatureAlter(fifths, step) || !isAlter(alter)) return [];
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

/** Left of the note's foot, or right of it at the lane's edge. */
function layAccidental(
  space: RollSpace,
  note: Note,
  alter: Alter,
  says: LaidSign["says"],
): LaidSign | null {
  const bar = space.noteToRect(note);
  if (bar === null) return null;
  const size = Math.max(18, Math.min(36, space.keyWidth * 1.6));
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
        fill={space.ink}
        // A rim of the ground, so it reads over the notes and rules it crosses.
        stroke={space.ground}
        strokeWidth={4}
        strokeLinejoin="round"
        paintOrder="stroke"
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
