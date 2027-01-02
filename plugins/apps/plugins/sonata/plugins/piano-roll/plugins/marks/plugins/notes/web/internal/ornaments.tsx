import { MUSIC_FONT } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";
import {
  SIGNS,
  type SignExplanation,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import {
  groupBy,
  rimmedInk,
  type LaidSign,
  type RollSign,
  type RollSpace,
} from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import {
  accidentalTop,
  outsideKey,
} from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/plugins/key/web";
import type {
  Note,
  Ornament,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";

export const hasOrnaments = (score: Score): boolean =>
  score.notes.some(
    ({ signs }) =>
      signs !== undefined &&
      (signs.ornament !== undefined ||
        signs.grace !== undefined ||
        signs.rolled !== undefined ||
        signs.fermata === true),
  );

/** Trills, mordents, turns, grace notes, rolled chords and fermatas. */
export function ornamentSigns(score: Score): RollSign[] {
  const outside = outsideKey(score);
  return [
    ...score.notes.flatMap(({ signs, ...rest }): RollSign[] => {
      const note: Note = rest;
      const at = (
        kind: string,
        lay: (space: RollSpace) => LaidSign | null,
      ): RollSign => ({
        id: `${note.id}:${kind}`,
        from: note.start,
        to: note.start + note.duration,
        layer: "over",
        lay,
      });
      const { ornament } = signs ?? {};
      const accidental = outside(note);
      return [
        ...(ornament
          ? [
              at("ornament", (space) =>
                layOrnament(
                  space,
                  note,
                  ornament,
                  // Over the accidental beside the same foot.
                  accidental
                    ? accidentalTop(space, accidental.alter) + 5
                    : ORNAMENT_RISE,
                ),
              ),
            ]
          : []),
        ...(signs?.fermata
          ? [at("fermata", (space) => layFermata(space, note))]
          : []),
      ];
    }),
    ...graces(score).map(({ note, slashed }): RollSign => ({
      id: `${note.id}:grace`,
      from: note.start,
      to: note.start + note.duration,
      layer: "over",
      lay: (space) => layGrace(space, note, slashed),
    })),
    ...rolls(score).map((chord): RollSign => {
      const starts = chord.map((n) => n.start);
      return {
        id: `${chord[0]!.id}:rolled`,
        from: Math.min(...starts),
        to: Math.max(...starts),
        layer: "over",
        lay: (space) => layRoll(space, chord),
      };
    }),
  ];
}

// --- Trill, mordent, turn ----------------------------------------------------

const SIGN = 30;
const ORNAMENT_RISE = 8;
/** Each sign in the music font, its ink in ems, and its meaning. */
const ORNAMENTS: Readonly<
  Record<
    Ornament,
    { char: string; width: number; up: number; says: SignExplanation }
  >
> = {
  trill: { char: "\uE566", width: 0.4, up: 0.39, says: SIGNS.trill },
  turn: { char: "\uE567", width: 0.46, up: 0.24, says: SIGNS.turn },
  "inverted-turn": {
    char: "\uE568",
    width: 0.46,
    up: 0.24,
    says: SIGNS.invertedTurn,
  },
  "inverted-mordent": {
    char: "\uE56C",
    width: 0.48,
    up: 0.25,
    says: SIGNS.shortTrill,
  },
  mordent: { char: "\uE56D", width: 0.48, up: 0.32, says: SIGNS.mordent },
};

/** Left of the note, `rise` px over its foot; right of it at the lane's edge. */
function layOrnament(
  space: RollSpace,
  note: Note,
  ornament: Ornament,
  rise: number,
): LaidSign | null {
  const bar = space.noteToRect(note);
  if (bar === null) return null;
  const { char, width, up, says } = ORNAMENTS[ornament];
  const w = width * SIGN;
  const left = bar.x - 8 - w;
  const x = left >= 0 ? left : bar.x + bar.w + 8;
  const y = bar.y + bar.h - rise;
  return {
    drawing: (
      <text
        x={x}
        y={y}
        fontFamily={MUSIC_FONT}
        fontSize={SIGN}
        {...rimmedInk(space)}
        data-roll-ornament={ornament}
      >
        {char}
      </text>
    ),
    boxes: [{ x0: x, y0: y - up * SIGN, x1: x + w, y1: y }],
    lines: [],
    says,
  };
}

// --- Fermata -----------------------------------------------------------------

const FERMATA = { char: "\uE4C0", size: 26, width: 0.62, up: 0.37 };
/** Dark on a bar, whose colours are all light. */
const ON_BAR = "#11150c";

/** In the bar's end, or over it when the bar is too small to hold it. */
function layFermata(space: RollSpace, note: Note): LaidSign | null {
  const bar = space.noteToRect(note);
  if (bar === null) return null;
  const { char, size } = FERMATA;
  const [w, h] = [FERMATA.width * size, FERMATA.up * size];
  const fits = bar.w >= w + 4 && bar.h >= 40;
  const x = bar.x + bar.w / 2 - w / 2;
  const y = fits ? bar.y + Math.min(34, bar.h - 20) : bar.y - 6;
  return {
    drawing: (
      <text
        x={x}
        y={y}
        fontFamily={MUSIC_FONT}
        fontSize={size}
        {...(fits ? { fill: ON_BAR } : rimmedInk(space))}
        data-roll-fermata=""
      >
        {char}
      </text>
    ),
    boxes: [{ x0: x, y0: y - h, x1: x + w, y1: y }],
    lines: [],
    says: SIGNS.fermata,
  };
}

// --- Grace notes -------------------------------------------------------------

/** The beat a note is written on, wherever it is struck. */
const writtenBeat = (n: Note): number => n.start - (n.offBeat ?? 0);

const keyOf = (track: string, beat: number, pitch: number): string =>
  `${track}:${Math.round(beat * 1e4)}:${pitch}`;

/** The notes of a score that are grace notes: each is written on its main note's beat. */
export function graces(score: Score): { note: Note; slashed: boolean }[] {
  const mains = score.notes.filter((n) => n.signs?.grace !== undefined);
  if (mains.length === 0) return [];
  const written = groupBy(
    score.notes.filter((n) => !n.restrike),
    (n) => keyOf(n.track, writtenBeat(n), n.pitch),
  );
  const found = new Map<Note, boolean>();
  for (const main of mains)
    for (const { interval, slashed } of main.signs!.grace!) {
      const there =
        written.get(
          keyOf(main.track, writtenBeat(main), main.pitch + interval),
        ) ?? [];
      const note = there.find((n) => n !== main && !found.has(n));
      if (note !== undefined) found.set(note, slashed);
    }
  return [...found].map(([note, slashed]) => ({ note, slashed }));
}

/** It has a bar of its own: a stroke through it when it is printed with one. */
function layGrace(
  space: RollSpace,
  note: Note,
  slashed: boolean,
): LaidSign | null {
  const bar = space.noteToRect(note);
  if (bar === null) return null;
  const foot = bar.y + bar.h;
  const y = foot - Math.min(bar.h, 14) / 2;
  const [x0, x1] = [bar.x - 3, bar.x + bar.w + 3];
  const line = [x0, y + 7, x1, y - 7] as const;
  return {
    drawing: slashed ? (
      <g data-roll-grace={note.id} strokeLinecap="round">
        <path d={path(line)} stroke={space.ground} strokeWidth={4} />
        <path d={path(line)} stroke={space.ink} strokeWidth={1.6} />
      </g>
    ) : null,
    boxes: [{ x0: bar.x, y0: bar.y, x1: bar.x + bar.w, y1: foot }],
    lines: [],
    says: SIGNS.grace,
  };
}

const path = ([x0, y0, x1, y1]: readonly [number, number, number, number]) =>
  `M${x0} ${y0}L${x1} ${y1}`;

// --- Rolled chords -----------------------------------------------------------

/** The notes of each rolled chord: a loop copy has the ids of its song's. */
export function rolls(score: Score): Note[][] {
  const chords = groupBy(
    score.notes.filter((n) => n.signs?.rolled !== undefined),
    (n) => `${n.signs!.rolled}:${Math.round(writtenBeat(n) * 1e4)}`,
  );
  return [...chords.values()].filter((chord) => chord.length > 1);
}

const WAVE = 8;

/** A wave under the chord, pointing the way it is rolled. */
function layRoll(space: RollSpace, chord: readonly Note[]): LaidSign | null {
  const bars = chord.flatMap((n) => space.noteToRect(n) ?? []);
  if (bars.length < 2) return null;
  const x0 = Math.min(...bars.map((b) => b.x));
  const x1 = Math.max(...bars.map((b) => b.x + b.w));
  const y = Math.max(...bars.map((b) => b.y + b.h)) + 7;
  const byPitch = chord.toSorted((a, b) => a.pitch - b.pitch);
  const down = byPitch.at(-1)!.start < byPitch[0]!.start;
  const waves = Math.max(1, Math.floor((x1 - x0 - 2) / WAVE));
  const wave =
    `M${x0} ${y}` +
    Array.from(
      { length: waves },
      (_, k) => `q${WAVE / 2} ${k % 2 ? 6 : -6} ${WAVE} 0`,
    ).join("");
  const end = x0 + waves * WAVE;
  const tip = down
    ? `M${x0 + 5} ${y - 5}l-6 5l6 5`
    : `M${end - 5} ${y - 5}l6 5l-6 5`;
  const stroke = (color: string, width: number) => (
    <path
      d={wave + tip}
      fill="none"
      stroke={color}
      strokeWidth={width}
      strokeLinecap="round"
    />
  );
  return {
    drawing: (
      <g data-roll-rolled={down ? "down" : "up"}>
        {stroke(space.ground, 5)}
        {stroke(space.ink, 2.2)}
      </g>
    ),
    boxes: [{ x0, y0: y - 5, x1, y1: y + 5 }],
    lines: [],
    says: down ? SIGNS.rolledDown : SIGNS.rolled,
  };
}
