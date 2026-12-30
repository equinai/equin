import type { CSSProperties, ReactNode } from "react";
import type { ControlSize } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import type { SortState } from "./use-data-table";
import type { Hook } from "@plugins/framework/plugins/hook-value/core";
import type { Activation } from "@plugins/primitives/plugins/link-gesture/core";
import type { StopActivation } from "@plugins/primitives/plugins/dom/plugins/focus-group/core";
import type { RowFoldTriggerProps } from "@plugins/primitives/plugins/virtual-rows/plugins/row-fold/web";

export interface ColumnDef<TRow> {
  id: string;
  /**
   * The column's header text. Absent or `""` ⇒ an UNLABELLED column: its header
   * cell renders empty (still sortable on click when the column has a `value`).
   * Under `columnHeader="first-group"`, the first labelled column is where the
   * first group's label stops spanning — see {@link DataTableColumnHeader}.
   */
  header?: string;
  /**
   * CSS grid track size for this column. Default `"auto"` (content-sized to the
   * widest cell, like a real table). e.g. `"12rem"` (fixed), `"minmax(0,1fr)"`
   * (absorbs leftover space + truncates), `"minmax(120px,200px)"`.
   * Header and body share one grid via subgrid, so alignment is automatic — no
   * `shrink-0` / `min-w-0` needed.
   */
  width?: string;
  /** Text alignment within the column (applies to header + cells). Default `"start"`. */
  align?: "start" | "end" | "center";
  value?: (row: TRow) => string | number | undefined;
  /**
   * Whether the header toggles sort on this column. Default: iff `value` is
   * given (the in-memory sort reads it). A controlled table whose sort runs
   * elsewhere (a server-ordered DataView) states it, since a column may show a
   * value it cannot be ordered by.
   */
  sortable?: boolean;
  cell?: (row: TRow) => ReactNode;
  /**
   * Whether this row's value is a number — a `soft` row's cell then takes the
   * DataView `cellNumeric` pick instead of `cell` (mono figures, where a theme
   * wants them). Ignored by the other presentations.
   */
  numeric?: (row: TRow) => boolean;
  /**
   * The column takes the table's spare room: laid out as `minmax(<w>, 1fr)`
   * where `<w>` is its stored width ({@link DataTableProps.columnWidths}), so
   * it grows into what the other columns leave and never shrinks below the
   * width the user gave it. Without a stored width its `width` track stands.
   * A table's title column.
   */
  grow?: boolean;
  /**
   * A column the user does not adjust from its header — a cover thumbnail: no
   * resize grip and no column menu (a click on its header sorts it, as in a
   * table without {@link DataTableProps.columnMenu}).
   */
  fixed?: boolean;
}

/**
 * What a header click offers when {@link DataTableProps.columnMenu} is passed:
 * the column's menu. Each handler present adds its items; the table renders
 * the menu (ui-kit's `DropdownMenu`, anchored on the header cell).
 */
export interface DataTableColumnMenu {
  /** Sort ascending / Sort descending — on a sortable column. The checked one
   *  reads `sortState`. */
  onSort?: (columnId: string, direction: "asc" | "desc") => void;
  /** Freeze up to here (this column's id) / Unfreeze columns (`null`, on the
   *  last frozen column) — offered where the table can scroll sideways. */
  onFreeze?: (columnId: string | null) => void;
  /** Hide the column. */
  onHide?: (columnId: string) => void;
}

/**
 * One group of rows for the interleaved group-header render mode. When
 * `DataTableProps.groups` is set, the table renders each group's caller-built
 * `header` as a full-span row inside the single subgrid (so columns stay aligned
 * across groups), then the group's rows when not `collapsed`. The header node is
 * fully owned by the caller (chevron, label, count, toggle) — the table stays
 * agnostic. A group holding more than `DATA_TABLE_VIRTUALIZE_THRESHOLD` rows
 * windows them on its own; its header and footer always stay mounted.
 */
export interface DataTableGroup<TRow> {
  /** Stable key (React key for the header row). */
  key: string;
  /**
   * Full-span header content, drawn from the group's fold trigger: the table
   * folds a group's rows (`row-fold`) and hands its header the trigger of
   * that fold (`aria-expanded` read from the open set the rows were folded
   * under) — spread it on the header's toggle. The caller owns the toggle's
   * click, chevron and count.
   */
  header: (trigger: RowFoldTriggerProps) => ReactNode;
  /** Hide this group's rows (the header still renders, to allow re-expanding). */
  collapsed: boolean;
  /**
   * Moves focus onto the header's toggle (the caller's, like `header`): where
   * focus falls when the group's focused row leaves — the group collapsing
   * folds its rows away. Absent: the row after it (focus-group's rescue).
   */
  focusHeader?: () => void;
  rows: readonly TRow[];
  /**
   * Optional full-span row after the group's rows (hidden with them when
   * `collapsed`). Caller-owned content, like `header` — data-view draws its fold
   * line here. A group with a footer is not empty even when `rows` is.
   */
  footer?: ReactNode;
  /**
   * The key of the group this one nests under (a forest-shaped grouping); it
   * must come earlier in `groups`. A nested group's header pins below its whole parent chain.
   */
  parentKey?: string;
  /**
   * Where the header draws. `"band"` (default): a full-span line of its own,
   * pinned while the group's rows scroll. `"margin"` (`soft` only): in the
   * leading margin of the group's first row, taking no line — for a header
   * that is one small mark (the group's icon). The table opens that margin
   * (`softGroupMargin`) ahead of EVERY row as soon as one group asks for it,
   * so titles stay aligned; it does not pin. A group with no row to sit
   * beside (collapsed, empty) needs `"band"`.
   */
  headerPlacement?: "band" | "margin";
}

/**
 * Where the column labels sit.
 *
 * - **`"row"`** (default) — one sticky column-header row above the body.
 * - **`"first-group"`** — no header row: in grouped mode the FIRST group's header
 *   becomes a subgrid row of its own. The group's label spans the leading tracks
 *   up to the first labelled column, and each labelled column's header sits in
 *   its own track (same subgrid, so it aligns with the cells by construction;
 *   sort-on-click is kept). Every other group header stays full-span. The labels
 *   are shown ONCE, as a caption over the first section, for a short sectioned
 *   list where a separate header row would cost a line per surface.
 *
 *   Falls back to `"row"` when there is nothing to put the labels on: ungrouped,
 *   or when the first column is itself labelled (the label would have no
 *   leading track to span).
 */
export type DataTableColumnHeader = "row" | "first-group";

/**
 * Row rhythm. `"comfortable"` (default) pads each row's block axis with the row
 * density token (`py-row`); `"compact"` reads the compact rung (`py-row-compact`,
 * the `padRowCompactY` density token) — for a dense surface such as a popover
 * list. The control density is a separate axis ({@link DataTableProps.controlSize}).
 */
export type DataTableDensity = "comfortable" | "compact";

/**
 * How the table looks.
 *
 * Whatever the look, the column labels take the DataView token group's
 * `columnHeader*` tokens (type pick, case, tracking, ink, sorted ink) and its
 * `sortIcon` (an unsorted column's arrow: `always`, `sorted` = never, `hover`).
 *
 * - **`"grid"`** (default) — the column-header row, a hairline under every row,
 *   a faint hover tint and an accent fill on the selected row.
 * - **`"outline"`** — a sidebar's look: no header row and no row rules; each
 *   row is a rounded pill tinted on hover, the selected one in the `--selected`
 *   tier (its text `--selected-foreground`, its secondary cells
 *   `--selected-meta-foreground`) — the tree row's tokens, so a table drawn as
 *   an outline reads like the tree it replaces.
 * - **`"soft"`** — borderless rows of a minimum height, a rounded hover fill,
 *   a hairline BETWEEN rows (hidden around the hovered one), one header row
 *   and an optional frame around the whole table — every metric from the
 *   DataView token group's `soft*` / `cell*`
 *   tokens (`ui/tokens/data-view`). Like `grid`, it scrolls sideways when its
 *   columns are wider than its box.
 */
export type DataTablePresentation = "grid" | "outline" | "soft";

/**
 * Rows that nest. `DataTable` never builds a tree: the caller passes the
 * already-flattened visible lines as `data` (in paint order — the table keeps
 * that order and never sorts or filters it) and this prop says how a line
 * differs from a flat row. The row-level wiring (drag source, drop zones, row
 * gestures, `data-tree-*` / ARIA attributes) arrives through
 * `useRowDecoration`, the same per-row seam a flat table's drag reorder uses.
 */
export interface DataTableTree<TRow> {
  /**
   * Wraps the first column's cell in the row's tree head — indent, guides,
   * disclosure. The returned node is the grid item, so it should be a box that
   * lets the cell shrink (`min-w-0`).
   */
  leading: (row: TRow, cell: ReactNode) => ReactNode;
  /**
   * A line drawn as ONE full-span row instead of cells — an open lazy row's
   * loading / failed / empty placeholder child. `null` → an ordinary row. A
   * full-span line takes no decoration, no actions and no selection.
   */
  fullSpan?: (row: TRow) => ReactNode | null;
  /**
   * Wraps the first column's header label in a depth-0 row's head geometry
   * (its lead inset and disclosure slot), so the label sits over the rows'
   * labels. Absent → at the cell's start.
   */
  headerLeading?: (label: ReactNode) => ReactNode;
  /**
   * How far this row's pill starts past the text edge (a CSS length), in `outline`
   * presentation: a tree whose rows' fills step in with their depth (the
   * tree's `--tree-pill-indent`). The `leading` head then pays only the rest
   * of its indent. Ignored in `grid` (a ruled row has no pill to move).
   */
  pillIndent?: (row: TRow) => string;
  /**
   * Several rows can be selected at once (a Finder-style row selection): the
   * grid says so (`aria-multiselectable`), and each row states its own
   * selection through its decoration's `selected`.
   */
  multiSelectable?: boolean;
}

/**
 * Checkbox multi-select over the table's rows, through the `multi-select`
 * primitive: the table mounts its provider (the range order is the rows as
 * painted), a `SelectionBar` above the rows, and a checkbox ahead of each row's
 * first cell — inside the tree head when the rows nest.
 */
export interface DataTableSelection {
  /** Bulk-action buttons in the `SelectionBar` (rendered inside the provider,
   *  so they may call `useMultiSelect()`). */
  actions?: ReactNode;
  /** What the selection is kept under — stable across a reload, unique
   *  among the tables of one place (`MultiSelectProvider`'s `keep`). */
  keep: string;
  /** Where the `SelectionBar` floats (its `placement`). Default `"top"`. */
  bar?: "top" | "bottom";
}

export interface DataTableProps<TRow> {
  data: readonly TRow[];
  columns: ColumnDef<TRow>[];
  /**
   * Optional grouped render: interleave caller-built full-span section headers
   * with their rows inside the single subgrid. When set, `data` is ignored for
   * body rows (the rows come from each group) and virtualization is disabled.
   */
  groups?: DataTableGroup<TRow>[];
  filter?: string;
  /**
   * Optional full-span row after the ungrouped body (the grouped twin is
   * `DataTableGroup.footer`). A table with a footer never shows `emptyLabel`:
   * the footer is content, and saying "No results" above it would be false.
   */
  footer?: ReactNode;
  rowKey: (row: TRow, index: number) => string;
  emptyLabel?: string;
  /**
   * Host-controlled sort. When provided (alongside `onToggleSort`), the table
   * reflects this sort state instead of owning it internally.
   */
  sortState?: SortState | null;
  /** Host-controlled sort toggle; pairs with `sortState`. */
  onToggleSort?: (columnId: string) => void;
  /**
   * What activating a row does — click, Enter or Space. A `LinkTarget` (an
   * opener's result, `openPane.to(…)`) makes the row a LINK: ⌘/Ctrl- and
   * middle-click open its `href()` in a new browser tab; a plain action only
   * runs on the plain gestures; `undefined` leaves that row inert. Present →
   * rows are clickable and focusable. A host that hands its items sealed
   * activations (DataView: `StopActivation`) passes them as they are — the
   * row is their focus stop.
   */
  rowActivation?: (row: TRow) => Activation | StopActivation | undefined;
  /**
   * The open gesture: double-click a row, or Enter on a focused row (Space then
   * still runs `rowActivation`). Distinct from the click — a file browser's
   * "click selects, double-click opens". Present → rows are focusable.
   */
  onRowOpen?: (row: TRow) => void;
  /**
   * Row key of the active/selected row. The matching row gets a persistent
   * `bg-accent` highlight. Compared against `rowKey(row, index)`.
   */
  selectedRowId?: string;
  /** Trailing per-row actions, hover-revealed in their own column. Called
   *  with the row's key (`rowKey`), never its index: a row's render must not
   *  depend on where it sits, or every row below a row that came or went would
   *  redraw (rows are memoized — see the plugin's CLAUDE.md). */
  rowActions?: (row: TRow, key: string) => ReactNode;
  /**
   * Trailing per-row actions that stay painted **at rest** (never revealed),
   * sharing the same reserved trailing track as {@link rowActions} and sitting
   * immediately before it. For an affordance important enough to be visible
   * without hovering (a Play button). The track is reserved whenever either is
   * present.
   */
  rowPersistentActions?: (row: TRow, key: string) => ReactNode;
  /**
   * CSS length the table's own sticky rows pin at, measured from the top of the
   * scroll viewport. Defaults to `"0px"` (flush to the top). Set this when a
   * sticky element sits ABOVE the table in the SAME scroll container (e.g. a
   * DataView's sticky toolbar) so the sticky column-header row stacks directly
   * below it instead of hiding behind it; group headers then stack below the
   * column header (offset by its measured height). Accepts any CSS length,
   * including a `var(...)` / `calc(...)` expression.
   */
  stickyHeaderOffset?: string;
  /**
   * Per-row decoration HOOK, called once per rendered row INSIDE the row
   * component (so the consumer may call hooks — e.g. `useRankSortableItem` for
   * drag reorder). Returns a ref + props spread + classes + style + in-row
   * overlay for the row element. Composes with windowing: a decorated row is still measured
   * and windowed. Inert when absent. The name must start with `use` (it is
   * invoked as a hook). Stable per mount. Called with the row's key, never
   * its index (see {@link rowActions}).
   */
  useRowDecoration?: Hook<
    (row: TRow, key: string) => DataTableRowDecoration | undefined
  >;
  /**
   * Row keys that must stay mounted when scrolled out of the window — an
   * in-flight drag source, whose `useDraggable` would otherwise unregister
   * mid-gesture and cancel the drop. Pass the active drag id while a drag is in
   * flight, nothing otherwise. Ignored in grouped (non-windowed) mode.
   */
  keepMountedRowKeys?: readonly string[];
  /**
   * Whether the body windows, decided by the caller for its whole surface
   * (data-view's `windowsSurface`: every row of every section, counted on the
   * server's counts so a loading surface never flips). `true` windows every
   * group's rows, however few; `false` draws every row. Absent: past
   * `VIRTUALIZE_THRESHOLD` rows — per group when grouped.
   */
  windows?: boolean;
  /**
   * The host's open disclosures the rows were flattened under, in its own key
   * space — a nested table's expanded node ids, the open fold lines. A change
   * of the rows that comes with a flip here folds (revealed rows grow in,
   * hidden ones fold out, the rows below slide — `row-fold`); so does a
   * group's `collapsed` flip, which the table tracks itself. Absent: only
   * group collapse folds.
   */
  openKeys?: ReadonlySet<string>;
  /**
   * What the rows are a window of (a view's filter, sort, search): while it
   * holds, rows that only leave the table fold out (`useRowFold`'s `query`).
   * Absent: they vanish at once.
   */
  query?: string;
  /** Control density for the table's controls/badges; defaults to compact (`xs`). */
  controlSize?: ControlSize;
  /** Where the column labels sit — see {@link DataTableColumnHeader}. Default `"row"`. */
  columnHeader?: DataTableColumnHeader;
  /** Row rhythm — see {@link DataTableDensity}. Default `"comfortable"`. */
  density?: DataTableDensity;
  /** How the table looks — see {@link DataTablePresentation}. Default `"grid"`. */
  presentation?: DataTablePresentation;
  /**
   * Where a row's hover-revealed actions (`rowActions`) draw. `"track"`
   * (default): in a trailing column of their own, held open at rest so they
   * cover nothing. `"overlay"`: over the row's trailing edge, masked by the
   * row's tint, no column held — for a table whose last column must end on the
   * row's edge. An `outline` always overlays. `rowPersistentActions` are
   * painted at rest and always take the track.
   */
  rowActionsPlacement?: "track" | "overlay";
  /**
   * Draw the column-header row. Default: yes in `grid`, no in `outline` (a
   * sidebar's look). An outline that keeps its column labels — a file
   * listing's Name / Modified / Size over tree rows — passes `true`: its
   * header then takes the outline rows' inset and geometry, and its columns
   * squeeze into the box (it never scrolls sideways). `false` drops the
   * labels in any presentation (nor does
   * `columnHeader="first-group"` put them on the first group). Every
   * presentation's labels take the DataView `columnHeader*` / `sortIcon`
   * tokens.
   */
  header?: boolean;

  /**
   * Rows that nest — see {@link DataTableTree}. Present → `data` (or each
   * group's `rows`) is the flattened visible tree, drawn in the order given, and
   * the grid is a `treegrid`. Absent → a flat table, unchanged.
   */
  tree?: DataTableTree<TRow>;
  /** Checkbox multi-select — see {@link DataTableSelection}. */
  selection?: DataTableSelection;
  /**
   * Each column's width in px, by column id — the caller's stored widths. A
   * column with one is laid out at exactly that width (`minmax(<w>px, 1fr)`
   * when it {@link ColumnDef.grow}s); one without keeps its `width` track.
   */
  columnWidths?: Readonly<Record<string, number>>;
  /**
   * The user resized a column: dragged its header's right edge (one call, on
   * release) or double-clicked it (fit to content). Present → every header
   * but a {@link ColumnDef.fixed} one carries the resize grip; the caller
   * stores the width and hands it back through `columnWidths`.
   */
  onColumnResize?: (columnId: string, px: number) => void;
  /**
   * How many leading columns stay in view while the table scrolls sideways
   * (each pinned at the summed width of the columns before it, the last one
   * casting an edge shadow once scrolled). Default `0`: nothing is sticky
   * sideways. Ignored in `outline`, which never scrolls sideways.
   */
  frozenColumns?: number;
  /**
   * The column menu a header click opens — see {@link DataTableColumnMenu}.
   * Absent → a header click sorts, as it always did.
   */
  columnMenu?: DataTableColumnMenu;
  /**
   * `data-part` names to stamp on the table's elements, so a caller with a
   * part vocabulary (data-view's `DataViewPart`) can address them — the
   * part-metrics diff measures them. Absent keys stamp nothing.
   */
  parts?: DataTableParts;
}

/**
 * The table elements a caller may name with a `data-part` attribute
 * ({@link DataTableProps.parts}). The table knows no vocabulary: each value is
 * the caller's.
 */
export interface DataTableParts {
  /** The table's box (the frame, in `soft`). */
  table?: string;
  /** The column-header row. */
  headerRow?: string;
  /** Each column label. */
  columnHeader?: string;
  /** Each body row. */
  row?: string;
  /** Each body cell. */
  cell?: string;
}

/**
 * Per-row decoration returned by `DataTableProps.useRowDecoration`. Applied to
 * the row element: a callback `ref` (drag source), arbitrary `props` spread
 * (drag attributes + listeners), extra `className`, inline `style` (a sortable
 * row's slide transform — a transform on a subgrid row leaves the column
 * tracks alone), and an in-row `overlay` (absolutely-positioned content — the
 * row is `relative`).
 */
export interface DataTableRowDecoration {
  ref?: (el: HTMLElement | null) => void;
  props?: Record<string, unknown>;
  className?: string;
  style?: CSSProperties;
  overlay?: ReactNode;
  /**
   * The row reads highlighted — a drop target under a drag — in the
   * presentation's own selected tint, which the sticky first cell follows.
   */
  highlighted?: boolean;
  /**
   * The row reads selected — in place of `rowKey(row) === selectedRowId` —
   * when the decoration knows better: a row of a multi-row selection. Absent →
   * the table's own answer.
   */
  selected?: boolean;
  /**
   * Wraps everything drawn INSIDE the row — its cells, its action clusters, its
   * overlay — so they render under a context the row provides (a nested row's
   * tree controls, read by `useOptionalRowControls` in a cell or an action).
   * Must add no DOM: the row's children are its subgrid's grid items.
   */
  provide?: (content: ReactNode) => ReactNode;
  /**
   * This row's revealed actions, in place of `rowActions(row)`, when the
   * decoration knows them better (a nested row's, computed from its tree
   * controls). `null` → the row has none, and no cluster is mounted for it
   * (an outline row, whose cluster is a pinned overlay, then costs nothing).
   * Absent → `rowActions(row)`.
   */
  actions?: ReactNode;
}
