import { WORDS_FONT } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";
import {
  rimmedInk,
  type RollSign,
} from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import type {
  Annotation,
  DirectionAnnotation,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { explainWords, textWidth } from "./words";

const isTempo = (a: Annotation): a is DirectionAnnotation =>
  a.type === "direction" && (a as DirectionAnnotation).data.about === "tempo";

export const hasTempoWords = (score: Score): boolean =>
  score.annotations.some(isTempo);

const SIZE = 15;
/** Px from the lane's left edge, past the pedal line, and over the beat's line,
 * where the chord's tag stands. */
const LEFT = 14;
const LIFT = 30;

/** The words about speed, at the left of the notes. */
export function tempoSigns(score: Score): RollSign[] {
  const words = score.annotations.filter(isTempo);
  return words.map(({ start, data: { text } }, i): RollSign => {
    const under = words
      .slice(0, i)
      .filter((w) => Math.abs(w.start - start) < 1e-3).length;
    // As printed: a speed is set in bold, a change of it in italics.
    const style = /^\p{Lu}/u.test(text) ? "bold" : "italic";
    const says = explainWords(text);
    return {
      id: `${i}`,
      from: start,
      to: start,
      layer: "over",
      lay: (space) => {
        // No room for words where there is none for the loudness column.
        if (space.column === null) return null;
        const y = space.beatToY(start) - LIFT - under * SIZE * 1.3;
        return {
          drawing: (
            <text
              x={LEFT}
              y={y}
              fontFamily={WORDS_FONT}
              fontSize={SIZE}
              fontWeight={style === "bold" ? "bold" : undefined}
              fontStyle={style === "italic" ? "italic" : undefined}
              {...rimmedInk(space)}
              opacity={0.8}
              data-roll-tempo={text}
            >
              {text}
            </text>
          ),
          boxes: [
            {
              x0: LEFT,
              y0: y - SIZE * 0.75,
              x1: LEFT + textWidth(text, SIZE, style),
              y1: y + SIZE * 0.25,
            },
          ],
          lines: [],
          says,
        };
      },
    };
  });
}
