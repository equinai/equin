import type { ReactNode } from "react";

/**
 * What a record's opened detail is handed (`RowDetailOptions.detail`): the
 * way to move on to the next record, as the view draws them.
 */
export interface RowDetailControls<TRow = unknown> {
  /**
   * Close this record's detail and open the next drawn record's, revealing
   * it. Returns the key of the record opened, or `null` when there is none
   * (nothing changes then).
   *
   * Without `rank`: the record drawn right after this one (`null` on the
   * last). With `rank`: the record still waiting to be read — `rank(row)` is
   * `null` for a record to skip, else its tier; the lowest tier wins, and
   * within a tier the first record after this one, wrapping round to the
   * ones above it. A view read one answer at a time (a task's decisions)
   * moves on to the next record that needs the reader, not to the next one
   * drawn.
   */
  openNext: (rank?: (row: TRow) => number | null) => string | null;
}

/**
 * A record opened IN PLACE — one concept every view that can open a record
 * where it is drawn takes, under its own view options (`viewOptions.list`,
 * `viewOptions.gallery`), so a surface showing the same records as rows and
 * as cards opens them the same way in both:
 *
 * - the list draws the detail UNDER the row, the row staying its heading;
 * - the gallery draws the opened card as ONE full-width tile in the card's
 *   place in the grid (a one-line summary of the record over the detail),
 *   the other cards flowing around it.
 *
 * The surface supplies only the detail's content: the view draws the record
 * itself (its fields, item actions, selection), so opening a record never
 * drops an affordance the surface declared.
 */
export interface RowDetailOptions<TRow> {
  /**
   * The record's detail, drawn while it is open. Which records are open is
   * view state (the view's expand map, per surface, view instance and record;
   * or, under `detailExclusive`, the one open record kept with the view) —
   * never domain data.
   *
   * `controls` lets the detail move on: `openNext()` closes this detail and
   * opens the next record's, as drawn (a collapsed section's records
   * skipped), revealing it.
   */
  detail?: (row: TRow, controls: RowDetailControls<TRow>) => ReactNode;
  /**
   * The whole record is its detail's disclosure: activating it (a click,
   * Enter) opens or closes its detail, and it carries `aria-expanded`. It is
   * the record's ONE activation: beside a surface's own row activation (or
   * one a collection declares) it throws. The list draws a disclosure glyph
   * without it; a gallery card has no glyph place, so there `detail` needs it.
   */
  detailOnActivate?: boolean;
  /**
   * At most one record's detail is open: opening one closes the open one. The
   * open record is ONE value the view keeps as view state of its place
   * (`DataViewRenderProps.keep`), not entries of the expand map. Needs
   * `detail`.
   */
  detailExclusive?: boolean;
  /**
   * The record whose detail a move into the view asked to show: once a
   * record of this key is drawn, its detail opens and it is scrolled into
   * view — on mount, and again each time the id changes (the same id again
   * does nothing, so the user closing it keeps it closed). Needs `detail`.
   */
  openRowId?: string;
}

/**
 * The record `openNext` opens after `key` in `order` (the records as drawn):
 * see {@link RowDetailControls.openNext}. `undefined` when there is none, or
 * when `key` is not drawn.
 */
export function nextDetailEntry<E extends { key: string; row: unknown }>(
  order: readonly E[],
  key: string,
  rank: ((row: unknown) => number | null) | undefined,
): E | undefined {
  const at = order.findIndex((r) => r.key === key);
  if (at === -1) return undefined;
  if (rank === undefined) return order[at + 1];
  let best: { entry: E; tier: number } | undefined;
  // After this record first, then wrapping round: the first of a tier wins it.
  for (let i = 1; i < order.length; i++) {
    const entry = order[(at + i) % order.length]!;
    const tier = rank(entry.row);
    if (tier === null) continue;
    if (best === undefined || tier < best.tier) best = { entry, tier };
  }
  return best?.entry;
}
