import type { SheetLayerProps } from "../slots";
import { useLineMoment } from "../sheet-line";

/** Sheet units the band reaches past the notes and the staves. */
const REACH = { x: 95, y: 250 };

/**
 * The coloured band over the notes to play. It glides along a line and is
 * drawn anew on the next: it never slides back across the sheet.
 */
export function SheetBand({ line }: SheetLayerProps) {
  const moment = useLineMoment(line);
  const { staves } = line.system;
  const first = staves[0];
  const last = staves.at(-1);
  if (moment === null || first === undefined || last === undefined) return null;
  // Nothing to play: the staves shown rest.
  if (moment.strikes.length === 0) return null;
  const top = Math.min(first.top, moment.top) - REACH.y;
  const bottom = Math.max(last.bottom, moment.bottom) + REACH.y;
  const x = moment.x0 - REACH.x;
  const width = moment.x1 - moment.x0 + 2 * REACH.x;
  return (
    <rect
      className="sonata-sheet-band"
      // As CSS, which is what its transition runs on.
      style={{ x: `${x}px`, width: `${width}px` }}
      y={top}
      height={bottom - top}
      rx={70}
    />
  );
}
