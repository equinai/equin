import type { DependencyList } from "react";
import type {
  Sheet,
  SheetNote,
  SheetSystem,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import type { PrintedScore } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { useCursorSelector } from "@plugins/apps/plugins/sonata/plugins/session/web";
import { EARLY, momentAt, type SheetMoment } from "./internal/moments";
import type { SoundingAt } from "./internal/sounding";

/** One line of the sheet on screen, as an aid's layer gets it. */
export interface SheetLine {
  /** Index into `sheet.systems`. */
  readonly index: number;
  readonly system: SheetSystem;
  readonly sheet: Sheet;
  readonly printed: PrintedScore;
  /** Everything played, in order, on every line. */
  readonly moments: readonly SheetMoment[];
  /** What sounds at a beat, on every line. */
  readonly soundingAt: SoundingAt;
  /** The colour of a Score track. */
  readonly trackColor: (track: string) => string;
  /**
   * The colour of a printed note: that of the track playing it, which is not
   * always its staff's (a hand crosses to the other one).
   */
  readonly noteColor: (note: SheetNote) => string;
  /** The colour of a place on a staff where no note is. */
  readonly staffColor: (staff: number) => string;
  /** Px to a sheet unit. */
  readonly scale: number;
  /** Sheet units from the paper's edge to the line: its x runs from -gutter. */
  readonly gutter: number;
  /** The paper's width, in px: a strip under the line has all of it. */
  readonly paperWidth: number;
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

/**
 * What `selector` makes of the moment being played, by its index in
 * `line.moments`; `begun` once the playhead is past the song's first beat.
 * Re-renders only when the answer changes; `deps` as in `useCursorSelector`.
 */
export function useMomentSelector<T extends string | number | boolean | null>(
  line: SheetLine,
  selector: (current: number, begun: boolean) => T,
  deps: DependencyList,
): T {
  const { moments } = line;
  return useCursorSelector(
    (beat, position) =>
      selector(momentAt(moments, beat), position.repeat || beat > EARLY),
    [moments, ...deps],
  );
}
