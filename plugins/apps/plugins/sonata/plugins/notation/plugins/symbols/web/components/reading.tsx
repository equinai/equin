import {
  markBounds,
  type SheetMark,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import {
  SHEET_COLORS,
  type SheetPointer,
  type SheetReading,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { explain } from "../internal/explain";
import { markAt } from "../internal/mark-at";
import { ExplanationTip } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/web";

/** A mark wider than this has its words at the pointer, not at its middle. */
const WIDE = 1200;
/** The tint round the ink, in sheet units. */
const ROOM = 40;

/** What the sign, word or line at the pointer means. */
export function readSymbol({ line, x, y }: SheetPointer): SheetReading | null {
  const { system, scale } = line;
  const mark = markAt(system, x, y, scale);
  const explanation = mark && explain(mark, system, x);
  if (explanation === null) return null;
  const { x0, x1 } = markBounds(mark!);
  return {
    // One beam is eighths here and sixteenths there: its words tell them apart.
    id: JSON.stringify([
      "symbol",
      system.marks.indexOf(mark!),
      explanation.kind === "sign" ? explanation.name : "",
    ]),
    beside: true,
    under: () => <Tint mark={mark!} />,
    tip: {
      content: <ExplanationTip of={explanation} />,
      x: x1 - x0 > WIDE ? x : (x0 + x1) / 2,
      align: "center",
      above: "line",
    },
  };
}

/** The mark meant, tinted: its words are away from it, over the line. */
function Tint({ mark: { boxes, lines } }: { mark: SheetMark }) {
  return (
    <g opacity={0.28} data-sheet-symbol-tint="">
      {boxes.map((b, i) => (
        <rect
          key={i}
          x={b.x0 - ROOM}
          y={b.y0 - ROOM}
          width={b.x1 - b.x0 + 2 * ROOM}
          height={b.y1 - b.y0 + 2 * ROOM}
          rx={ROOM}
          fill={SHEET_COLORS.neutral}
        />
      ))}
      {lines.map((l, i) => (
        <polyline
          key={i}
          points={l.join(" ")}
          fill="none"
          stroke={SHEET_COLORS.neutral}
          strokeWidth={3 * ROOM}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </g>
  );
}
