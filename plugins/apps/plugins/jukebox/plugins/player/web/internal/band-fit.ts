/**
 * How the player band fits its own width: `row` — one line, the switches in
 * words; `icons` — one line, the switches as icons; `stacked` — the transport
 * on a line of its own under the song, the switches as icons.
 */
export type BandFit = "row" | "icons" | "stacked";

/** Below this, the switches' words no longer fit beside a centred transport
 *  (with Play here and Save drawn too). */
export const ROW_MIN_PX = 960;
/** Below this, a long caption leaves the song's title no room on one line. */
export const LINE_MIN_PX = 760;

export function bandFit(width: number): BandFit {
  // Not measured yet (the first measure lands before paint).
  if (width === 0 || width >= ROW_MIN_PX) return "row";
  return width >= LINE_MIN_PX ? "icons" : "stacked";
}
