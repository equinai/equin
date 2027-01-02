import { Icon } from "@plugins/ui/plugins/icons/web";
import "./data-table.css";
import {
  Fragment,
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  cn,
  ControlSizeProvider,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  SingleLineProvider,
  railCellProps,
  railSpaceProps,
  useSidewaysScroll,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { useDragGesture } from "@plugins/primitives/plugins/dom/plugins/movable/web";
import { zLayerClass } from "@plugins/primitives/plugins/css/plugins/z-layers/web";
import {
  RowActions,
  rowActionsAnchor,
} from "@plugins/primitives/plugins/row-actions/web";
import {
  useVirtualRows,
  virtualKeyProps,
} from "@plugins/primitives/plugins/virtual-rows/web";
import {
  useRowFold,
  type RowFold,
  type RowFoldProps,
  type RowFoldTriggerProps,
  type RowFoldWithDisclosures,
} from "@plugins/primitives/plugins/virtual-rows/plugins/row-fold/web";
import {
  Sticky,
  stickyOffsetPx,
} from "@plugins/primitives/plugins/css/plugins/sticky/web";
import {
  StickyStack,
  StickyStackBranch,
  StickyStackItem,
} from "@plugins/primitives/plugins/css/plugins/sticky/plugins/stack/web";
import { useElementSize } from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import {
  rolePickClass,
  rolePickScope,
  Text,
} from "@plugins/primitives/plugins/css/plugins/text/web";
import { DATA_VIEW_PICKS } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Placed } from "@plugins/primitives/plugins/css/plugins/coords/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import {
  MultiSelectWithBar,
  SelectionActionsRelay,
  SelectionCheckbox,
  useTouchSelection,
  type TouchSelectionProps,
} from "@plugins/primitives/plugins/multi-select/web";
import type {
  ColumnDef,
  DataTableColumnMenu,
  DataTableGroup,
  DataTableParts,
  DataTablePresentation,
  DataTableProps,
  DataTableRowDecoration,
  DataTableSelection,
  DataTableTree,
} from "./types";
import { useDataTable } from "./use-data-table";
import {
  PART_OWED_END,
  PART_OWED_START,
  partOutEdgeEndVar,
  partOutEdgeStartVar,
  partOwedEndVar,
  partOwedStartVar,
} from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";
import { frozenLeftVar, useColumnFit } from "./use-column-fit";
import { usePinnedTracks } from "./use-pinned-tracks";
import type { Activation } from "@plugins/primitives/plugins/link-gesture/core";
import type { StopActivation } from "@plugins/primitives/plugins/dom/plugins/focus-group/core";
import {
  FocusFallback,
  FocusGroup,
  useActivationStop,
  useFocusSequence,
  useJoinedRef,
} from "@plugins/primitives/plugins/dom/plugins/focus-group/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import type { Hook } from "@plugins/framework/plugins/hook-value/core";

/** An outline's header: a tree row tall, its rule under it. */
const OUTLINE_HEADER_CLASS = "min-h-tree-row";
/**
 * A column label's cell, in every presentation (the grid's header row, the
 * first group's labels, an outline's and a soft table's header): the DataView
 * `columnHeader` pick (its rung, emphasis and family — the band the labels sit
 * in carries the scope, `HEADER_SCOPE`), cased (`columnHeaderCase`), tracked
 * and inked by tokens (`ui/tokens/data-view`), so a table that is not a
 * DataView's — Studio's contribution tables, Debug's — takes the same look.
 * The full rung, never its compact step: the table's `xs` control size is
 * about its controls, not this label.
 */
const HEADER_CELL_CLASS = cn(
  rolePickClass(DATA_VIEW_PICKS.columnHeader.fallback, false),
  "[@container_style(--column-header-case:upper)]:uppercase tracking-column-header text-column-header-ink",
);
const HEADER_SCOPE = rolePickScope(DATA_VIEW_PICKS.columnHeader);
/** The sorted column's label ink — and a sortable label's, while hovered. */
const HEADER_SORTED_CLASS = "text-column-header-sorted-ink";
const HEADER_SORTABLE_CLASS =
  "group/column-header cursor-pointer select-none hover:text-column-header-sorted-ink";
/** A soft row's cell: the DataView `cell` pick (scoped on the row), in the
 *  `cellInk` (default the row's own). A cell whose value is a number
 *  (`ColumnDef.numeric`) takes the `cellNumeric` pick, scoped on a box-less
 *  wrapper of its own (the role-pick class reads the vars it inherits; an
 *  engine without CSS `if()` needs them on an ancestor). */
const SOFT_CELL_CLASS = cn(
  rolePickClass(DATA_VIEW_PICKS.cell.fallback, false),
  "text-cell-ink",
);
const SOFT_NUMERIC_CELL_CLASS = cn(
  rolePickClass(DATA_VIEW_PICKS.cellNumeric.fallback, false),
  "text-cell-ink",
);
const SOFT_ROW_SCOPE = rolePickScope(DATA_VIEW_PICKS.cell);
const SOFT_NUMERIC_SCOPE = rolePickScope(DATA_VIEW_PICKS.cellNumeric);
/**
 * An unsorted column's arrow, by the `sortIcon` token: `always` shows it
 * (faint), `sorted` never, `hover` (the default) only while its label is
 * hovered. Style queries, so a theme switches it without a re-render.
 */
const SORT_ICON_UNSORTED_CLASS = cn(
  "text-muted-foreground/40",
  "[@container_style(--sort-icon:sorted)]:hidden",
  "[@container_style(--sort-icon:hover)]:opacity-0 [@container_style(--sort-icon:hover)]:text-muted-foreground [@container_style(--sort-icon:hover)]:group-hover/column-header:opacity-100",
);

const arrowDownwardIcon = symbol("arrow-downward");
const arrowUpwardIcon = symbol("arrow-upward");
const unfoldMoreIcon = symbol("unfold-more");
const pushPinIcon = symbol("push-pin");
const keepOffIcon = symbol("keep-off");
const fitWidthIcon = symbol("fit-width");
const visibilityOffIcon = symbol("visibility-off");

/** The narrowest a user can drag a column: its header label, but never below
 *  this. */
const MIN_COLUMN_PX = 48;

/** A decoration without `provide`: the row's content as is. */
const identity = (content: ReactNode): ReactNode => content;

/** No-op decoration hook so `DataTableRow` always calls a hook unconditionally
 *  (rules-of-hooks), whether or not the consumer supplied `useRowDecoration`. */
const useNoRowDecoration = (): DataTableRowDecoration | undefined => undefined;

/** Above this row count the table windows its rows via the shared virtualizer
 *  (keeps the subgrid + sticky header; only the visible slice is in the DOM).
 *  Smaller tables keep the plain map — no virtualizer overhead. Exported because
 *  a drag-reordering consumer must know whether the body windows to decide
 *  whether its `RankReorderProvider` needs `measuringAlways`. */
export const VIRTUALIZE_THRESHOLD = 40;

/** The trailing row-actions track's name among the pinned tracks. */
const ACTIONS_TRACK_ID = "\u0000actions";

/**
 * Compose two callback refs into one, STABLE while both are. A row can be a
 * drag source (decoration ref) AND a virtualizer measurement target (measure
 * ref) at the same time, and a DOM node takes one `ref`. A new composed
 * function per render would make React detach the old one (`null`) and attach
 * the new one on every commit — and a ref that writes state (the column fit's
 * grid) would then update on every commit, a render loop as soon as anything
 * else re-renders the table. Lift this into a primitive if a second caller
 * needs it.
 */
function useComposedRef<E extends Element>(
  a: ((el: E | null) => void) | undefined,
  b: ((el: E | null) => void) | undefined,
): ((el: E | null) => void) | undefined {
  const both = useCallback(
    (el: E | null) => {
      a?.(el);
      b?.(el);
    },
    [a, b],
  );
  if (!a) return b;
  if (!b) return a;
  return both;
}

/** The windowed body's first guess, px per row — replaced before paint by a
 *  probed real row, then by the first row measured (`useVirtualRows`). A soft
 *  row is taller: its `softRowH` default (3rem). */
const ROW_ESTIMATE: Record<DataTablePresentation, number> = {
  grid: 36,
  outline: 36,
  soft: 48,
};

/**
 * The hairline BETWEEN soft rows: a row's `::before` along its top edge, drawn
 * only when the line above it is a soft row too (never under the header or a
 * group band), from `softRuleStart` to `softRuleEnd` short of the end, in `softRuleInk` at
 * `softRuleOpacity` — and hidden on the hovered row and the row after it, so
 * the hover fill reads as one rounded shape.
 */
const SOFT_RULE =
  "before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-soft-rule-ink before:opacity-soft-rule before:ms-soft-rule before:me-soft-rule before:hidden [[data-soft-row]+&]:before:block [[data-soft-row]+&]:hover:before:hidden [[data-soft-row]:hover+&]:before:hidden";

/**
 * A row's look per presentation. `grid` is the table's own (a hairline under
 * every row, a faint hover tint, an accent fill when selected); `outline` is the
 * tree row's pill, on the tree row's tokens. Each tint co-publishes itself as
 * `--scrim` (the colour a pinned action cluster's mask paints), and the selected
 * pill publishes `--row-meta` for its secondary text — the `Row` contract.
 */
/** A row selected on touch (multi-select's `data-touch-selected`): the
 *  primary mixed into its tint — Android's highlight, standing in for the
 *  checkbox touch never draws. */
const TOUCH_SELECTED_TINT =
  "data-[touch-selected]:[--dt-row-tint:color-mix(in_oklab,var(--primary)_15%,transparent)]";

const ROW_LOOK: Record<
  DataTablePresentation,
  { base: string; hover: string; selected: string; touchSelected: string }
> = {
  // The grid row paints its tint through `--dt-row-tint` rather than a `bg-*`
  // class, so the sticky first cell — which must be opaque to cover the
  // columns scrolling under it — paints the SAME tint over the surface.
  grid: {
    base: "col-span-full grid grid-cols-subgrid items-center border-b border-border/30 text-caption [background-color:var(--dt-row-tint)]",
    hover:
      "hover:[--dt-row-tint:color-mix(in_oklab,var(--accent)_30%,transparent)]",
    selected: "[--dt-row-tint:var(--accent)]",
    touchSelected: TOUCH_SELECTED_TINT,
  },
  // Borderless, a minimum height, its own padding and corners, the hairline
  // between rows; tinted through `--dt-row-tint` like the grid row.
  soft: {
    base: `col-span-full grid grid-cols-subgrid items-center min-h-soft-row p-soft-row rounded-soft-row [background-color:var(--dt-row-tint)] ${SOFT_RULE}`,
    // `--scrim`: what an overlaid actions cluster masks with (shown on hover).
    hover:
      "hover:[--dt-row-tint:var(--soft-row-hover-fill)] hover:[--scrim:var(--soft-row-hover-fill)]",
    selected: "[--dt-row-tint:var(--soft-row-selected-fill)]",
    touchSelected: TOUCH_SELECTED_TINT,
  },
  // The hover tint applies only to a row that is not selected, so a selected
  // row does not hover to a different tone. In an app sidebar's icon rail
  // the row is its glyph, a rail cell (see the row), as a tree row is.
  outline: {
    base: "col-span-full grid grid-cols-subgrid items-center rounded-md min-h-tree-row text-body rail:[--tree-indent:0px] rail:[--tree-pill-indent:0px] rail:[--tree-row-pad-start:0px]",
    hover: "hover:bg-accent hover:[--scrim:var(--accent)]",
    selected:
      "bg-selected-fill text-selected-foreground [--scrim:var(--selected-fill)] [--row-meta:var(--selected-meta-foreground)]",
    touchSelected:
      "data-[touch-selected]:bg-primary/15 data-[touch-selected]:[--scrim:color-mix(in_oklab,var(--primary)_15%,var(--background))]",
  },
};
/** A decoration's `highlighted` row (a drop target): the accent tint. */
const ROW_HIGHLIGHT: Record<DataTablePresentation, string> = {
  grid: "[--dt-row-tint:var(--accent)]",
  soft: "[--dt-row-tint:var(--accent)]",
  outline: "bg-accent [--scrim:var(--accent)]",
};

/** The inline inset every subgrid row takes: what is still owed here (the
 *  surface parts' edge protocol, `--part-owed-*` — what the `text` placement,
 *  `part-at-text`, pays: 0 in a region that paid, the surface's text distance
 *  in one that did not, the pane's edge in a bare pane, the chrome pad outside
 *  every surface). */
const OWED_START = PART_OWED_START;
const OWED_END = PART_OWED_END;
/**
 * An outline row is the tree row's pill ON the text edge: what is owed is its margin
 * (the pill starts where a `part-at-text` band's content does), and the pill
 * pads its own content by the tree row's inset — so its label sits where a
 * `TreeRowChrome` row's does.
 */
const OUTLINE_INSET: CSSProperties = {
  marginInline: `${OWED_START} ${OWED_END}`,
  paddingInline: "var(--space-xs)",
};
/** A nested outline row: its tree head pays the lead inset itself (the tree
 *  row's `--tree-row-pad-start`, inside its indent), so the pill pads only its
 *  trailing edge. */
const OUTLINE_INSET_NESTED: CSSProperties = {
  ...OUTLINE_INSET,
  paddingInline: "0 var(--space-xs)",
};
/**
 * A frozen cell reaches over the column gap on its right (negative margin,
 * paid back as padding), so nothing scrolling under it shows beside it while
 * it is pinned; the first column's also reaches over its row's owed inset on
 * the left, its content still on the text edge. Column 0 pins at 0, every other
 * frozen column at the summed width of the columns before it
 * (`frozenLeftVar`, measured by `useColumnFit`).
 */
const FROZEN_GAP: CSSProperties = {
  marginRight: "calc(-1 * var(--space-sm))",
  paddingRight: "var(--space-sm)",
};
/** What a row pays, for the cells inside it: a row is a follower, so inside
 *  it nothing is owed any more. Declared on the grid (the row's parent), where
 *  `--part-owed-*` is still what the row will pay. */
const dtRowPadStartVar = defineScriptVar({
  name: "--dt-row-pad-start",
  reach: "subtree",
  why: "written on the grid, read by each row's frozen lead cell, which reaches back over the inset its row paid",
});
const ROW_PAD_START = "var(--dt-row-pad-start)";
const LEAD_EDGE: CSSProperties = {
  ...FROZEN_GAP,
  marginLeft: `calc(-1 * ${ROW_PAD_START})`,
  paddingLeft: ROW_PAD_START,
};
/** A body row's frozen cell: opaque — the surface, under the row's own tint —
 *  so it matches the row at rest, hovered, selected or highlighted. */
const FROZEN_FILL: CSSProperties = {
  backgroundColor: "var(--chrome-mask)",
  backgroundImage:
    "linear-gradient(var(--dt-row-tint, transparent), var(--dt-row-tint, transparent))",
};

/**
 * The width column `index` takes laid out as `max-content`: the widest content
 * it draws (header label and the rows in the DOM), whatever truncates it now —
 * the grid's tracks swapped for one synchronous layout read, then put back.
 */
function maxContentTrackPx(
  grid: HTMLElement,
  index: number,
  tracks: readonly string[],
): number {
  const previous = grid.style.gridTemplateColumns;
  const probe = [...tracks];
  probe[index] = "max-content";
  grid.style.gridTemplateColumns = probe.join(" ");
  const px = parseFloat(
    getComputedStyle(grid).gridTemplateColumns.split(" ")[index] ?? "0",
  );
  grid.style.gridTemplateColumns = previous;
  return px;
}

/** How many leading columns pin: `frozenColumns`, clamped to the columns — in
 *  a grid table only (a soft row pads itself; an outline never scrolls
 *  sideways). */
function frozenCountOf(
  presentation: DataTablePresentation,
  frozenColumns: number,
  columnCount: number,
): number {
  if (presentation !== "grid") return 0;
  return Math.max(0, Math.min(frozenColumns, columnCount));
}

/** Frozen column `c`'s edge style: where it pins, and what it reaches over. */
function frozenEdge(c: number): CSSProperties {
  return c === 0
    ? LEAD_EDGE
    : { ...FROZEN_GAP, left: `var(${frozenLeftVar(c)}, 0px)` };
}
/** A frozen body cell: its edge, filled. */
function frozenCell(c: number): CSSProperties {
  return { ...frozenEdge(c), ...FROZEN_FILL };
}
/**
 * A soft table's box sits on the text edge (what is owed, as a margin, like
 * an outline pill) and PAYS it for everything inside it: the grid publishes
 * nothing owed, so its rows, group bands and footers pay no inset again — the
 * frame (its padding) and each row's own padding are the inset.
 */
const SOFT_BOX: CSSProperties = { marginInline: `${OWED_START} ${OWED_END}` };
/** The inline inset the enclosing region already PAID on each side: how far
 *  out its edge is from the table's box (the edge protocol's
 *  `--part-out-edge-*`: 0 in a region that owes, under a padder, or with no
 *  region at all). */
const PAID_START = "var(--part-out-edge-start)";
const PAID_END = "var(--part-out-edge-end)";
/**
 * A grid / outline table's box in a region that paid its inset (a pane's
 * `flow` body, a detail-sections card): it cancels what
 * was paid (a negative margin, to the region's edge) and hands it back as OWED,
 * so every `part-at-text` row spans the region — its fill and rules full-bleed —
 * and pays the inset as padding, its text still on the text edge. Where nothing was
 * paid the margin is 0 and the owed value is the region's own: the table is
 * unchanged there.
 */
const dtBleedStartVar = defineScriptVar({
  name: "--dt-bleed-start",
  reach: "subtree",
  why: "written on the table's box, read below it by the .dt-grid's padding, each full-span row's margin and the last-rule style query (data-table.css)",
});
const dtBleedEndVar = defineScriptVar({
  name: "--dt-bleed-end",
  reach: "subtree",
  why: "written on the table's box, read below it by the .dt-grid's padding and each full-span row's margin (data-table.css)",
});
const dtOwedStartVar = defineScriptVar({
  name: "--dt-owed-start",
  reach: "subtree",
  why: "written on the table's box, read by the grid below it, which hands it to its rows as what they owe (--part-owed-start)",
});
const dtOwedEndVar = defineScriptVar({
  name: "--dt-owed-end",
  reach: "subtree",
  why: "written on the table's box, read by the grid below it, which hands it to its rows as what they owe (--part-owed-end)",
});
const REGION_BLEED: CSSProperties = {
  marginInline: `calc(-1 * ${PAID_START}) calc(-1 * ${PAID_END})`,
  // What was cancelled, for the grid and its rows (data-table.css): the grid
  // pads by it and every row bleeds by it, so no column moves.
  ...dtBleedStartVar.style(PAID_START),
  ...dtBleedEndVar.style(PAID_END),
  // What the rows owe once the box stepped out: what it cancelled plus what
  // was owed already. Computed HERE, on the box above the grid that
  // publishes it: an element cannot read `--part-owed-*` and redeclare it at
  // once (the device `Part.Full` uses).
  ...dtOwedStartVar.style(`calc(${PAID_START} + ${OWED_START})`),
  ...dtOwedEndVar.style(`calc(${PAID_END} + ${OWED_END})`),
};
/** The owed half, on the grid INSIDE the bled box: declared on the box itself
 *  it would be what the box's own margin reads (a var resolves against its
 *  element's declaration), cancelling nothing. */
const REGION_OWED: CSSProperties = {
  // In the edge protocol's terms: the grid's content edge is the region's
  // (nothing left to step out by), and its rows owe what the box computed.
  ...partOutEdgeStartVar.style("0px"),
  ...partOutEdgeEndVar.style("0px"),
  ...partOwedStartVar.style("var(--dt-owed-start)"),
  ...partOwedEndVar.style("var(--dt-owed-end)"),
};
const SOFT_GRID_RAIL: CSSProperties = {
  ...partOwedStartVar.style("0px"),
  ...partOwedEndVar.style("0px"),
};
/** The soft header's inline inset: its rows' own padding, so labels sit over
 *  their cells. */
const SOFT_HEADER_INSET: CSSProperties = {
  paddingInlineStart: "var(--soft-row-pad)",
  paddingInlineEnd: "var(--soft-row-pad-end)",
};
/** The optional frame around a soft table (every token's default draws none).
 *  An inline-size container, so a cell can answer the table's own width (the
 *  narrow cover thumb). */
const SOFT_FRAME_CLASS =
  "@container rounded-soft-frame p-soft-frame shadow-soft-frame backdrop-soft-frame bg-soft-frame-fill soft-frame-edge border-soft-frame-border";

/** A wide table's header label: never wraps. */
const NOWRAP: CSSProperties = { whiteSpace: "nowrap" };

/**
 * A full-span band's content, pinned to the visible part of a wide table: at
 * most as wide as the scroller shows. The scroller is an inline-size container
 * exactly while the table overflows it (see `Scroll`), so `100cqi` is the
 * visible width then — and the viewport, which caps nothing, otherwise.
 */
const SPAN_PIN: CSSProperties = { maxWidth: "var(--dt-view-w, 100cqi)" };

/** The selection checkbox's hover reveal: `SelectionCheckbox` reveals on a BARE
 *  `group-hover`, and a table row's named group is the row-actions anchor. */
const CHECKBOX_REVEAL =
  "group-hover/row-actions:opacity-100 group-hover/row-actions:pointer-events-auto";

export function DataTable<TRow>({
  data,
  columns,
  groups,
  filter,
  footer,
  rowKey,
  emptyLabel = "No results found",
  sortState: controlledSort,
  onToggleSort,
  rowActivation,
  onRowOpen,
  rowActions,
  rowPersistentActions,
  selectedRowId,
  useRowDecoration,
  keepMountedRowKeys,
  windows,
  openKeys: hostOpenKeys,
  query,
  controlSize = "xs",
  stickyHeaderOffset: pageHeaderOffset = "0px",
  columnHeader = "row",
  density = "comfortable",
  presentation = "grid",
  rowActionsPlacement = "track",
  header,
  tree,
  selection,
  parts,
  columnWidths,
  onColumnResize,
  frozenColumns = 0,
  columnMenu,
}: DataTableProps<TRow>) {
  // A grid or soft table never drops a column: wider than its box, it scrolls
  // sideways — by its pane's `Scroll` when it sits in that `Scroll`'s
  // sideways region, else by its own box (a card, a popover). An outline (a
  // sidebar's tree) keeps squeezing into its box.
  const inSidewaysRegion = useSidewaysScroll();
  // An outline's revealed cluster overlays its row's trailing edge (the tree
  // row's), so it reserves no track: a sidebar's labels keep the width a hidden
  // cluster would take. A persistent cluster is painted at rest and needs room.
  // On touch the revealed cluster draws nothing at rest either (its row's
  // long-press opens it), so it overlays there too.
  const clusterOverlays =
    presentation === "outline" || rowActionsPlacement === "overlay";
  const hasActionsTrack =
    !!rowPersistentActions || (!!rowActions && !clusterOverlays);
  const soft = presentation === "soft";
  const sideways = presentation !== "outline";
  // Columns `< frozenCount` pin to the scroller's left edge. A grid table only:
  // a soft row pads itself and an outline never scrolls sideways.
  const frozenCount = frozenCountOf(
    presentation,
    frozenColumns,
    columns.length,
  );
  // The column being dragged wider or narrower, drawn at its live width until
  // the drag ends (one `onColumnResize`, on release).
  const [drag, setDrag] = useState<{ id: string; px: number } | null>(null);
  // The column whose resize grip the pointer is on (its edge line shows).
  const [gripHover, setGripHover] = useState<string | null>(null);
  // Each column's own track: its stored (or dragged) width — `minmax(w, 1fr)`
  // for the column that takes the spare room — else its `width`.
  const baseTracks = columns.map((col) => {
    const px = drag?.id === col.id ? drag.px : columnWidths?.[col.id];
    if (px === undefined) return col.width ?? "auto";
    return col.grow ? `minmax(${px}px, 1fr)` : `${px}px`;
  });
  // The grid element itself, for the fit-to-content measure and the edge line.
  const [gridEl, setGridEl] = useState<HTMLElement | null>(null);
  // The accent line along the right edge of the column being resized (or
  // whose grip is hovered), the table's full height: placed under the grip,
  // written straight to the line's style (a layout read, no re-render).
  const edgeId = drag?.id ?? gripHover;
  const edgeLineRef = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const line = edgeLineRef.current;
    const grid = gridEl;
    if (!line || !grid || edgeId === null) return;
    const grip = grid.querySelector<HTMLElement>(
      `[data-column-grip="${CSS.escape(edgeId)}"]`,
    );
    if (!grip) return;
    const g = grip.getBoundingClientRect();
    const box = grid.getBoundingClientRect();
    line.style.left = `${g.left + g.width / 2 - box.left - grid.clientLeft}px`;
  });
  const { rows, sortState, toggleSort } = useDataTable(
    data,
    columns,
    filter,
    controlledSort,
    onToggleSort,
    // A tree's lines arrive in paint order; reordering them would tear
    // children from their parents.
    !!tree,
  );

  // Measure the sticky column-header row so group headers can stack directly
  // below it: their sticky `top` is `stickyHeaderOffset + this height`. Synchronous
  // initial measure (element-size) → correct on first paint, before any scroll.
  const [headerRef, headerHeight] = useElementSize((s) => s.height);

  // In grouped mode the body rows come from each group (pre-sorted by the host
  // pipeline), not `data`; count them for the empty check.
  const bodyRowCount = groups
    ? groups.reduce((n, g) => n + g.rows.length, 0)
    : rows.length;

  const hasFooter = groups
    ? groups.some((g) => g.footer != null)
    : footer != null;

  // The rows a checkbox can select, in paint order — the multi-select range
  // order. A collapsed group paints none; a full-span line is no row.
  const selectableKeys = selection
    ? (groups
        ? groups.flatMap((g) =>
            g.collapsed ? [] : g.rows.map((row) => ({ row })),
          )
        : rows.map((row) => ({ row }))
      ).flatMap(({ row }, i) =>
        tree?.fullSpan?.(row) != null ? [] : [rowKey(row, i)],
      )
    : [];

  // A flat table whose rows activate or open is a focus group of those rows
  // (inside a DataView it joins the host's): one Tab stop, ↑/↓ / Home / End
  // between rows, Enter opens, Space activates. A nesting table's rows are
  // the caller's tree's stops instead (`DataTableTree`).
  const rowsFocus = !tree && (rowActivation != null || onRowOpen != null);
  const focusKeys = rowsFocus
    ? (groups
        ? groups.flatMap((g) => (g.collapsed ? [] : g.rows))
        : rows
      ).flatMap((row, i) =>
        onRowOpen != null || rowActivation?.(row) !== undefined
          ? [rowKey(row, i)]
          : [],
      )
    : [];

  // The body as one flat list of lines — each group's header, rows and footer
  // in paint order — so a group's collapse (or a host disclosure: a nested
  // row's toggle, a fold line) folds through the one row-fold mechanism.
  const lines = useMemo(
    () => bodyLines(groups, rows, rowKey),
    [groups, rows, rowKey],
  );
  const openKeys = useMemo(() => {
    if (!groups) return hostOpenKeys;
    const open = new Set(hostOpenKeys);
    for (const group of groups)
      if (!group.collapsed) open.add(groupLineKey(group));
    return open;
  }, [groups, hostOpenKeys]);
  // Stand-ins for rows not listed yet: a group's footer (its paging / fold
  // line, drawn before a live section's rows arrive) and a nested row's lazy
  // placeholder. Rows landing in their place fold in.
  const fullSpan = tree?.fullSpan;
  const fold: RowFold<BodyLine<TRow>> | RowFoldWithDisclosures<BodyLine<TRow>> =
    useRowFold({
      items: lines,
      getKey: lineKeyOf,
      openKeys,
      query,
      isStandIn: (line) =>
        line.kind === "footer" ||
        (line.kind === "row" && fullSpan?.(line.row) != null),
    });
  // A grouped body as what draws it: per group, its rows plain or windowed.
  const segments = groups ? bodySegments(fold.items, windows) : null;
  const windowed = segments
    ? segments.some((segment) => segment.kind === "window")
    : (windows ?? rows.length > VIRTUALIZE_THRESHOLD);
  // Windowed, a content-sized column is pinned at its first laid-out width:
  // sized to the rows drawn, it would move as the window scrolls. Ahead of
  // the fit, so its pass (the frozen columns' offsets) follows the pins.
  const { tracks: pinnedTracks, windowDrawn } = usePinnedTracks(
    gridEl,
    [
      ...columns.map((col, c) => ({ id: col.id, track: baseTracks[c]! })),
      // The row-actions cluster: pinned, a wider one would be clipped.
      ...(hasActionsTrack
        ? [{ id: ACTIONS_TRACK_ID, track: "auto", pin: false as const }]
        : []),
    ],
    windowed,
  );
  // Destructured: render never reads a member off the hook output (the refs
  // rule flags member access on a value carrying refs).
  const {
    scroller,
    tracks: columnTracks,
    boxStyle,
    frozenStyle,
    containerRef: fitContainerRef,
    gridRef: fitGridRef,
  } = useColumnFit(columns, pinnedTracks.slice(0, columns.length), {
    mode: sideways ? "sideways" : "none",
    inSidewaysRegion,
    frozen: frozenCount,
  });
  // Full-span bands pin to the visible part of a table that scrolls sideways.
  const pinBands = scroller !== null;
  // While its own box scrolls it sideways, that box is the sticky rows'
  // scrollport (it never scrolls vertically): an offset meant for the page's
  // scroller (a DataView toolbar above) would push the header down over the
  // first rows, so they pin flush.
  const stickyHeaderOffset = boxStyle ? "0px" : pageHeaderOffset;
  // The grid's ref: the column fit's and ours, one stable callback.
  const gridRef = useComposedRef<HTMLElement>(fitGridRef, setGridEl);
  // A sideways table floors a flexible column at its label (`floorAtLabel`),
  // so overflowing scrolls it rather than collapsing the column to nothing.
  const templateTracks = [
    ...columnTracks,
    ...(hasActionsTrack ? ["auto"] : []),
  ];

  if (bodyRowCount === 0 && !hasFooter) {
    return (
      <ControlSizeProvider size={controlSize}>
        <Center axis="both" className="h-32">
          <Text as="div" variant="caption" className="text-muted-foreground">
            {emptyLabel}
          </Text>
        </Center>
      </ControlSizeProvider>
    );
  }

  // One grid owns the column tracks; the header and every row are full-span
  // subgrids that inherit those exact tracks (and the column gap), so columns
  // align structurally — independent of content. Dynamic template → inline style.
  // A trailing `auto` track holds the per-row actions column — the ONE track
  // both clusters share, so it is reserved whenever either is present
  // (`hasActionsTrack`, above).
  // Every subgrid row (column header, data row) takes the SAME block padding,
  // picked once here from the table's density.
  const rowPad = density === "compact" ? "py-row-compact" : "py-row";

  // `first-group`: the column labels ride the first group's header instead of a
  // header row. Its label spans the leading tracks up to the first labelled
  // column — so it needs at least one unlabelled leading track, and a group to
  // ride. Otherwise it falls back to the header row (see DataTableColumnHeader).
  const firstLabelled = columns.findIndex((col) => !!col.header);
  const leadSpan = firstLabelled === -1 ? columns.length : firstLabelled;
  // An outline has no column labels at all — neither a header row nor labels
  // on the first group.
  const showHeader = header ?? presentation !== "outline";
  const outlineHeader = showHeader && presentation === "outline";
  const labelsOnFirstGroup =
    showHeader &&
    !outlineHeader &&
    columnHeader === "first-group" &&
    !!groups &&
    groups.length > 0 &&
    leadSpan > 0;

  // The narrowest a column may be dragged or fitted: its header label.
  const floorOf = (id: string): number => {
    const label = gridEl?.querySelector<HTMLElement>(
      `[data-slot='data-table-header'] [data-column-id="${CSS.escape(id)}"]`,
    );
    return Math.max(
      MIN_COLUMN_PX,
      Math.ceil(label?.getBoundingClientRect().width ?? 0),
    );
  };
  // A column's laid-out width: its resolved track.
  const trackPx = (index: number): number => {
    const grid = gridEl;
    if (!grid) return 0;
    return parseFloat(
      getComputedStyle(grid).gridTemplateColumns.split(" ")[index] ?? "0",
    );
  };
  // Fit to content: the widest content the column draws, never below its
  // label.
  const fitColumn = (id: string) => {
    const index = columns.findIndex((c) => c.id === id);
    if (!gridEl || index === -1 || !onColumnResize) return;
    const px = maxContentTrackPx(gridEl, index, templateTracks);
    onColumnResize(id, Math.max(floorOf(id), Math.ceil(px)));
  };

  const headerCells = () =>
    columns.map((col, c) => {
      const sortable = col.sortable ?? !!col.value;
      const active = sortState?.columnId === col.id;
      const menu = columnMenu && !col.fixed ? columnMenu : undefined;
      const resizable = !!onColumnResize && !col.fixed;
      const isFrozen = c < frozenCount;
      // A wide table's minimum for a content-sized column is its label, which
      // never wraps — so the label is also the narrowest an `auto` track gets.
      // An inline box, so its width is the label's. Whether an unsorted
      // column shows its arrow is the `sortIcon` token's call.
      const label = (
        <span data-column-id={col.id}>
          {col.header}
          {sortable && (
            <SortIcon
              active={active}
              direction={active ? sortState!.direction : null}
            />
          )}
        </span>
      );
      const lead =
        c === 0 && outlineHeader && tree?.headerLeading
          ? tree.headerLeading(label)
          : label;
      const dragged = drag?.id === col.id ? drag.px : null;
      const content = (
        <>
          {lead}
          {resizable && (
            <ColumnGrip
              columnId={col.id}
              lit={edgeId === col.id}
              onHover={setGripHover}
              onDragStart={() => ({
                from: trackPx(c),
                floor: floorOf(col.id),
              })}
              onDrag={(px) => setDrag({ id: col.id, px })}
              onDragEnd={(px) => {
                setDrag(null);
                onColumnResize(col.id, px);
              }}
              onFit={() => fitColumn(col.id)}
            />
          )}
          {dragged !== null && <WidthBadge px={dragged} />}
        </>
      );
      const cellProps = {
        className: cn(
          HEADER_CELL_CLASS,
          active && HEADER_SORTED_CLASS,
          alignClass(col.align),
          (sortable || menu) && HEADER_SORTABLE_CLASS,
          // The grip and the width badge hang off the cell.
          resizable && !isFrozen && "relative",
        ),
        // With a column menu, a click opens it (the menu's trigger); without
        // one, a click sorts.
        onClick: !menu && sortable ? () => toggleSort(col.id) : undefined,
        "data-part": parts?.columnHeader,
      };
      // A frozen column's label pins with the cells below it — the cell
      // itself, so it stays the click target. A plain span like the `Text`
      // beside it (no variant: the header row's typography).
      const cell = isFrozen ? (
        <Sticky
          key={col.id}
          as="span"
          edge="left"
          // Above the header's other cells, which are positioned (`relative`,
          // for their resize grips — `raised`) and would otherwise paint over
          // it as they scroll under.
          layer="nav"
          mask
          {...cellProps}
          className={cn(
            cellProps.className,
            c === frozenCount - 1 && "dt-frozen-edge",
          )}
          style={{ ...frozenEdge(c), ...NOWRAP }}
        >
          {content}
        </Sticky>
      ) : (
        // Sideways, a label never wraps (it is the track's floor); squeezed,
        // it wraps as it always did.
        <Text
          as="span"
          key={col.id}
          {...cellProps}
          style={sideways ? NOWRAP : undefined}
        >
          {content}
        </Text>
      );
      if (!menu) return cell;
      return (
        <ColumnMenu
          key={col.id}
          trigger={cell}
          columnId={col.id}
          menu={menu}
          sortable={sortable}
          direction={active ? sortState!.direction : null}
          freeze={
            !sideways || presentation !== "grid"
              ? null
              : c === frozenCount - 1
                ? "unfreeze"
                : "freeze"
          }
          onFit={resizable ? () => fitColumn(col.id) : undefined}
        />
      );
    });

  // The first group's header in `first-group` mode: the caller's header node in
  // a cell across the leading tracks, then the remaining columns' label cells in
  // their own tracks (and the actions track's empty span). renderGroupHeader
  // makes that group's sticky band the subgrid row these cells sit in.
  const firstGroupLabels: FirstGroupLabels | undefined = labelsOnFirstGroup
    ? {
        leadSpan,
        cells: (
          <>
            {headerCells().slice(leadSpan)}
            {hasActionsTrack && <span aria-hidden />}
          </>
        ),
        // A label's pick reads its scope off the band it sits in.
        style: HEADER_SCOPE,
      }
    : undefined;
  const template = templateTracks.join(" ");

  const groupMargin = groups?.some(inMargin) ?? false;
  if (groupMargin && !soft)
    // No flaw: a group's placement and the table's presentation are two props
    // of one call, and only a soft row has a leading padding to open.
    throw new Error(
      'DataTable: a group header in the margin needs presentation="soft"',
    );

  // Shared row renderer so the plain branch and the windowed branch render
  // identical rows. The optional `measure` ref is supplied only by the
  // virtualized branch (the window finds a row by its key). Routed
  // through `DataTableRow` (a component) so per-row decoration may call hooks.
  const useDecorate = useRowDecoration ?? useNoRowDecoration;
  const renderRow = (
    row: TRow,
    i: number,
    foldProps: RowFoldProps,
    measure?: RowMeasure,
  ) => {
    // A tree's full-span line (a lazy placeholder) is no row: no decoration
    // hook, no cells, no actions — one band across every track.
    const span = tree?.fullSpan?.(row);
    if (span != null) {
      return (
        <div
          key={rowKey(row, i)}
          ref={measure}
          {...foldProps}
          {...(measure ? virtualKeyProps(rowKey(row, i)) : null)}
          // eslint-disable-next-line layout/no-adhoc-layout -- full-span line spanning the subgrid table's column tracks (a tree's placeholder child)
          className="col-span-full part-at-text"
        >
          <PinToView active={pinBands}>{span}</PinToView>
        </div>
      );
    }
    const key = rowKey(row, i);
    return (
      <DataTableRow
        key={key}
        row={row}
        rowId={key}
        columns={columns}
        selected={key === selectedRowId}
        rowActivation={rowActivation}
        onRowOpen={onRowOpen}
        rowActions={rowActions}
        rowPersistentActions={rowPersistentActions}
        useRowDecoration={useDecorate}
        measureRef={measure}
        foldInert={foldProps.inert}
        rowPad={rowPad}
        presentation={presentation}
        tree={tree}
        selectable={!!selection}
        frozen={frozenCount}
        metaColumns={outlineHeader}
        clusterOverlays={clusterOverlays}
        groupMargin={groupMargin}
        parts={parts}
      />
    );
  };

  // One body line, whichever body draws it — the fold's row props on its
  // outermost element, which is a direct child of the grid.
  const collapsedGroups = new Set(
    groups?.flatMap((g) => (g.collapsed ? [g.key] : [])),
  );
  const renderLine = (line: BodyLine<TRow>, measure?: RowMeasure) => {
    const foldProps = fold.rowProps(line.key);
    switch (line.kind) {
      case "row": {
        const row = renderRow(line.row, line.index, foldProps, measure);
        const group = line.group;
        // The group's header takes focus when its focused row folds away.
        // A row folding out still carries the group as it was: whether the
        // group is collapsed NOW is read by its key.
        return group?.focusHeader === undefined ? (
          row
        ) : (
          <FocusFallback
            key={line.key}
            focus={group.focusHeader}
            leaving={collapsedGroups.has(group.key)}
          >
            {row}
          </FocusFallback>
        );
      }
      case "header":
        return renderGroupHeader(
          line,
          line.first ? firstGroupLabels : undefined,
          foldProps,
          groupTrigger(fold, line.key),
          pinBands,
          // The room between two groups (`groupGap`), as every other view
          // draws it — a soft table only: a grid's bands are its rhythm.
          soft && !line.first,
        );
      case "footer":
        return (
          <div
            key={line.key}
            {...foldProps}
            // eslint-disable-next-line layout/no-adhoc-layout -- full-span group-footer row spanning the subgrid table's column tracks
            className="col-span-full"
          >
            <PinToView active={pinBands}>{line.group.footer}</PinToView>
          </div>
        );
    }
  };

  // Group headers pin flush beneath the sticky column header (which itself pins
  // at `stickyHeaderOffset`, below any consumer chrome such as a DataView toolbar).
  // Without a header row (labels on the first group) they pin at the offset.
  const groupHeaderTop =
    labelsOnFirstGroup || !showHeader
      ? stickyHeaderOffset
      : `calc(${stickyHeaderOffset} + ${stickyOffsetPx(headerHeight)}px)`;

  const table = (
    <ControlSizeProvider size={controlSize}>
      {/* The table's box: what the fit measures the room in, and what it
          marks `data-scrolls-x` while the grid is wider than a page scroller
          — or what scrolls sideways itself, anywhere else (useColumnFit). */}
      <div
        ref={fitContainerRef}
        data-part={parts?.table}
        className={soft ? SOFT_FRAME_CLASS : undefined}
        style={{ ...(soft ? SOFT_BOX : REGION_BLEED), ...boxStyle }}
      >
        <div
          // A grid table's rows bleed to a paid region's edge without moving a
          // column (`dt-grid`, data-table.css). An outline row is a pill ON
          // the text edge (its own margin), so it takes only what is owed.
          // `relative`: the resize edge line hangs off it.
          // eslint-disable-next-line layout/no-adhoc-layout -- subgrid table host: a dynamic gridTemplateColumns grid whose rows are full-span subgrids (no Frame/Grid equivalent)
          className={cn(
            soft ? "relative grid gap-x-soft" : "relative grid gap-x-sm",
            presentation === "grid" && "dt-grid",
            // In an app sidebar's icon rail (`rail:`) a row is its first
            // cell's glyph: the table is that one column, at the rail's width
            // (the other cells and the actions track are not drawn there —
            // see the row). Important: the template is an inline style.
            "rail:[grid-template-columns:minmax(0,1fr)]!",
          )}
          style={{
            gridTemplateColumns: template,
            // A sideways table never squeezes a column below its track's
            // minimum (a content-sized one: its label); past that it overflows.
            minWidth: sideways ? "min-content" : undefined,
            ...(soft ? SOFT_GRID_RAIL : REGION_OWED),
            ...dtRowPadStartVar.style(OWED_START),
            ...frozenStyle,
          }}
          // Nesting rows make the grid a treegrid (each row is a stop of the
          // caller's tree focus group, through its decoration).
          role={tree ? "treegrid" : undefined}
          aria-multiselectable={tree?.multiSelectable ? true : undefined}
          ref={gridRef}
          // The fold's host: its direct children are the body's lines.
          {...fold.hostProps}
        >
          {/* The column-header row pins to the scroll viewport at `stickyHeaderOffset`
          (0 by default; a DataView passes its toolbar height so the header stacks
          BELOW the toolbar instead of hiding behind it). `mask` follows the
          embedding surface so rows never show through the pinned bar. */}
          {labelsOnFirstGroup || !showHeader ? null : (
            <Sticky
              as="div"
              ref={headerRef}
              edge="top"
              mask
              layer="raised"
              data-slot="data-table-header"
              // No row of the fold: it stays where it is, and it does not
              // count as an unmarked row of the grid (a windowed body
              // scrolled away draws the header alone).
              {...fold.chromeProps}
              data-part={parts?.headerRow}
              // eslint-disable-next-line layout/no-adhoc-layout -- sticky header is itself a full-span subgrid row inheriting the host's column tracks
              className={cn(
                "group/dt-header col-span-full grid grid-cols-subgrid",
                // A soft header is borderless: a height and the room under it.
                !soft && "border-b",
                // Every subgrid row — this header, each data row, each group header —
                // takes its inline padding from what is owed (`part-at-text`) and its
                // block padding from the row density token. Column alignment holds
                // because they all read the SAME owed inset.
                // An outline's header takes its rows' inset instead (the pill
                // on the text edge), so its labels sit over theirs.
                outlineHeader
                  ? [OUTLINE_HEADER_CLASS, "items-center"]
                  : soft
                    ? "h-soft-header mb-soft-header items-center"
                    : [rowPad, "part-at-text"],
              )}
              style={{
                top: stickyHeaderOffset,
                ...(outlineHeader
                  ? {
                      ...(tree ? OUTLINE_INSET_NESTED : OUTLINE_INSET),
                      // A breath under the rule before the first row.
                      marginBottom: "var(--space-xs)",
                    }
                  : undefined),
                ...(soft ? SOFT_HEADER_INSET : undefined),
                // Every label's pick reads its scope off this row.
                ...HEADER_SCOPE,
              }}
            >
              {headerCells()}
              {hasActionsTrack && <span aria-hidden />}
            </Sticky>
          )}
          {groups ? (
            // Only the current group's header is pinned: each arriving header
            // covers the pinned one (siblings swap). `base` is the
            // column header's own pinned bottom edge, so the first group header
            // pins flush beneath it.
            //
            // All group headers share the one grid as their sticky containing
            // block (the subgrid table can't wrap a group in its own block
            // without breaking column alignment), which is exactly what the
            // stack needs — and StickyStack renders no element of its own, so
            // the `col-span-full` lines stay direct grid children: the tracks
            // line up, and the fold finds them.
            //
            // Nested groups (`parentKey`) draw as sticky-stack branches, each
            // a subgrid box spanning the tracks, so a nested header pins below its parent chain and a finished branch takes
            // its headers with it (the fold reads rows inside the boxes too).
            //
            // Each group's rows window on their own, like the ungrouped body,
            // once the group holds more than `VIRTUALIZE_THRESHOLD` of them:
            // grouping is the outer structure, windowing the inner one, so
            // every header (and footer) stays mounted for the stack to measure.
            <StickyStack
              // Every header drawn — a group folding away (a collapsed
              // parent's sub-group) included, until its fold ends.
              keys={fold.items.flatMap((line) =>
                line.kind === "header" && !inMargin(line.group)
                  ? [line.group.key]
                  : [],
              )}
              base={groupHeaderTop}
            >
              {renderBranchParts(
                groupBranches(segments!),
                (segment) =>
                  segment.kind === "line" ? (
                    renderLine(segment.line)
                  ) : (
                    <VirtualTableBody
                      key={segment.key}
                      lines={segment.lines}
                      estimateSize={ROW_ESTIMATE[presentation]}
                      selectedRowId={selectedRowId}
                      renderLine={renderLine}
                      keepMounted={keepMountedRowKeys}
                      drawPastEnd={fold.inFlight}
                      onDrawn={windowDrawn}
                    />
                  ),
                tree ? "rowgroup" : undefined,
              )}
            </StickyStack>
          ) : windowed ? (
            <VirtualTableBody
              lines={fold.items}
              estimateSize={ROW_ESTIMATE[presentation]}
              selectedRowId={selectedRowId}
              renderLine={renderLine}
              keepMounted={keepMountedRowKeys}
              drawPastEnd={fold.inFlight}
              onDrawn={windowDrawn}
            />
          ) : (
            fold.items.map((line) => renderLine(line))
          )}
          {!groups && footer != null ? (
            // A rule under the rows: it slides with them as they fold.
            <div
              {...fold.rowProps(FOOTER_LINE_KEY)}
              // eslint-disable-next-line layout/no-adhoc-layout -- full-span footer row spanning the subgrid table's column tracks
              className="col-span-full"
            >
              <PinToView active={pinBands}>{footer}</PinToView>
            </div>
          ) : null}
          {edgeId !== null && (
            <span
              ref={edgeLineRef}
              aria-hidden
              // eslint-disable-next-line layout/no-adhoc-layout -- the resize edge line: absolutely placed under the dragged column's grip, the grid's full height
              className={cn(
                "pointer-events-none absolute inset-y-0 -ml-px w-0.5 bg-primary",
                zLayerClass("float"),
              )}
            />
          )}
        </div>
      </div>
    </ControlSizeProvider>
  );
  // A flat table is always the group, its sequence empty when no row is a
  // stop: rows that start (or stop) activating keep its tree — a bare
  // `table` in one render and a grouped one in the next remounted every
  // row and lost the scroll. A nesting table draws none: its rows are stops
  // of the caller's tree group, around the table (a group here would take
  // them from it).
  const focusable = tree ? (
    table
  ) : (
    <FocusGroup preferred={rowsFocus ? selectedRowId : undefined}>
      <RowStops keys={focusKeys} />
      {table}
    </FocusGroup>
  );
  return selection ? (
    <WithSelection selection={selection} orderedIds={selectableKeys}>
      {focusable}
    </WithSelection>
  ) : (
    focusable
  );
}

/**
 * The table's activating rows as one sequence of its focus group, in paint
 * order — rows its window has not mounted included (the window reveals them:
 * a row's line key is its row key). Its keys keep their identity while
 * unchanged, so a table re-render re-reads no walk.
 */
function RowStops({ keys }: { keys: readonly string[] }): null {
  const [held, setHeld] = useState(keys);
  const same = held === keys || sameKeys(held, keys);
  if (!same) setHeld(keys);
  useFocusSequence({ keys: same ? held : keys });
  return null;
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** A row's touch selection handlers composed after the decoration's own
 *  contextmenu / click capture (each runs the decoration's first). */
function withTouchSelection(
  decorationProps: DataTableRowDecoration["props"] | undefined,
  touch: TouchSelectionProps,
): TouchSelectionProps {
  const own = decorationProps as TouchSelectionProps | undefined;
  const out: TouchSelectionProps = {};
  // The hold-owner mark: the row's touch drag (a decoration's) stands down
  // for the long-press while the row's hold selects.
  if ("data-hold-owner" in touch)
    out["data-hold-owner"] = touch["data-hold-owner"];
  if (touch["data-touch-selected"] !== undefined)
    out["data-touch-selected"] = touch["data-touch-selected"];
  const menu = touch.onContextMenu;
  if (menu) {
    out.onContextMenu = (e) => {
      own?.onContextMenu?.(e);
      menu(e);
    };
  }
  const tap = touch.onClickCapture;
  if (tap) {
    out.onClickCapture = (e) => {
      own?.onClickCapture?.(e);
      tap(e);
    };
  }
  return out;
}

/** A selectable row's content: its action clusters go to the selection bar
 *  while it is the one row selected on touch (`SelectionActionsRelay`). */
function RelayWhenSelectable({
  id,
  children,
}: {
  id: string | null;
  children: ReactNode;
}): ReactNode {
  if (id === null) return children;
  return <SelectionActionsRelay id={id}>{children}</SelectionActionsRelay>;
}

/** The multi-select provider over the table's rows, with its bar above them
 *  (or, `bar: "bottom"` or on touch, floating at the bottom after them). */
function WithSelection({
  selection,
  orderedIds,
  children,
}: {
  selection: DataTableSelection;
  orderedIds: readonly string[];
  children: ReactNode;
}): ReactNode {
  return (
    <MultiSelectWithBar
      keep={selection.keep}
      orderedIds={orderedIds}
      actions={selection.actions}
      bar={selection.bar}
    >
      {children}
    </MultiSelectWithBar>
  );
}

/**
 * One table row. A component (not an inline closure) so `useRowDecoration` may be
 * called as a hook per row (e.g. `useRankSortableItem` for drag reorder). The
 * decoration adds a drag-source ref, spreads drag props, extra classes, inline
 * style (the sortable slide), and an in-row overlay. Markup is byte-for-byte the
 * legacy row when no decoration is returned.
 *
 * Memoized: the body draws its rows in a `.map`, where no compiler memoizes an
 * element per item, so without `memo` every commit of the table — a window
 * scrolling a row in, a search narrowing the rows, the next page landing —
 * re-rendered every drawn row and all its cells (~100 components a row: a
 * Tasks search keystroke rendered ~30,000). Every prop is therefore a value or
 * a stable identity: the measure ref is the virtualizer's one
 * `measureElement`, a windowed row is found by its key (never handed its
 * position, which every row below a row that comes or goes would re-render
 * for), and the fold's row props travel as their one varying value
 * (`foldInert`).
 */
const DataTableRow = memo(DataTableRowImpl) as typeof DataTableRowImpl;

function DataTableRowImpl<TRow>({
  row,
  rowId: key,
  columns,
  selected: selectedByKey,
  rowActivation,
  onRowOpen,
  rowActions,
  rowPersistentActions,
  useRowDecoration,
  measureRef,
  foldInert,
  rowPad,
  presentation,
  tree,
  selectable,
  frozen,
  metaColumns,
  clusterOverlays,
  groupMargin,
  parts,
}: {
  row: TRow;
  /** The row's key (`rowKey`) — never its index: a row keeps its props, and
   *  so skips its render, when rows above it come or go. */
  rowId: string;
  columns: ColumnDef<TRow>[];
  /** Whether this row is the table's selected row (`selectedRowId`): a
   *  boolean, so a selection change re-renders the two rows it moves between. */
  selected: boolean;
  rowActivation:
    ((row: TRow) => Activation | StopActivation | undefined) | undefined;
  onRowOpen: ((row: TRow) => void) | undefined;
  rowActions: ((row: TRow, key: string) => ReactNode) | undefined;
  rowPersistentActions: ((row: TRow, key: string) => ReactNode) | undefined;
  useRowDecoration: Hook<
    (row: TRow, key: string) => DataTableRowDecoration | undefined
  >;
  /** A windowed row's measurement ref (the virtualizer's `measureElement`),
   *  which finds the row by its key (`virtualKeyProps`). */
  measureRef?: RowMeasure;
  /** Whether the row is folding away (`useRowFold`'s `inert`): a value, so
   *  the memoized row is not handed a fresh props object per render. */
  foldInert: boolean;
  /** The row block-padding class, from the table's density. */
  rowPad: "py-row" | "py-row-compact";
  presentation: DataTablePresentation;
  tree: DataTableTree<TRow> | undefined;
  /** Draw the multi-select checkbox ahead of the first cell. */
  selectable: boolean;
  /** How many leading cells pin to the scroller's left edge (grid
   *  presentation; `DataTableProps.frozenColumns`). */
  frozen: number;
  /** Draw every column after the first as meta (a labelled outline). */
  metaColumns: boolean;
  /** The revealed cluster overlays the row's trailing edge (an outline off
   *  touch) instead of sitting in the reserved track. */
  clusterOverlays: boolean;
  /** Open the margin group headers sit in ahead of the first cell. */
  groupMargin: boolean;
  parts: DataTableParts | undefined;
}): ReactNode {
  const decoration = useRowDecoration(row, key);
  // Selection mode on touch: a long-press selects the row, then taps toggle.
  const touchSelect = useTouchSelection(selectable ? key : null);
  // A row whose activation is a link reads the link gestures: ⌘/middle-click
  // open its href in a browser tab instead of opening it here.
  const activation = rowActivation?.(row);
  // A flat row that activates or opens is a stop of the table's focus group
  // (its keys: the arrows, Enter opens, Space activates). A nesting row is
  // its tree's stop, carried by its decoration; this one is then never
  // attached.
  const isStop = !tree && (activation !== undefined || onRowOpen != null);
  // The stop and the click's gestures from the ONE activation (a sealed
  // DataView activation draws only this way).
  const { stop, gestures } = useActivationStop(key, {
    activate: activation,
    open: onRowOpen ? () => onRowOpen(row) : undefined,
  });
  // Destructure-and-rename so render never does inline `decoration.ref` member
  // access on the hook output (react-hooks/refs flags member access on a ref
  // value in render; destructuring is fine).
  const decorationRef = decoration?.ref;
  const decorationProps = decoration?.props;
  const decorationClassName = decoration?.className;
  const decorationStyle = decoration?.style;
  const decorationOverlay = decoration?.overlay;
  const decorationHighlighted = decoration?.highlighted;
  const decorationProvide = decoration?.provide;
  const decorationSelected = decoration?.selected;
  // The revealed cluster's content: the decoration's, when it states one.
  const revealedActions =
    decoration && "actions" in decoration
      ? decoration.actions
      : rowActions?.(row, key);
  const outline = presentation === "outline";
  const soft = presentation === "soft";
  // A decorated row in a windowed body is BOTH a drag source and a measurement
  // target, so the two refs compose (they were mutually exclusive back when
  // decoration disabled virtualization).
  const rowRefs = useComposedRef<HTMLElement>(decorationRef, measureRef);
  const rowRef = useJoinedRef(rowRefs, isStop ? stop.ref : undefined);
  const look = ROW_LOOK[presentation];
  const selected = decorationSelected ?? selectedByKey;
  // The row's fold props (`useRowFold().rowProps`), keyed by its body line —
  // a data row's line key is its row key.
  const foldProps: RowFoldProps = { "data-row-fold": key, inert: foldInert };
  return (
    <div
      ref={rowRef}
      {...foldProps}
      {...(measureRef ? virtualKeyProps(key) : null)}
      // The row's identity on the DOM — the same marker the list and icons
      // views carry — so a test can address one row instead of walking text.
      data-row-key={key}
      // A soft row's hairline shows only below another soft row.
      data-soft-row={soft ? "" : undefined}
      data-part={parts?.row}
      // An outline row in an app sidebar's icon rail is its first cell's
      // glyph: a rail cell (the rail sizes and places it, its indent and
      // inset not drawn).
      {...(outline ? railCellProps : null)}
      // eslint-disable-next-line layout/no-adhoc-layout -- CSS subgrid row inheriting the outer grid's column tracks (no Frame/Grid equivalent for subgrid)
      className={cn(
        look.base,
        !selected && look.hover,
        // Same owed inset as the column header and the group headers — see there.
        // An outline row is the tree row's pill instead: its block padding
        // is the tree row's, the owed inset a margin (`OUTLINE_INSET`). A soft row
        // pads itself (`p-soft-row`, in its look); its box paid the inset.
        outline ? "py-xs" : soft ? undefined : [rowPad, "part-at-text"],
        // Reveals the trailing RowActions cluster; its bundled `relative` also
        // hosts the decoration overlay (a positioned row with `z-index: auto`
        // lays out and stacks identically, so it is inert on plain rows).
        rowActionsAnchor,
        selected && look.selected,
        selectable && look.touchSelected,
        decorationHighlighted && ROW_HIGHLIGHT[presentation],
        isStop && "cursor-pointer",
        decorationClassName,
      )}
      style={
        outline
          ? {
              ...(tree ? OUTLINE_INSET_NESTED : OUTLINE_INSET),
              ...(tree?.pillIndent
                ? {
                    marginLeft: `calc(${OWED_START} + ${tree.pillIndent(row)})`,
                  }
                : undefined),
              ...decorationStyle,
            }
          : soft
            ? {
                ...SOFT_ROW_SCOPE,
                ...(groupMargin ? GROUP_MARGIN_ROW : undefined),
                ...decorationStyle,
              }
            : decorationStyle
      }
      onClick={
        gestures.onClick
          ? (e) => {
              // The second click of a double-click belongs to `onRowOpen`.
              if (onRowOpen && e.detail > 1) return;
              gestures.onClick?.(e);
            }
          : undefined
      }
      onAuxClick={gestures.onAuxClick}
      onMouseDown={gestures.onMouseDown}
      onDoubleClick={onRowOpen ? () => onRowOpen(row) : undefined}
      role={isStop ? "button" : undefined}
      tabIndex={isStop ? stop.tabIndex : undefined}
      onKeyDown={isStop ? stop.onKeyDown : undefined}
      onFocus={isStop ? stop.onFocus : undefined}
      data-focus-key={isStop ? stop["data-focus-key"] : undefined}
      {...decorationProps}
      // After the decoration's: its own contextmenu runs first and, if it
      // claims the press (a row menu), the selection leaves it alone.
      {...withTouchSelection(decorationProps, touchSelect)}
    >
      {(decorationProvide ?? identity)(
        <RelayWhenSelectable id={selectable ? key : null}>
          {/* A cell is a `<Text as="div">`, so wrapping the row's cells in a
          SingleLine context makes each one pick up Text's sanctioned
          `block w-fit max-w-full min-w-0 truncate` leaf recipe (the single home
          of `min-w-0`). As a grid item the cell is blockified and content-sized
          either way, and that `min-w-0` lets it shrink to its track — so a `minmax(0,1fr)` column with a long
          value ellipsizes instead of bleeding over its neighbors (the behavior
          `ColumnDef.width` documents), while `alignClass` still positions the
          content. Scoped to the cells only — the trailing rowActions cluster
          keeps its own flow layout. */}
          <SingleLineProvider value={true}>
            {columns.map((col, c) => {
              const cell = (
                <AlignedCell
                  key={col.id}
                  align={col.align}
                  role={tree ? "gridcell" : undefined}
                  meta={metaColumns && c > 0}
                  className={cn(
                    soft
                      ? col.numeric?.(row) === true
                        ? SOFT_NUMERIC_CELL_CLASS
                        : SOFT_CELL_CLASS
                      : undefined,
                    // In an icon rail the row is its first cell alone.
                    c > 0 && "rail:hidden",
                  )}
                  scope={
                    soft && col.numeric?.(row) === true
                      ? SOFT_NUMERIC_SCOPE
                      : undefined
                  }
                  part={parts?.cell}
                >
                  {col.cell
                    ? col.cell(row)
                    : col.value
                      ? String(col.value(row) ?? "")
                      : null}
                </AlignedCell>
              );
              if (c > 0) {
                return c < frozen ? (
                  <FrozenCell key={col.id} column={c} last={c === frozen - 1}>
                    {cell}
                  </FrozenCell>
                ) : (
                  cell
                );
              }
              // The first cell carries the row's head: the checkbox ahead of it,
              // and — when the rows nest — the tree head around both.
              const head = selectable ? (
                <Stack
                  key={col.id}
                  direction="row"
                  gap="xs"
                  align="center"
                  // A flex item of the tree head: it must shrink with the
                  // track so the cell inside truncates instead of spilling
                  // over the next column.
                  // eslint-disable-next-line layout/no-adhoc-layout -- shrinkable box around the checkbox and the truncating first cell
                  className="min-w-0"
                >
                  <SelectionToggle id={key} />
                  {cell}
                </Stack>
              ) : (
                cell
              );
              const lead = tree ? tree.leading(row, head) : head;
              return frozen > 0 ? (
                <FrozenCell key={col.id} column={0} last={frozen === 1}>
                  {lead}
                </FrozenCell>
              ) : (
                <Fragment key={col.id}>{lead}</Fragment>
              );
            })}
          </SingleLineProvider>
          {/* `pin={null}`: the cluster stays IN FLOW, in the reserved trailing
          `auto` track. A table column is genuine flow — an overlaying cluster
          would cover the last column's data — and the track is content-sized,
          so the anchor is stable without pinning. The track is as wide as the
          widest row's action set, hence the right-alignment.

          Both clusters share that ONE track, so when a persistent cluster
          exists the two sit side by side inside a single flow child (persistent
          first, hover-revealed at the trailing edge). They cannot be two direct
          children: a subgrid row has no implicit tracks, so the second would be
          clamped into the last track and paint on top of the first. */}
          {clusterOverlays && revealedActions != null ? (
            // An outline's revealed cluster overlays the row's trailing edge, as
            // a tree row's does (pinned, masked by the row's tint) — no track.
            // A row with no actions mounts no cluster at all.
            // Not in an icon rail, where the row is its glyph alone.
            <RowActions className="rail:hidden">{revealedActions}</RowActions>
          ) : null}
          {/* No box (`contents`): its child is the actions track's grid
              item. Not drawn in an icon rail, where the table is one column. */}
          <div className="contents rail:hidden">
            <CompactActionsCell compact={rowPad === "py-row-compact"}>
              {rowPersistentActions ? (
                <Stack direction="row" gap="none" align="center" justify="end">
                  <RowActions pin={null} alwaysVisible>
                    {rowPersistentActions(row, key)}
                  </RowActions>
                  {rowActions && !clusterOverlays ? (
                    <RowActions pin={null}>{revealedActions}</RowActions>
                  ) : null}
                </Stack>
              ) : rowActions && !clusterOverlays ? (
                // eslint-disable-next-line layout/no-adhoc-layout -- placement class for the reserved actions track; RowActions owns everything else about the cluster
                <RowActions pin={null} className="justify-end">
                  {revealedActions}
                </RowActions>
              ) : null}
            </CompactActionsCell>
          </div>
          {decorationOverlay}
        </RelayWhenSelectable>,
      )}
    </div>
  );
}

/**
 * A frozen body cell: pinned to the scroller's left edge at its column's
 * offset, opaque over what scrolls under it, the last one casting the edge
 * shadow once scrolled (`dt-frozen-edge`, data-table.css). A box around the
 * cell so it fills its track whatever the cell's own width.
 */
function FrozenCell({
  column,
  last,
  children,
}: {
  column: number;
  last: boolean;
  children: ReactNode;
}): ReactNode {
  return (
    <Sticky
      as="div"
      edge="left"
      layer="base"
      // eslint-disable-next-line layout/no-adhoc-layout -- the pinned grid cell must shrink to its track so its label truncates
      className={cn("min-w-0", last && "dt-frozen-edge")}
      style={frozenCell(column)}
    >
      {children}
    </Sticky>
  );
}

/**
 * A column header's resize grip: a strip straddling the header cell's right
 * edge. Dragging it resizes the column live (`onDrag`, never below `floor`)
 * and reports the width once, on release (`onDragEnd`); a double-click fits
 * the column to its content. Its presses never reach the header cell — no
 * sort, no menu — and the click a drag ends on is swallowed (`useDragGesture`).
 */
function ColumnGrip({
  columnId,
  lit,
  onHover,
  onDragStart,
  onDrag,
  onDragEnd,
  onFit,
}: {
  columnId: string;
  /** The edge line shows for this column: the grip's own hairline hides. */
  lit: boolean;
  onHover: (columnId: string | null) => void;
  /** The drag began: the column's width now, and the narrowest it may get. */
  onDragStart: () => { from: number; floor: number };
  onDrag: (px: number) => void;
  onDragEnd: (px: number) => void;
  onFit: () => void;
}): ReactNode {
  const range = useRef({ from: 0, floor: MIN_COLUMN_PX, px: 0 });
  const onPointerDown = useDragGesture({
    onStart: () => {
      const { from, floor } = onDragStart();
      range.current = { from, floor, px: from };
    },
    onMove: ({ dx }) => {
      const { from, floor } = range.current;
      const px = Math.max(floor, Math.round(from + dx));
      if (px === range.current.px) return;
      range.current.px = px;
      onDrag(px);
    },
    onEnd: () => {
      onDragEnd(range.current.px);
      onHover(null);
    },
  });
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize column"
      data-column-grip={columnId}
      // eslint-disable-next-line layout/no-adhoc-layout -- resize grip: a pointer strip straddling the header cell's right edge
      className={cn(
        "group/grip absolute inset-y-0 -right-1.5 w-3 cursor-col-resize touch-none",
        zLayerClass("raised"),
      )}
      onPointerDown={(e) => {
        e.stopPropagation();
        onPointerDown(e);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onFit();
      }}
      onPointerEnter={() => onHover(columnId)}
      onPointerLeave={() => onHover(null)}
    >
      {/* The grip's hairline, shown while the header is hovered. */}
      <span
        aria-hidden
        // eslint-disable-next-line layout/no-adhoc-layout -- the grip's hairline, centred in its strip
        className={cn(
          "pointer-events-none absolute inset-y-1 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-border opacity-0 transition-opacity group-hover/dt-header:opacity-100",
          lit && "invisible",
        )}
      />
    </span>
  );
}

/** The live width of the column being dragged, over its header. */
function WidthBadge({ px }: { px: number }): ReactNode {
  return (
    <span
      // eslint-disable-next-line layout/no-adhoc-layout -- the drag's width badge, centred on the header cell's trailing edge
      className={cn(
        "pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-md bg-primary px-xs text-caption font-semibold tabular-nums text-primary-foreground normal-case tracking-normal",
        zLayerClass("float"),
      )}
    >
      {`${px}px`}
    </span>
  );
}

/**
 * A column's menu, opened by a click on its header (the header cell is the
 * trigger): Sort ascending / descending, Freeze up to here / Unfreeze columns,
 * Fit to content, Hide — each offered as the caller's handlers and the
 * column allow.
 */
function ColumnMenu({
  trigger,
  columnId,
  menu,
  sortable,
  direction,
  freeze,
  onFit,
}: {
  trigger: ReactElement;
  columnId: string;
  menu: DataTableColumnMenu;
  sortable: boolean;
  /** The column's current sort direction, `null` when it does not sort. */
  direction: "asc" | "desc" | null;
  /** Which freeze item it offers; `null` where the table cannot freeze. */
  freeze: "freeze" | "unfreeze" | null;
  /** Fit to content, on a resizable column. */
  onFit: (() => void) | undefined;
}): ReactNode {
  const { onSort, onFreeze, onHide } = menu;
  const sorts = !!onSort && sortable;
  const freezes = !!onFreeze && freeze !== null;
  const lower = [freezes, onFit !== undefined, onHide !== undefined].some(
    Boolean,
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} nativeButton={false} />
      <DropdownMenuContent align="start">
        {sorts && (
          <DropdownMenuRadioGroup
            value={direction}
            onValueChange={(value: "asc" | "desc") => onSort(columnId, value)}
          >
            <DropdownMenuRadioItem value="asc">
              <Icon icon={arrowUpwardIcon} />
              Sort ascending
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="desc">
              <Icon icon={arrowDownwardIcon} />
              Sort descending
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        )}
        {sorts && lower && <DropdownMenuSeparator />}
        {freezes &&
          (freeze === "unfreeze" ? (
            <DropdownMenuItem onClick={() => onFreeze(null)}>
              <Icon icon={keepOffIcon} />
              Unfreeze columns
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={() => onFreeze(columnId)}>
              <Icon icon={pushPinIcon} />
              Freeze up to here
            </DropdownMenuItem>
          ))}
        {onFit && (
          <DropdownMenuItem onClick={onFit}>
            <Icon icon={fitWidthIcon} />
            Fit to content
          </DropdownMenuItem>
        )}
        {onHide && (
          <DropdownMenuItem onClick={() => onHide(columnId)}>
            <Icon icon={visibilityOffIcon} />
            Hide
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A row's multi-select checkbox. Its own press never reaches the row: a click
 * would activate the row, a pointer-down start its drag.
 */
function SelectionToggle({ id }: { id: string }): ReactNode {
  return (
    <Center
      as="span"
      axis="both"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <SelectionCheckbox id={id} className={CHECKBOX_REVEAL} />
    </Center>
  );
}

/**
 * The trailing actions track's cell. In a compact table the cluster must not
 * set the row's height: an icon button is taller than a compact row's text
 * line, so a row that carries an action would stand taller than one that does
 * not. The compact cell is zero-height and centres its content, so the buttons
 * overflow the row symmetrically instead of growing it.
 */
function CompactActionsCell({
  compact,
  children,
}: {
  compact: boolean;
  children: ReactNode;
}): ReactNode {
  if (!compact || children == null) return children;
  return (
    // eslint-disable-next-line layout/no-adhoc-layout -- zero-height centring box so the actions cluster overflows a compact row instead of growing it
    <div className="flex h-0 items-center justify-end">{children}</div>
  );
}

/**
 * Windowed table body: renders only the visible slice of rows in normal grid
 * flow, with `col-span-full` spacers reserving the off-screen height — so the
 * outer subgrid column tracks and the sticky header stay intact (unlike the
 * absolute/translateY layout `VirtualRows` uses, which would drop rows out of
 * grid flow). A separate component so the virtualizer hook never runs for small
 * tables.
 *
 * `keepMounted` pins a row (an in-flight drag source) into the rendered range,
 * which makes `virtualItems` a NON-contiguous index sequence. So there is one
 * spacer per *gap*, not just a leading and a trailing one. With nothing pinned
 * the range is contiguous, every interior gap is 0, and the emitted DOM is
 * identical to the two-spacer form this generalizes.
 */
function VirtualTableBody<TRow>({
  lines,
  estimateSize,
  selectedRowId,
  renderLine,
  keepMounted,
  drawPastEnd,
  onDrawn,
}: {
  lines: readonly BodyLine<TRow>[];
  /** The first guess, px per row (`ROW_ESTIMATE`, per presentation). */
  estimateSize: number;
  selectedRowId: string | undefined;
  renderLine: (line: BodyLine<TRow>, measure: RowMeasure) => ReactNode;
  keepMounted: readonly string[] | undefined;
  /** Rows the fold in flight moves (`useRowFold().inFlight`). */
  drawPastEnd: number;
  /** The window drew rows: the table pins its content-sized columns before
   *  the frame paints (`usePinnedTracks`). Stable. */
  onDrawn: () => void;
}) {
  const {
    measureRef,
    virtualizer,
    virtualItems,
    totalSize,
    scrollMargin,
    probe,
  } = useVirtualRows<BodyLine<TRow>>({
    items: lines,
    estimateSize,
    getKey: lineKeyOf,
    // Reveal the selected row when the selection changes off-screen.
    revealKey: selectedRowId ?? null,
    keepMounted,
    drawPastEnd: Math.min(drawPastEnd, MAX_DRAW_PAST_END),
  });

  // The marker sits at the start of the row region (right after the sticky
  // header); scrollMargin is measured from it.
  const marker = (
    <div
      ref={measureRef}
      aria-hidden
      {...railSpaceProps}
      // eslint-disable-next-line layout/no-adhoc-layout -- full-span spacer in the subgrid table that reserves the off-screen windowed height
      className="col-span-full h-0"
    />
  );

  // Once the window draws rows (never its probe alone, nor before its
  // scroller is found) every commit tells the table, which pins once per set
  // of columns — a no-op past that.
  const drawn = virtualItems.length > 0;
  useLayoutEffect(() => {
    if (drawn) onDrawn();
  });

  if (virtualItems.length === 0) {
    return (
      <>
        {marker}
        {/* The first commit draws no window: one real row, measured before
            paint to become the window's estimate (never painted — the
            window replaces it in the same frame). */}
        {probe !== null && lines.length > 0
          ? renderLine(lines[0]!, probe)
          : null}
        <div
          aria-hidden
          // A windowed list keeps its height in an icon rail too.
          {...railSpaceProps}
          // eslint-disable-next-line layout/no-adhoc-layout -- full-span spacer reserving the windowed table's total height
          className="col-span-full"
          style={{ height: totalSize }}
        />
      </>
    );
  }

  // Leading spacer: the rows above the first rendered one. `scrollMargin` is the
  // region's offset inside the scroller, which the virtualizer folds into every
  // `start`/`end` — so it is subtracted here (and at the trailing spacer), but
  // cancels in an interior gap, where both endpoints carry it.
  const paddingTop = virtualItems[0]!.start - scrollMargin;
  const paddingBottom =
    totalSize - (virtualItems[virtualItems.length - 1]!.end - scrollMargin);

  return (
    <>
      {marker}
      {paddingTop > 0 && (
        <div
          aria-hidden
          // A windowed list keeps its height in an icon rail too.
          {...railSpaceProps}
          // eslint-disable-next-line layout/no-adhoc-layout -- full-span spacer reserving the off-screen rows above the window
          className="col-span-full"
          style={{ height: paddingTop }}
        />
      )}
      {virtualItems.map((vi, i) => {
        // Interior gap: nonzero only where the range skips indexes — i.e. between
        // a pinned row and the window. Contiguous items satisfy `start === prev.end`.
        const prev = i > 0 ? virtualItems[i - 1]! : null;
        const gap = prev ? vi.start - prev.end : 0;
        return (
          <Fragment key={vi.key}>
            {gap > 0 && (
              <div
                aria-hidden
                {...railSpaceProps}
                // eslint-disable-next-line layout/no-adhoc-layout -- full-span spacer reserving the rows skipped between a pinned row and the window
                className="col-span-full"
                style={{ height: gap }}
              />
            )}
            {renderLine(lines[vi.index]!, virtualizer.measureElement)}
          </Fragment>
        );
      })}
      {paddingBottom > 0 && (
        <div
          aria-hidden
          // A windowed list keeps its height in an icon rail too.
          {...railSpaceProps}
          // eslint-disable-next-line layout/no-adhoc-layout -- full-span spacer reserving the off-screen rows below the window
          className="col-span-full"
          style={{ height: paddingBottom }}
        />
      )}
    </>
  );
}

/** The column labels the first group's header carries in `first-group` mode. */
interface FirstGroupLabels {
  /** How many leading tracks the group's own header node spans. */
  leadSpan: number;
  /** The label cells for the remaining tracks (actions track included). */
  cells: ReactNode;
  /** The band's own style (the labels' pick scope). */
  style: CSSProperties;
}

/** The `groupGap` token as the margin above a non-first group's band. */
const GROUP_GAP_STYLE: CSSProperties = { marginTop: "var(--group-gap)" };

/** The room ahead of a soft row's first cell that margin group headers sit
 *  in, over the row's own leading padding. */
const GROUP_MARGIN = "var(--soft-group-margin)";
const GROUP_MARGIN_ROW: CSSProperties = { paddingInlineStart: GROUP_MARGIN };

function inMargin<TRow>(group: DataTableGroup<TRow>): boolean {
  return group.headerPlacement === "margin";
}

/**
 * A group's full-span header line. In `first-group` mode (`labels`) the FIRST
 * group's band becomes a subgrid row carrying the column labels; otherwise
 * every header is a full-span band.
 */
function renderGroupHeader<TRow>(
  line: Extract<BodyLine<TRow>, { kind: "header" }>,
  labels: FirstGroupLabels | undefined,
  foldProps: RowFoldProps,
  /** The group's fold trigger, handed to its header. */
  trigger: RowFoldTriggerProps,
  /** Pin the band to the visible part of a sideways-scrolling table. */
  pinBand: boolean,
  /** Open the `groupGap` token's room above the band. */
  gap: boolean,
): ReactNode {
  const { group } = line;
  if (inMargin(group))
    return (
      <div
        key={line.key}
        {...foldProps}
        // No height of its own: its header stands beside the first row, which
        // is one minimum row height tall at least.
        // eslint-disable-next-line layout/no-adhoc-layout -- zero-height full-span line spanning the subgrid table's column tracks; its header is placed over the first row's margin
        className="relative col-span-full"
        style={gap ? GROUP_GAP_STYLE : undefined}
      >
        <Placed
          x={{ start: 0, size: GROUP_MARGIN }}
          y={{ start: 0, size: "var(--soft-row-h)" }}
          layer="raised"
        >
          <Center axis="both" className="h-full">
            {group.header(trigger)}
          </Center>
        </Placed>
      </div>
    );
  return labels ? (
    <StickyStackItem
      key={line.key}
      {...foldProps}
      itemKey={group.key}
      as="div"
      mask
      layer="raised"
      data-slot="data-table-first-group-header"
      // The band IS a subgrid row here (like a data row, same rail), so
      // the label cells below land in the body's own column tracks.
      // eslint-disable-next-line layout/no-adhoc-layout -- first group header is a full-span subgrid row inheriting the host's column tracks
      className="col-span-full grid grid-cols-subgrid items-center part-at-text"
      style={labels.style}
    >
      <div
        // eslint-disable-next-line layout/no-adhoc-layout -- the group label's cell spans the unlabelled leading tracks of the subgrid
        className="min-w-0"
        style={{ gridColumn: `span ${labels.leadSpan}` }}
      >
        {group.header(trigger)}
      </div>
      {labels.cells}
    </StickyStackItem>
  ) : (
    <StickyStackItem
      key={line.key}
      {...foldProps}
      itemKey={group.key}
      as="div"
      mask
      layer="raised"
      // eslint-disable-next-line layout/no-adhoc-layout -- full-span sticky group-header row spanning the subgrid table's column tracks
      className="col-span-full part-at-text"
      // Pinned on the left too, as wide as the table's box: a sideways
      // scroll leaves the label (and its count) in view.
      style={{
        ...(pinBand ? GROUP_BAND_PIN : undefined),
        ...(gap ? GROUP_GAP_STYLE : undefined),
      }}
    >
      {group.header(trigger)}
    </StickyStackItem>
  );
}

/**
 * A group header's fold trigger: the group's line key is in the open set
 * exactly while its rows are drawn (`openKeys`), so the fold reads it. A
 * grouped body always folds over an open set, so a fold without disclosures
 * here is a bug of this file.
 */
function groupTrigger<T>(
  fold: RowFold<T> | RowFoldWithDisclosures<T>,
  key: string,
): RowFoldTriggerProps {
  if (!("disclosure" in fold))
    throw new Error(
      "DataTable: a grouped body's fold has no open set — its group headers have no trigger",
    );
  return fold.disclosure(key);
}

/** A windowed row's measurement ref (the virtualizer's `measureElement`, or
 *  the first commit's probe); the row carries its key for it
 *  (`virtualKeyProps`). */
type RowMeasure = (el: Element | null) => void;

/**
 * One line of the table body, in paint order: a data row, or — grouped — a
 * group's header and footer around its rows. A collapsed group draws its
 * header alone.
 */
type BodyLine<TRow> =
  | {
      kind: "row";
      key: string;
      row: TRow;
      index: number;
      /** The group it is drawn in (grouped). */
      group?: DataTableGroup<TRow>;
    }
  | {
      kind: "header";
      key: string;
      group: DataTableGroup<TRow>;
      /** The first group's header, the one `first-group` labels ride. */
      first: boolean;
    }
  | { kind: "footer"; key: string; group: DataTableGroup<TRow> };

function lineKeyOf<TRow>(line: BodyLine<TRow>): string {
  return line.key;
}

/** A group header's line key — also the group's key in the fold's open set,
 *  so a group's collapse is a flip of a line both lists draw. NUL-prefixed:
 *  never a row key. */
function groupLineKey<TRow>(group: DataTableGroup<TRow>): string {
  return `\u0000group:${group.key}`;
}

/** The ungrouped body's footer — a fold row too, so it slides with the rows. */
const FOOTER_LINE_KEY = "\u0000footer";

/** How far past its window a fold in flight draws (rows) — see `VirtualRows`. */
const MAX_DRAW_PAST_END = 60;

/**
 * The body's lines. The row index is global across groups, so `rowKey(row, i)`
 * stays stable and unique.
 */
function bodyLines<TRow>(
  groups: DataTableGroup<TRow>[] | undefined,
  rows: readonly TRow[],
  rowKey: (row: TRow, index: number) => string,
): BodyLine<TRow>[] {
  if (!groups) {
    return rows.map((row, index) => ({
      kind: "row",
      key: rowKey(row, index),
      row,
      index,
    }));
  }
  const out: BodyLine<TRow>[] = [];
  let index = 0;
  groups.forEach((group, g) => {
    out.push({
      kind: "header",
      key: groupLineKey(group),
      group,
      first: g === 0,
    });
    if (group.collapsed) return;
    for (const row of group.rows) {
      out.push({ kind: "row", key: rowKey(row, index), row, index, group });
      index++;
    }
    if (group.footer != null)
      out.push({ kind: "footer", key: `\u0000footer:${group.key}`, group });
  });
  return out;
}

/**
 * A grouped body as what draws it: each header and footer line on its own,
 * and each group's run of rows — plain lines while the run holds at most
 * `VIRTUALIZE_THRESHOLD` of them, one windowed body past that (or as the
 * caller's `windows` decides for the whole table). A run is keyed
 * by the line before it (its group's header), so its window survives the
 * rows changing under it.
 */
type BodySegment<TRow> =
  | { kind: "line"; line: BodyLine<TRow> }
  | { kind: "window"; key: string; lines: BodyLine<TRow>[] };

function bodySegments<TRow>(
  lines: readonly BodyLine<TRow>[],
  windows: boolean | undefined,
): BodySegment<TRow>[] {
  const out: BodySegment<TRow>[] = [];
  let run: BodyLine<TRow>[] = [];
  let runKey = "\u0000run:start";
  const flush = () => {
    if (
      windows === undefined
        ? run.length > VIRTUALIZE_THRESHOLD
        : windows && run.length > 0
    ) {
      out.push({ kind: "window", key: runKey, lines: run });
    } else {
      for (const line of run) out.push({ kind: "line", line });
    }
    run = [];
  };
  for (const line of lines) {
    if (line.kind === "row") {
      run.push(line);
      continue;
    }
    flush();
    out.push({ kind: "line", line });
    runKey = `\u0000run:${line.key}`;
  }
  flush();
  return out;
}

/**
 * A grouped body as a tree of sticky-stack branches: each part is a segment
 * (drawn as-is) or a nested group's branch — its header, rows, footer and the
 * groups nested under it. A group with no sub-groups stays flat in its
 * parent's parts, so a grouping without nesting draws exactly as before.
 */
type BranchPart<TRow> =
  | { kind: "segment"; segment: BodySegment<TRow> }
  | { kind: "branch"; key: string; parts: BranchPart<TRow>[] };

function groupBranches<TRow>(
  segments: readonly BodySegment<TRow>[],
): BranchPart<TRow>[] {
  interface Open {
    key: string | null;
    parts: BranchPart<TRow>[];
  }
  const root: Open = { key: null, parts: [] };
  // The open groups, outermost first: a header closes every group it does
  // not nest under, and the lines after it belong to it.
  const stack: Open[] = [root];
  for (const segment of segments) {
    if (segment.kind === "line" && segment.line.kind === "header") {
      const group = segment.line.group;
      const parentKey = group.parentKey ?? null;
      while (stack.length > 1 && stack.at(-1)!.key !== parentKey) stack.pop();
      const parent = stack.at(-1)!;
      if (parent.key !== parentKey)
        throw new Error(
          `Table group "${group.key}" names parent "${parentKey}", which does not precede it`,
        );
      const open: Open = { key: group.key, parts: [] };
      parent.parts.push({ kind: "branch", key: group.key, parts: open.parts });
      stack.push(open);
    }
    stack.at(-1)!.parts.push({ kind: "segment", segment });
  }
  return flattenLeaves(root.parts);
}

/** A branch with no sub-branch is its parts inline — no box. */
function flattenLeaves<TRow>(parts: BranchPart<TRow>[]): BranchPart<TRow>[] {
  return parts.flatMap((part) => {
    if (part.kind === "segment") return [part];
    // Whether it has sub-groups, read before they flatten themselves.
    const nests = part.parts.some((p) => p.kind === "branch");
    const inner = flattenLeaves(part.parts);
    return nests ? [{ ...part, parts: inner }] : inner;
  });
}

function renderBranchParts<TRow>(
  parts: readonly BranchPart<TRow>[],
  renderSegment: (segment: BodySegment<TRow>) => ReactNode,
  role: "rowgroup" | undefined,
): ReactNode[] {
  return parts.map((part) =>
    part.kind === "segment" ? (
      renderSegment(part.segment)
    ) : (
      <StickyStackBranch
        key={`\u0000branch:${part.key}`}
        itemKey={part.key}
        role={role}
        // eslint-disable-next-line layout/no-adhoc-layout -- a nested group's branch box spans the subgrid table's column tracks and lays its lines out in them
        className="col-span-full grid grid-cols-subgrid"
      >
        {renderBranchParts(part.parts, renderSegment, role)}
      </StickyStackBranch>
    ),
  );
}

/** A group band pinned to the left edge, as wide as the scroller shows. */
const GROUP_BAND_PIN: CSSProperties = { left: 0, ...SPAN_PIN };

/**
 * A full-span band's content, pinned to the scroller's left edge, as wide as
 * the scroller shows — so a fold line or a placeholder stays readable however
 * far a wide table has scrolled. Inactive, the content as it was.
 */
function PinToView({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}): ReactNode {
  if (!active) return children;
  return (
    <Sticky as="div" edge="left" layer="base" style={SPAN_PIN}>
      {children}
    </Sticky>
  );
}

function alignClass(align: ColumnDef<unknown>["align"]): string | undefined {
  return align === "end"
    ? "text-right"
    : align === "center"
      ? "text-center"
      : undefined;
}

/**
 * A body cell placed per its column's `align`. The cell is a content-sized
 * (`w-fit`) truncation leaf, so `text-*` alone aligns text inside a box that
 * hugs it and never moves the box: an aligned cell sits in a full-track row
 * that justifies it. A start-aligned cell needs none.
 */
function AlignedCell({
  align,
  role,
  meta = false,
  className,
  scope,
  part,
  children,
}: {
  align: ColumnDef<unknown>["align"];
  /** `gridcell` inside a treegrid; absent in a flat table. */
  role?: "gridcell";
  /** A secondary column of a labelled outline: the row's meta caption
   *  (muted, or the selected row's meta colour), as the tree's aligned
   *  columns wore. */
  meta?: boolean;
  /** The presentation's cell type (a soft row's `cell` pick). */
  className?: string;
  /** A pick scope of the cell's own (a soft numeric cell's), on a box-less
   *  wrapper — the grid item stays the cell. */
  scope?: CSSProperties;
  /** The cell's `data-part` (`DataTableParts.cell`). */
  part?: string;
  children: ReactNode;
}) {
  const cell = (
    <Text
      as="div"
      role={role}
      data-part={part}
      className={cn(
        className,
        alignClass(align),
        meta && "text-caption text-row-meta",
      )}
    >
      {children}
    </Text>
  );
  const aligned =
    align !== "end" && align !== "center" ? (
      cell
    ) : (
      <Stack direction="row" gap="none" align="center" justify={align}>
        {cell}
      </Stack>
    );
  return scope === undefined ? (
    aligned
  ) : (
    <div className="contents" style={scope}>
      {aligned}
    </div>
  );
}

function SortIcon({
  active,
  direction,
}: {
  active: boolean;
  direction: "asc" | "desc" | null;
}) {
  const icon =
    direction === "asc"
      ? arrowUpwardIcon
      : direction === "desc"
        ? arrowDownwardIcon
        : unfoldMoreIcon;
  return (
    <span className="pl-2xs">
      <Icon
        icon={icon}
        className={cn(
          "inline-block size-3 align-middle",
          active ? "text-foreground" : SORT_ICON_UNSORTED_CLASS,
        )}
      />
    </span>
  );
}
