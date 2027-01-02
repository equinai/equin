import {
  DYNAMIC_SIGNS,
  dynamicSign,
  SIGNS,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import {
  MUSIC_FONT,
  WORDS_FONT,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";
import {
  rimmedInk,
  type LaidSign,
  type RollSign,
  type RollSpace,
} from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import type {
  Annotation,
  DynamicAnnotation,
  DirectionAnnotation,
  DynamicMark,
  HairpinAnnotation,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { hairpinEnds, standColumn, type Stood } from "./column";
import { explainWords, textWidth, wrap } from "./words";

const isDynamic = (a: Annotation): a is DynamicAnnotation =>
  a.type === "dynamic";
const isHairpin = (a: Annotation): a is HairpinAnnotation =>
  a.type === "hairpin";
const isExpression = (a: Annotation): a is DirectionAnnotation =>
  a.type === "direction" &&
  (a as DirectionAnnotation).data.about === "expression";

/** Whether the score says how loud, or how, to play. */
export const hasLoudness = (score: Score): boolean =>
  score.annotations.some(
    (a) => isDynamic(a) || isHairpin(a) || isExpression(a),
  );

/** A dynamic's signs in the music font. */
export const dynamicChars = (mark: DynamicMark): string =>
  DYNAMIC_SIGNS[mark] ??
  [...mark].map((letter) => DYNAMIC_SIGNS[letter] ?? "").join("");

/** The music font's em for a dynamic, in px, and its ink in ems. */
const SIGN = 34;
const SIGN_UP = 0.42;
const SIGN_DOWN = 0.2;
const LETTER_WIDTH = 0.3;
/** Half the open end of a hairpin. */
const OPEN = 12;
/** Words: their size and its least, a line's height in ems, its letters. */
const WORDS = 17;
const WORDS_LEAST = 13;
const LINE = 1.1;
const LETTERS = 10;

interface Words {
  readonly lines: readonly string[];
  readonly size: number;
}

/** Words in lines a column wide, smaller when one word is wider. */
function setWords(text: string, width: number): Words {
  const lines = wrap(text, LETTERS);
  const widest = Math.max(...lines.map((l) => textWidth(l, 1, "italic")));
  const size = Math.max(WORDS_LEAST, Math.min(WORDS, width / widest));
  return { lines, size };
}

/** The dynamics, hairpins and words of a score, in the loudness column. */
export function loudnessSigns(score: Score): RollSign[] {
  const own = score.annotations.map((a, i) => ({ a, id: `${i}` }));
  const dynamics = once(
    own.flatMap(({ a, id }) =>
      isDynamic(a) ? [{ id, beat: a.start, said: a.data.mark }] : [],
    ),
  );
  const words = once(
    own.flatMap(({ a, id }) =>
      isExpression(a) ? [{ id, beat: a.start, said: a.data.text }] : [],
    ),
  );
  // The signs of one space are laid together: each clears the others.
  const stood = perSpace(({ beatToY, column }) =>
    standColumn(
      [
        ...dynamics.map(({ id, beat }) => ({
          id,
          beat,
          kind: "dynamic" as const,
          height: SIGN * (SIGN_UP + SIGN_DOWN),
        })),
        ...words.map(({ id, beat, said }) => {
          const { lines, size } = setWords(said, column!.width);
          return {
            id,
            beat,
            kind: "words" as const,
            height: lines.length * LINE * size,
          };
        }),
      ],
      beatToY,
    ),
  );
  const hairpins = once(
    own.flatMap(({ a, id }) =>
      isHairpin(a)
        ? [
            {
              id,
              beat: a.start,
              end: a.end,
              said: a.data.direction,
            },
          ]
        : [],
    ),
  );
  const at = (
    { id, beat, end = beat }: { id: string; beat: number; end?: number },
    lay: (space: Column) => LaidSign,
  ): RollSign => ({
    id,
    from: beat,
    to: end,
    layer: "column",
    lay: (space) => (hasColumn(space) ? lay(space) : null),
  });
  return [
    // Under the signs: one inside a hairpin is read over its lines.
    ...hairpins.map((h) =>
      at(h, (space) =>
        layHairpin(
          space,
          h.said,
          hairpinEnds(
            { start: h.beat, end: h.end },
            stood(space).values(),
            space.beatToY,
          ),
        ),
      ),
    ),
    ...dynamics.map((d) =>
      at(d, (space) => layDynamic(space, d.said, stood(space).get(d.id)!)),
    ),
    ...words.map((w) =>
      at(w, (space) => layWords(space, w.said, stood(space).get(w.id)!)),
    ),
  ];
}

type Column = RollSpace & { readonly column: NonNullable<RollSpace["column"]> };
const hasColumn = (space: RollSpace): space is Column => space.column !== null;

/** Written for both hands, or by two parts at once, it is drawn once. */
function once<T extends { beat: number; end?: number; said: string }>(
  items: readonly T[],
): T[] {
  const seen = new Set<string>();
  return items.filter(({ beat, end = beat, said }) => {
    const key = [beat, end].map((b) => b.toFixed(3)).join() + said;
    return !seen.has(key) && seen.add(key);
  });
}

function perSpace<T>(make: (space: RollSpace) => T): (space: RollSpace) => T {
  const made = new WeakMap<RollSpace, T>();
  return (space) => {
    const found = made.get(space);
    if (found !== undefined) return found;
    const fresh = make(space);
    made.set(space, fresh);
    return fresh;
  };
}

const middle = ({ column }: Column) => column.x + column.width / 2;

function layDynamic(space: Column, mark: DynamicMark, at: Stood): LaidSign {
  const x = middle(space);
  const half = (mark.length * LETTER_WIDTH * SIGN) / 2;
  return {
    drawing: (
      <text
        x={x}
        y={at.foot - SIGN_DOWN * SIGN}
        fontFamily={MUSIC_FONT}
        fontSize={SIGN}
        textAnchor="middle"
        {...rimmedInk(space)}
        data-roll-dynamic={mark}
      >
        {dynamicChars(mark)}
      </text>
    ),
    boxes: [{ x0: x - half, y0: at.top, x1: x + half, y1: at.foot }],
    lines: [],
    says: dynamicSign(mark),
  };
}

function layWords(space: Column, text: string, at: Stood): LaidSign {
  const { lines, size } = setWords(text, space.column.width);
  const width = Math.max(...lines.map((l) => textWidth(l, size, "italic")));
  // One word wider than the column keeps to the lane.
  const x = Math.min(middle(space), space.width - width / 2 - 2);
  return {
    drawing: (
      <text
        fontFamily={WORDS_FONT}
        fontSize={size}
        fontStyle="italic"
        textAnchor="middle"
        {...rimmedInk(space)}
        data-roll-words={text}
      >
        {lines.map((line, i) => (
          <tspan
            key={i}
            x={x}
            y={at.foot - (lines.length - 1 - i + 0.25) * LINE * size}
          >
            {line}
          </tspan>
        ))}
      </text>
    ),
    boxes: [{ x0: x - width / 2, y0: at.top, x1: x + width / 2, y1: at.foot }],
    lines: [],
    says: explainWords(text),
  };
}

function layHairpin(
  space: Column,
  direction: HairpinAnnotation["data"]["direction"],
  { foot, top }: Stood,
): LaidSign {
  const x = middle(space);
  // Time runs up: a crescendo is the printed < turned to open upwards.
  const [open, point] = direction === "crescendo" ? [top, foot] : [foot, top];
  return {
    drawing: (
      <path
        d={`M${x - OPEN} ${open}L${x} ${point}L${x + OPEN} ${open}`}
        fill="none"
        stroke={space.ink}
        strokeWidth={1.6}
        strokeLinejoin="round"
        strokeLinecap="round"
        data-roll-hairpin={direction}
      />
    ),
    boxes: [{ x0: x - OPEN, y0: top, x1: x + OPEN, y1: foot }],
    lines: [],
    says: SIGNS[direction],
  };
}
