/**
 * Slack the row must have beyond the exact fit before a folded ancestor comes
 * back. Without a margin, "fold" and "unfold" share their boundary condition
 * and a one-subpixel measurement disagreement flips the trail every frame.
 */
export const EXPAND_MARGIN_PX = 4;

/** A measured difference this small is a rounding artefact, not an overflow. */
export const SUBPIXEL_PX = 1;

/** What one fold decision reads, all in layout pixels. */
export interface FoldInput {
  /** How many leading ancestors are folded behind the overflow crumb now. */
  hidden: number;
  /** How many ancestors the trail has. */
  count: number;
  /** How far the leaf is cut: its `scrollWidth` past its `clientWidth`. */
  deficit: number;
  /** The row's free space past its last child. */
  free: number;
  /**
   * Each ancestor's width in the row when last seen — its crumb, its
   * separator and the gaps after them — by index; `undefined` for one never
   * seen on this trail.
   */
  widths: readonly (number | undefined)[];
  /** The overflow crumb's width the same way, once seen; `undefined` before. */
  foldUnit: number | undefined;
}

/**
 * How many leading ancestors to fold: the fewest that let the leaf stand
 * whole, so the ones nearest the page stay readable as long as there is room.
 *
 * - **Cut leaf** → fold the oldest visible ancestors until what they give back
 *   covers the cut (less the overflow crumb, when it is the first fold).
 * - **Room to spare** → bring folded ancestors back, nearest first, while the
 *   free space covers each one (the last one also returns the overflow crumb's
 *   width), keeping a margin.
 * - **A folded ancestor never seen on this trail** → show them all: the next
 *   pass measures them and folds again what really does not fit.
 */
export function planFold({
  hidden,
  count,
  deficit,
  free,
  widths,
  foldUnit,
}: FoldInput): number {
  if (deficit > SUBPIXEL_PX) {
    let next = hidden;
    let given = hidden === 0 ? -(foldUnit ?? 0) : 0;
    while (next < count && given < deficit) {
      given += widths[next] ?? 0;
      next += 1;
    }
    return next;
  }
  let next = hidden;
  let room = free - EXPAND_MARGIN_PX;
  while (next > 0) {
    const width = widths[next - 1];
    if (width === undefined) return 0;
    const cost = width - (next === 1 ? (foldUnit ?? 0) : 0);
    if (cost > room) break;
    room -= cost;
    next -= 1;
  }
  return next;
}

/**
 * How much of the trail's nearest context a pane title keeps before its
 * header's other occupants: the nearest ancestors, nearest first, while their
 * widths together stay within this many ems of the leaf's font. 12em, not the
 * leaf's 8em: an ancestor's width carries its separator and crumb padding
 * (~20px each at 13px), so 8em kept one short folder (`Library`) and folded
 * the next (`epot`) while a Filter field stayed inline; 12em keeps about
 * sixteen characters of names over two or three crumbs.
 */
export const CONTEXT_EM = 12;

/**
 * The nearest ancestors kept in the trail's narrowest form, and their width:
 * nearest first, while each one's last seen width still fits `budgetPx`.
 * Stops at an ancestor never seen on this trail (its width is not known yet;
 * the pass that shows it measures it, and the next report counts it).
 */
export function contextCrumbs(
  count: number,
  widths: readonly (number | undefined)[],
  budgetPx: number,
): { kept: number; px: number } {
  let kept = 0;
  let px = 0;
  while (kept < count) {
    const width = widths[count - 1 - kept];
    if (width === undefined || px + width > budgetPx) break;
    px += width;
    kept += 1;
  }
  return { kept, px };
}
