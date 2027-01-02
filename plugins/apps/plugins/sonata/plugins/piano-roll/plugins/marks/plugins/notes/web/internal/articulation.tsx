import type { ReactNode } from "react";
import {
  SIGNS,
  type SignExplanation,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import type {
  LaidSign,
  RollSign,
  RollSpace,
} from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import type {
  Articulation,
  Note,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";

export const hasArticulation = (score: Score): boolean =>
  score.notes.some((n) => n.signs?.articulations !== undefined);

/** From the note down: how long it is held, then how hard it is struck. */
const ORDER = [
  "tenuto",
  "staccato",
  "staccatissimo",
  "accent",
  "marcato",
] as const satisfies readonly Articulation[];

/** Two written on one note mean something together. */
const TOGETHER: Readonly<Record<string, SignExplanation>> = {
  "tenuto staccato": SIGNS.tenutoStaccato,
  "staccato accent": SIGNS.accentStaccato,
  "staccato marcato": SIGNS.marcatoStaccato,
  "tenuto accent": SIGNS.tenutoAccent,
};

/** The touch of each note that has one, in the gap under its foot. */
export function articulationSigns(score: Score): RollSign[] {
  return score.notes.flatMap((note): RollSign[] => {
    const written = note.signs?.articulations;
    if (written === undefined) return [];
    const signs = ORDER.filter((a) => written.includes(a));
    const together = TOGETHER[signs.join(" ")];
    return signs.map((sign, i) => ({
      id: `${note.id}:${sign}`,
      from: note.start,
      to: note.start,
      layer: "over",
      lay: (space) =>
        layArticulation(
          space,
          note,
          sign,
          signs.slice(0, i),
          together ?? SIGNS[sign],
        ),
    }));
  });
}

/** Px each takes under the note, its gap to the one over it included. */
const HEIGHT: Readonly<Record<Articulation, number>> = {
  tenuto: 7,
  staccato: 9,
  staccatissimo: 11,
  accent: 13,
  marcato: 15,
};

function layArticulation(
  space: RollSpace,
  note: Note,
  sign: Articulation,
  over: readonly Articulation[],
  says: SignExplanation,
): LaidSign | null {
  const bar = space.noteToRect(note);
  if (bar === null) return null;
  const x = bar.x + bar.w / 2;
  const y = over.reduce((at, a) => at + HEIGHT[a], bar.y + bar.h);
  const { shape, half } = SHAPES[sign]({ x, y, w: bar.w, space });
  return {
    drawing: <g data-roll-articulation={sign}>{shape}</g>,
    boxes: [{ x0: x - half, y0: y + 2, x1: x + half, y1: y + HEIGHT[sign] }],
    lines: [],
    says,
  };
}

interface Place {
  readonly x: number;
  /** What it hangs under. */
  readonly y: number;
  readonly w: number;
  readonly space: RollSpace;
}

/** A filled sign, rimmed with the ground. */
const filled = ({ ink, ground }: RollSpace) => ({
  fill: ink,
  stroke: ground,
  strokeWidth: 3,
  paintOrder: "stroke",
});

/** An accent's chevron, pointing at the key. */
function chevron({ x, y, space }: Place, half: number, tall: number) {
  const d = `M${x - half} ${y + 4}L${x} ${y + 4 + tall}L${x + half} ${y + 4}`;
  const stroke = (color: string, width: number) => (
    <path
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={width}
      strokeLinejoin="round"
      strokeLinecap="round"
    />
  );
  return (
    <>
      {stroke(space.ground, 5)}
      {stroke(space.ink, 2.6)}
    </>
  );
}

const SHAPES: Readonly<
  Record<Articulation, (at: Place) => { shape: ReactNode; half: number }>
> = {
  staccato: ({ x, y, space }) => ({
    shape: <circle cx={x} cy={y + 6} r={2.9} {...filled(space)} />,
    half: 3,
  }),
  staccatissimo: ({ x, y, space }) => ({
    shape: (
      <path
        d={`M${x - 3.2} ${y + 3}h6.4l-3.2 8z`}
        strokeLinejoin="round"
        {...filled(space)}
      />
    ),
    half: 3,
  }),
  tenuto: ({ x, y, w, space }) => {
    // Shorter than its bar, or as long as a bar too thin for that.
    const half = Math.max(w / 2 - 3, Math.min(w / 2, 5));
    return {
      shape: (
        <rect
          x={x - half}
          y={y + 4}
          width={2 * half}
          height={3}
          {...filled(space)}
        />
      ),
      half,
    };
  },
  accent: (at) => {
    const half = Math.min(9, at.w / 2);
    return { shape: chevron(at, half, half), half };
  },
  marcato: (at) => {
    const half = Math.min(6, at.w / 2);
    return { shape: chevron(at, half, 11), half };
  },
};
