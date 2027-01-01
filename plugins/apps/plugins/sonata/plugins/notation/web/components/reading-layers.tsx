import { useLayoutEffect, useMemo, useRef } from "react";
import { Placed } from "@plugins/primitives/plugins/css/plugins/coords/web";
import { Surface } from "@plugins/primitives/plugins/css/plugins/surface/web";
import type { SheetLine } from "../sheet-line";
import { useLineReading, type SheetReading } from "../sheet-reading";
import { PaintedNotes } from "./painted-notes";

/** Px kept between a tip and the edges of the paper and of the stage. */
const EDGE = 4;

/** What the reading draws in the line's SVG, behind the ink. */
export function ReadingUnder({ line }: { line: SheetLine }) {
  const reading = useLineReading(line)?.reading;
  const notes = useMemo(() => reading?.paint?.(line), [reading, line]);
  if (reading === undefined) return null;
  return (
    <>
      {reading.under?.(line)}
      {notes !== undefined && (
        <PaintedNotes line={line} rank="pointed" notes={notes} />
      )}
    </>
  );
}

/** The reading's words, over the line they are about. */
export function ReadingTip({ line }: { line: SheetLine }) {
  const at = useLineReading(line);
  const tip = at?.own ? at.reading.tip : undefined;
  return tip === undefined ? null : (
    <Tip key={at!.reading.id} line={line} tip={tip} />
  );
}

function Tip({
  line: { scale, gutter, system, paperWidth },
  tip,
}: {
  line: SheetLine;
  tip: NonNullable<SheetReading["tip"]>;
}) {
  const ref = useRef<HTMLElement>(null);
  const x = (tip.x + gutter) * scale;
  const bottom = tip.above === "line" ? EDGE : (tip.above - system.top) * scale;
  // Kept on the paper and on the stage: its size is known once it is drawn.
  useLayoutEffect(() => {
    const el = ref.current!;
    const { offsetWidth: width } = el;
    const left = tip.align === "center" ? x - width / 2 : x;
    const kept = Math.max(EDGE, Math.min(left, paperWidth - width - 2 * EDGE));
    const stage = el.closest(".sonata-sheet-stage");
    const cut =
      stage === null
        ? 0
        : stage.getBoundingClientRect().top +
          EDGE -
          el.getBoundingClientRect().top;
    el.style.translate = `${kept}px ${Math.max(0, cut)}px`;
  }, [x, bottom, tip, paperWidth]);
  return (
    <Placed
      ref={ref}
      x={{ start: 0 }}
      y={{ end: `calc(100% - ${bottom}px)` }}
      layer="float"
      decorative
      data-sheet-tip=""
    >
      <Surface level="overlay" className="sonata-sheet-tip">
        {tip.content}
      </Surface>
    </Placed>
  );
}
