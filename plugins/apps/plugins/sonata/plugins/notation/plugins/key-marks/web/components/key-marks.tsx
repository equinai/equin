import { memo, useMemo } from "react";
import { STAFF_STEP } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import {
  mixed,
  PaintedNotes,
  SHEET_COLORS,
  type SheetLayerProps,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { isAccidental } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { tintedRows } from "../internal/tint";

/** Barely off the ink: a black key is told by its head alone, never a ring. */
const MARK = {
  color: mixed(SHEET_COLORS.neutral, 58, SHEET_COLORS.ink),
  headOnly: true,
} as const;

/** The heads of the notes played on black keys. */
export const BlackKeys = memo(function BlackKeys({ line }: SheetLayerProps) {
  const { notes } = line.system;
  const marks = useMemo(
    () =>
      new Map(
        notes
          .filter((n) => isAccidental(n.note.midi))
          .map((n) => [n.note.id, MARK]),
      ),
    [notes],
  );
  return <PaintedNotes line={line} rank="marked" notes={marks} />;
});

/** The lines and spaces the key signature alters, tinted end to end. */
export const KeySignatureTint = memo(function KeySignatureTint({
  line: { system },
}: SheetLayerProps) {
  const rows = useMemo(() => tintedRows(system), [system]);
  return (
    <g
      data-sheet-tint={rows.length}
      fill={SHEET_COLORS.neutral}
      fillOpacity={0.085}
    >
      {rows.map(({ x, y, width }) => (
        <rect key={`${x} ${y}`} x={x} y={y} width={width} height={STAFF_STEP} />
      ))}
    </g>
  );
});
