import type {
  Sheet,
  SheetSystem,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import type { PrintedScore } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { useCursorSelector } from "@plugins/apps/plugins/sonata/plugins/session/web";
import { momentAt, type SheetMoment } from "./internal/moments";

/** One line of the sheet on screen, as an aid's layer gets it. */
export interface SheetLine {
  /** Index into `sheet.systems`. */
  readonly index: number;
  readonly system: SheetSystem;
  readonly sheet: Sheet;
  readonly printed: PrintedScore;
  /** Everything played, in order, on every line. */
  readonly moments: readonly SheetMoment[];
  /** Px to a sheet unit. */
  readonly scale: number;
  /** Sheet units from the paper's edge to the line: its x runs from -gutter. */
  readonly gutter: number;
}

/**
 * The moment being played when it is on `line`, else `null`. Re-renders only
 * when it changes. One without `strikes` is a rest: nothing to play.
 */
export function useLineMoment(line: SheetLine): SheetMoment | null {
  const { moments, index } = line;
  return useCursorSelector(
    (beat) => {
      const moment = moments[momentAt(moments, beat)];
      return moment?.line === index ? moment : null;
    },
    [moments, index],
  );
}
