import type { DataViewRowEntry } from "./types";

// Never exported: a value of `DrawnRows` can only come from this module.
const drawn: unique symbol = Symbol("data-view.drawn-rows");

/**
 * The rows a section or a fold row draws right now — what a bulk action in
 * its header may act on (`headerActions`, `foldBy.renderActions`). None while
 * it is folded, and never a row not loaded, nor one behind "Show more". Rows
 * scrolled off screen are drawn: the list lists them.
 *
 * A bulk action takes THIS, never ids or a value's name: a plain list of rows
 * is a type error, so an action cannot reach a row the user was not shown.
 * Narrow one with {@link narrowDrawnRows}.
 */
export interface DrawnRows<TRow = unknown> {
  readonly [drawn]: true;
  readonly rows: readonly TRow[];
}

/**
 * The rows `entries` draw as rows of their own. For DataView's own renderers
 * (the group header, the fold row), over the entries they draw — a surface is
 * handed the result. A fold row among them draws no row (its members are its
 * own action's), and rows attached beneath an entry are left out: whether
 * they are unfolded is not the entry's to say.
 */
export function drawnRowsOf<TRow>(
  entries: readonly DataViewRowEntry<TRow>[],
): DrawnRows<TRow> {
  return {
    [drawn]: true,
    rows: entries.flatMap((e) => (e.foldGroup === undefined ? [e.row] : [])),
  };
}

/** The drawn rows `keep` holds for: still only rows that are drawn. */
export function narrowDrawnRows<TRow>(
  from: DrawnRows<TRow>,
  keep: (row: TRow) => boolean,
): DrawnRows<TRow> {
  return { [drawn]: true, rows: from.rows.filter(keep) };
}
