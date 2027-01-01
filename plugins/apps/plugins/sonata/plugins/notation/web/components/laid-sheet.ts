import type { SheetLine } from "../sheet-line";
import type { SheetAid } from "../use-sheet-aids";
import type { Paper } from "../internal/paper";

/** An engraved sheet on its paper, for either layout to put on the stage. */
export interface LaidSheet {
  readonly paper: Paper;
  /** At least one. */
  readonly lines: readonly SheetLine[];
  /**
   * Px each line takes, its aids' strips included. The same array as long as the
   * lines stand the same, whatever else changes: what lays them out keys on it.
   */
  readonly heights: readonly number[];
  /** The first bar of each line (`PlacedBar.bar`). */
  readonly firstBars: readonly number[];
  /** The aids in force, in order. */
  readonly aids: readonly SheetAid[];
  /** One of them keeps the sheet on the line being played. */
  readonly follow: boolean;
}
