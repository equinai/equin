import type { ReactNode } from "react";
import type { ClassName } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import type {
  DataViewMembersRead,
  RowDetailControls,
  RowDetailOptions,
  FieldDef,
  ItemActionsDescriptor,
} from "@plugins/primitives/plugins/data-view/core";
import type { Activation } from "@plugins/primitives/plugins/link-gesture/core";

declare const listStepperBrand: unique symbol;

/**
 * A named channel a stepping list publishes its step through, to the other
 * parts of its surface; make one at module scope with `defineListStepper`
 * (list/web) and hand it to `stepKeys`.
 */
export interface ListStepper {
  readonly name: string;
  readonly [listStepperBrand]: true;
}

/**
 * What a stepping list's published step did: `stepped` — it ran the row
 * activation of the row `delta` away from the selected one; `loading` — that
 * row is not loaded yet, its section's read is growing; `end` — no row there
 * (the selected one is at that end, or not drawn at all).
 */
export type ListStepResult = "stepped" | "loading" | "end";

/** What a list's `renderRow` is handed beside its row (`ListViewOptions.renderRow`). */
export interface ListRowState<TRow> {
  /** Whether the row's `detail` is open. */
  open: boolean;
  /**
   * `field`'s cell for this row, as this DataView draws it — for a row
   * renderer that places a field where it chooses. `field` is one handed to
   * the DataView (in `fields` or `extraFields`), visible column or not; a
   * `rowRead` field is drawn from the read the DataView makes for the rows
   * on screen. The only way to draw a row read: a row component drawn
   * outside its DataView is handed no `cell`, so it cannot reach a read no
   * DataView makes for it. Throws on a field this DataView does not hold, or
   * one without a cell of its own.
   */
  cell: (field: FieldDef<TRow>) => ReactNode;
}

/** What a row's `detail` is handed — the shared {@link RowDetailControls}. */
export type ListDetailControls<TRow = unknown> = RowDetailControls<TRow>;

/** A stepping list's step, as `useListStepper` hands it out. */
export interface ListStep {
  step: (delta: 1 | -1) => ListStepResult;
  /**
   * Move off the selected row, which the caller is about to take out of the
   * list (a reader's Done / Delete): to the next row below, else the one
   * above — inside an open fold row (a bundle), its next member, else its
   * previous one, before any row outside it. `end`: no row to move to.
   */
  stepOff: () => ListStepResult;
}

/**
 * A list row's members (`ListViewOptions.members`): rows of ANOTHER
 * collection, read live per row while it is open and drawn under it as real
 * entries of the list — as an open fold row draws its own (a parcel's mails
 * under its row, selectable, stepped through with j / k). Build it with
 * {@link listMembers}, which checks the member type end to end.
 */
export interface ListMembers<TRow, TMember> {
  /** The row's members, read live while it is open (data-view core's
   *  `membersRead(collection, { where, orderBy })`; "Show more" grows it). */
  read: (row: TRow) => DataViewMembersRead<TMember>;
  /** A member's key: its selection key, its `selectedRowId`, its
   *  `data-row-key`. Never a key of the list's own rows. */
  rowKey: (member: TMember) => string;
  /** How a member draws — the row body, as the list's own `renderRow`
   *  (wrapped in the list's `Row`). Its `cell` draws the members' own
   *  `fields`, never the list's: a member is not a row of its DataView. */
  renderRow: (member: TMember, state: ListRowState<TMember>) => ReactNode;
  /**
   * The members' fields `renderRow`'s `cell` draws (a thread's Files). A
   * `rowRead` field is read for the open row's members — all of them, drawn
   * while it is open — as the DataView reads its own rows' on screen.
   */
  fields?: readonly FieldDef<TMember>[];
  /** A member's leading glyph, as the list's own `renderLeading` (the
   *  selection box shares its box). */
  renderLeading?: (member: TMember) => ReactNode;
  /** As the list's own `leadAlign`. */
  leadAlign?: "center" | "start";
  /** As the list's own `bodyControls`. */
  bodyControls?: boolean;
  /** A member's hover actions (data-view's `defineItemActions`). */
  itemActions?: ItemActionsDescriptor<TMember>;
  /** Where a member goes (a click, Enter, j / k): the members' row
   *  activation, as `DataViewProps.rowActivation` is the rows'. */
  rowActivation?: (member: TMember) => Activation | undefined;
  /** Drawn under the open row, above its members (a trip's itinerary, a
   *  parcel's pickup and tracking). */
  body?: (row: TRow) => ReactNode;
  /**
   * The key of the row whose members hold `selectedRowId` (a thread opened
   * in the reader: its parcel), when the surface knows it — the list cannot
   * tell, a closed row's members being unread. That row opens and is
   * revealed once per selection (as a fold row holding the selected row
   * does); closed by the user under that selection, it stays closed.
   * `undefined`: none, or not known (yet).
   */
  selectedOwner?: string;
}

declare const listMembersBrand: unique symbol;

/**
 * A {@link ListMembers} with its member type erased, as `ListViewOptions`
 * holds it — only {@link listMembers} makes one, so the member type is
 * checked where it is written.
 */
export type ListMembersOf<TRow> = ListMembers<TRow, unknown> & {
  readonly [listMembersBrand]: true;
};

/**
 * Per-view options for the list view, threaded through
 * `DataViewProps.viewOptions.list` and surfaced as the opaque
 * `DataViewRenderProps.options`.
 */
/**
 * The list's options. Opening a row in place is the shared
 * {@link RowDetailOptions} (`detail`, `detailOnActivate`, `detailExclusive`,
 * `openRowId` — the gallery takes the same): the list draws the detail in a
 * band UNDER the row, a sibling of it (never inside, so the detail may hold
 * its own controls), and without `detailOnActivate` every row leads with the
 * tree's disclosure in its glyph's place (in the action cluster on a list
 * that also has `attach`). `detail` needs the default `Row` chrome
 * (`rowChrome: "tree"` throws). Under `detailExclusive` the open row is kept
 * with the list's view state; `openRowId` under it replaces the open row,
 * else it is written open in the expand map. `detail` and the other three
 * open `members` as well.
 */
export interface ListViewOptions<TRow> extends RowDetailOptions<TRow> {
  /**
   * Full row-body override (escape hatch). Owns its own content; still wrapped
   * in the selectable/clickable <Row>. `open` says whether the row's `detail`
   * is open (as `foldBy.renderRow`'s does), so a row may grow in place while
   * it is (a parcel in Mail's Deliveries shows its pickup and tracking under
   * its title, its mails in the detail below).
   */
  renderRow?: (row: TRow, state: ListRowState<TRow>) => ReactNode;
  /**
   * The row body holds controls of its own (a file chip, a link), each
   * wrapped in the row primitive's `RowIsland`: an activating row then draws
   * its control as a full-bleed overlay BESIDE the body (`Row`'s
   * `bodyControls`), so no control is nested in the row's link or button. The
   * rest of the body is click-through — a press on it still activates the row
   * (click, middle- / ⌘-click, Enter, j / k) — so body content that needs the
   * pointer itself (a `title` tooltip) must be an island too. A row draws
   * itself so on its own once an island mounts in it; declaring it saves
   * that switch for each row.
   */
  bodyControls?: boolean;
  /**
   * The row's leading glyph when `renderRow` owns the body — drawn by the
   * list, ahead of the body, so the list can wrap it in the row's
   * expand/collapse disclosure (a merged disclosure puts the chevron in the
   * glyph's place on hover). A glyph drawn inside `renderRow` instead sits in
   * the row's own control, where no disclosure can reach it. Default row
   * chrome only.
   */
  renderLeading?: (row: TRow) => ReactNode;
  /**
   * Row shape. A row is two lines exactly when its placement puts something
   * on line 2 (the record recipe sends prose and identifiers there): the
   * `line2` slot stacked under the title — adjacent text terms on one line,
   * each chip group on a line of its own — with the trailing fields as one
   * right-aligned column beside them. Otherwise it is one line: everything
   * on the title's line, the trailing fields in aligned slots.
   *
   * `1` flattens a row that has a line 2 onto the title's line. There is no
   * `2`: a second line is derived from what is placed on it, so a row with
   * nothing there cannot draw an empty one.
   */
  lines?: 1;
  /**
   * How a two-line row draws its trailing fields (`trail`, then `edge`).
   * `"column"` (default): one right-aligned column, a field per line — the
   * row reads as two columns (what it is, what state it is in), and grows to
   * that column's height when it holds more fields than the row has lines.
   * `"slots"`: the one-line row's aligned slots (a chip starts its slot,
   * anything else ends it, each slot as wide as its widest row), on one line
   * centred beside the stacked title and subtitle — the dense media row
   * (thumbnail · title over subtitle · tags · date) whose height stays the
   * thumbnail's. A one-line row always draws slots.
   */
  stackedTrailing?: "column" | "slots";
  /**
   * Row density. Default follows the surface's `DataViewProps.density`:
   * "sm" when the surface declared itself compact, "md" otherwise. Set it here
   * to pin a density regardless of what the surface asked for.
   */
  size?: "sm" | "md";
  /**
   * The chrome each row is drawn with. `"row"` (default) is the `Row`
   * primitive. `"tree"` draws every row through the tree primitive's
   * `TreeRowChrome` at depth 0 — its height (`treeRowH`), indent, icon box,
   * hover, selected tier and action cluster — so a flat list shown beside a
   * tree of the same records (Pages' Favorites over its page tree) is the
   * same row by construction, not a second hand-tuned look. In this chrome a
   * row is one label line: the title (its read rendering — never the
   * click-to-edit cell, since the label is the row's navigation target)
   * truncates and every other body field
   * renders as a rigid inline cell after it, exactly as the tree view draws
   * its secondary fields; `lines` does not apply.
   *
   * `"none"` draws no chrome at all: the row IS `renderRow`'s body (a card
   * that is its own surface — Flashcards' deck cards), with no padding,
   * hover, selection or action cluster around it. It needs `renderRow`, and
   * refuses what only the chrome draws (`detail`, `frame`, item actions,
   * checkbox selection).
   */
  rowChrome?: "row" | "tree" | "none";
  /**
   * The disclosure look this list pins for its rows' expand/collapse (a
   * `Tree.Disclosure` variant id: `"merged"` — the chevron in the glyph's
   * place, on hover only; `"column"`; `"dimmed-leaf"`), whatever its app's
   * tree-disclosure config says — so one list can wear a look without
   * changing every tree of its app. Absent → the app's. The default row
   * chrome only (a `rowChrome: "tree"` row wears its app's look).
   */
  disclosureVariant?: string;
  /**
   * Per-row title className, composed after the row tone — the list twin of
   * the tree view's `labelClassName` (e.g. the open record's row in a heavier
   * weight).
   */
  labelClassName?: (row: TRow) => ClassName | undefined;
  /**
   * Each row opens in place onto its members — rows of another collection
   * read live while it is open (`listMembers({ read, rowKey, renderRow,
   * … })`), drawn under it as real entries of the list: the `body` first,
   * then the members, a hairline above each, "Show more" while the read can
   * grow. Opening is a row's detail's (`detailOnActivate`, `openRowId`,
   * `openTint`), one row open at a time (as `detailExclusive`). While a row
   * is open its members are the list's selectable rows (checkbox
   * `selection`, its bar and shift-ranges), `selectedRowId` may name one,
   * and j / k (`stepKeys`) step through them with the members' own
   * `rowActivation`; a row with members is itself no row to select or step
   * to. Beside `detail` it throws (a row opens onto one thing), and it
   * needs the default row chrome and no card / fold frame.
   */
  members?: ListMembersOf<TRow>;
  /**
   * An open entry — its row and its detail under it — wears the accent's
   * tint, so the opened record reads as one block (a parcel opened in
   * Mail's Deliveries). The `"card"` / `"fold"` frames mark an open entry
   * by their border instead, so it needs the bare or `"section"` frame.
   * Needs `detail` (or `members`).
   */
  openTint?: boolean;
  /**
   * j / k step the selection to the next / previous row as drawn (sections
   * in order, a collapsed section's rows skipped): the surface's row
   * activation is run for that row, so the step does what a click on it
   * would (opens its detail pane). Bound on the list's surface, yielding to
   * text fields. Needs a row activation and a `selectedRowId` to step from
   * (none selected: j takes the first row). For a list read one item at a
   * time (an inbox).
   *
   * A {@link ListStepper} in place of `true`: the same keys, and the step
   * published to the rest of the list's surface through that stepper
   * (`useListStepper`, list/web) — a reader pane's Done stepping on to the
   * next item as `j` would.
   */
  stepKeys?: boolean | ListStepper;
  /**
   * The box each entry is drawn in. Absent: rows sit flush in the list's band.
   * `"card"`: each entry — the row and, while open, its detail — is ONE raised
   * card (the theme's surface, radius and shadow), its border taking the
   * primary tint while open, the detail on the page ground under a hairline,
   * and the cards a `sm` step apart: rows that are records of their own
   * (sessions, runs), each read as a unit with what it opens onto.
   * `"fold"`: the same card, ghosted at rest — a closed entry is a bare row
   * (no fill, border or shadow, the entries flush), and opening it raises the
   * row and its detail into one card: a heading over what it folds open
   * (decisions under their panel), never a row with a separate box under it.
   * `"section"`: each SECTION is one raised card — a day group's rows, or the
   * whole list ungrouped — its rows flush inside it, a hairline between two:
   * rows that read as one batch under their header (a mail list's days).
   */
  frame?: "card" | "fold" | "section";
  /**
   * The row's action cluster stays painted at rest, not only while the row
   * is hovered — for a short list whose item action IS the point of the row
   * (a page's places beside a map, each with its Save). The cluster keeps its
   * trailing track either way; an action with nothing to offer for a row
   * draws nothing. Default off: a list keeps its title's width in narrow
   * surfaces.
   */
  actionsAtRest?: boolean;
  /**
   * Where the row's leading glyph sits on a row taller than one line:
   * `"center"` (default) — centred on the row; `"start"` — at its top, beside
   * the first line (a `renderRow` that restacks into several lines: Mail's
   * threads beside the reader). On a one-line row the two are the same.
   */
  leadAlign?: "center" | "start";
  /**
   * A caption row over the list: the title field's label on the left, each
   * trailing (trail / edge) field's label over its aligned slot. Default off.
   * Also the view type's `configSchema` option, so a user turns it on from the view's
   * settings (the instance's config-row value arrives merged into `options`).
   */
  columnCaptions?: boolean;
}
