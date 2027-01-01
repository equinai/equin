import type { DrawnRows } from "./drawn-rows";
import { type ComponentType, type ReactNode } from "react";
import type {
  Filter,
  FilterDomainId,
  FilterOpId,
} from "@plugins/network/plugins/live/plugins/filter/core";
import type { BadgeVariant } from "@plugins/primitives/plugins/css/plugins/badge/core";
import type {
  FieldCellContext,
  LiveArms,
  LiveCollection,
  LiveColumnRef,
  LiveColumnsDeclaration,
  LiveOrderBy,
  LivePlainValue,
  LiveRowsCollection,
  LiveValueOrigin,
  NotCollectionRow,
  RowFieldState,
} from "@plugins/network/plugins/live/core";
import type { LinkedHover } from "./linked-hover";
import type { Rank } from "@plugins/primitives/plugins/rank/core";
import type {
  LoadWait,
  ResourceReadiness,
  ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/core";
import type {
  ExpandChange,
  LazyChildren,
  RowSelectionState,
} from "@plugins/primitives/plugins/tree/core";
import type { DataViewId } from "./define-data-view";
import type { GroupByRule } from "./grouping";
import type { FieldOptionsWindow } from "./options-window";
import type { FilterScope } from "./filter-scope";
import type { Nesting } from "./nesting";
import type { PlacementSpec, Slot } from "./placement";
import type { DataViewEntryPlacement } from "./entry-placement";
import type {
  HostedToolbar,
  SectionsToolbar,
  ToolbarArrangement,
} from "./toolbar-arrangement";
import type { Hook } from "@plugins/framework/plugins/hook-value/core";
import type { IconRef } from "@plugins/ui/plugins/icons/core";
import type { AssetPath } from "@plugins/infra/plugins/endpoints/core";
import type { ColorTokenRef } from "@plugins/ui/plugins/tokens/plugins/color-ref/core";
import type {
  Activation,
  LinkTarget,
} from "@plugins/primitives/plugins/link-gesture/core";
import type { StopActivation } from "@plugins/primitives/plugins/dom/plugins/focus-group/core";
import type { LiveDataSource, LiveTreeDataSource } from "./live-data-source";

export type FieldValue = string | number | boolean | Date | null | undefined;

/**
 * A row's cover — the picture a card is, and a list row's leading thumbnail.
 * One of four kinds, each drawn by `CoverFrame` into the same fixed frame so
 * every card stays the same size:
 *
 * - `image` — a URL painted `object-cover` (a URL that is not the app's API).
 * - `asset` — a picture an endpoint serves (`assetPath`), loaded over the
 *   subtree's transport (`useAssetSrc`), so an in-browser server draws it too.
 * - `icon`  — an icon centered on a tinted block (a record without artwork).
 * - `node`  — an arbitrary preview node (a theme swatch, a chord grid),
 *   clipped to the frame.
 *
 * `null` from a cover accessor = this row has no cover: in a covered surface it
 * gets a blank tinted frame (the size never changes).
 */
export type CoverContent =
  | { kind: "image"; src: string; alt?: string }
  | { kind: "asset"; asset: AssetPath; alt?: string }
  | { kind: "icon"; icon: IconRef }
  | { kind: "node"; node: ReactNode };

/**
 * Round-trips a custom column's native cell/editor value ↔ its canonical text
 * storage form. A field type whose value is already a string needs no codec
 * (defaults to `IDENTITY_CODEC`); number/bool/date contribute one so their
 * native values survive the generic `TEXT` storage column. Resolved per field
 * type via `DataViewSlots.ValueCodec` (data-view/web), honoring the `extends`
 * chain — the read twin of the server-side text→typed SQL cast.
 */
export interface ValueCodec {
  decode: (raw: string | undefined) => FieldValue;
  encode: (value: FieldValue) => string;
}

/** Default codec for string-valued types (text/enum): raw text is the value. */
export const IDENTITY_CODEC: ValueCodec = {
  decode: (raw) => raw ?? "",
  encode: (v) => String(v ?? ""),
};

/**
 * Props a per-type add-time column-config editor receives. Rendered in the
 * custom-column Fields settings when the selected field type contributes a
 * `DataViewSlots.ColumnConfig`. `config` is the opaque per-column blob
 * (`FieldDef.config` / `CustomColumnDef.config`); the editor reads/writes it
 * through `onChange` — the host never inspects its shape.
 */
export interface ColumnConfigProps {
  config: unknown;
  onChange: (next: unknown) => void;
}

/**
 * Projects a custom column's opaque per-type `config` blob onto the **generic**
 * `FieldDef` keys it implies — e.g. enum's `config.options` → `FieldDef.options`.
 * Contributed next to the config editor on `DataViewSlots.ColumnConfig`, because
 * the plugin that owns the blob's *shape* is the only one that may read it.
 *
 * This is what keeps `FieldDef.options` the ONE contract every consumer reads.
 * Without it each enum-aware site (cell, inline editor, filter input, group-by
 * section label, …) has to re-derive `field.config.options` itself — and a site
 * that forgets renders the raw stored value (an opaque minted option id) instead
 * of the label, which is exactly how group-by headers came to show internal ids.
 *
 * Pure and called during render: no hooks, no side effects. Only generic keys
 * belong here — `custom-columns` re-applies `id`/`type`/`value`/`onEdit` on top,
 * so a derivation can never redefine a column's identity or storage.
 */
export type ColumnConfigDerive = (config: unknown) => ColumnConfigDerivation;

/**
 * What a type derives from its config: vocabulary only — never the column's
 * identity or storage (`id`, `type`, `config`, the write-backs) and never its
 * values or their read state (`value`, `values`, `pending`, `readError`,
 * `rowState`, which the host stamps from the values read).
 */
export type ColumnConfigDerivation = DistributivePartialOmit<
  FieldDef<unknown>,
  | "id"
  | "type"
  | "config"
  | "onEdit"
  | "onEditValues"
  | "value"
  | "values"
  | "pending"
  | "readError"
  | "rowState"
>;

/** `Partial<Omit<T, K>>` over each arm of a union, so `options` / `optionsResult` stay exclusive. */
type DistributivePartialOmit<T, K extends PropertyKey> = T extends unknown
  ? Partial<Omit<T, K>>
  : never;

/**
 * A row's projected filter value: a scalar `FieldValue` for normal fields, or a
 * `readonly string[]` for multi-value `tags`-style fields (which project via
 * `FieldDef.values`). The in-memory evaluator coerces it to the operator set's
 * `domain` (one DataView-side adapter) before the filter language — which is
 * strict about its row values — sees it.
 */
export type FilterFieldValue = FieldValue | readonly string[];

/**
 * Describes the data source as a hierarchy. Supplied on `DataViewProps` (not the
 * per-view `options` channel) because it gates which views are available and
 * carries write capabilities. Present → the hierarchical views (tree) become
 * selectable; absent → the host drops them from the switcher.
 */
export interface HierarchyConfig<TRow> {
  getParentId: (row: TRow) => string | null;
  /**
   * Additional (parent → row) reference edges: the row ALSO appears as a
   * read-only leaf ("alias") under each returned parent id — e.g. the pages
   * sidebar rendering the pages a page links to as children of that page. Ids
   * are in the same space as `getParentId` / `rowKey`. Alias rows are pure
   * references: they navigate to the row but expose no rename, no row
   * menu/actions, and no drag; a `child` drop or add-child on an alias resolves
   * to the REAL row it references. A returned parent id that isn't a rendered
   * row, equals the row's own id, or equals the row's real parent (the row is
   * already a child there) is skipped.
   */
  getAliasParents?: (row: TRow) => readonly string[];
  /**
   * Where the alias of `row` under `parentId` sits among that parent's
   * children: a rank in the same space as {@link getRank} of the parent's
   * real children (e.g. the pages sidebar: the `docRank` of the link block,
   * minted in the same group as the sub-pages around it), or `null` for a
   * reference with no place in the parent's order. A ranked alias is drawn
   * among the real children by rank; an unranked one (or every one, without
   * this accessor) after them.
   */
  getAliasRank?: (row: TRow, parentId: string) => Rank | null;
  /**
   * A row present ONLY as a reference: drawn under its alias parents
   * (`getAliasParents`) and never at its own place — a live tree's alias
   * target read by id for an open node, whose own parent is not loaded.
   * Absent: every row is drawn where it is.
   */
  referenceOnly?: (row: TRow) => boolean;
  getRank: (row: TRow) => Rank;
  /**
   * DnD reorder/reparent. Omit → read-only nav tree (no drag). The destination
   * is positional INTENT: `dest.parentId` is the destination parent, and
   * `dest.targetId` / `dest.zone` the drop neighbour's row id + side
   * (`"before"`/`"after"`), with `targetId: null` meaning the parent's
   * child-list boundary (`"after"` = append at the end — what a
   * drop-onto-a-row reparent resolves to).
   *
   * There is deliberately **no rank**. A view's rows are always a projection of
   * a shared ordering space (filtered, searched, grouped, or type-scoped), so a
   * rank minted over the rows it can see collides with the siblings it cannot.
   * Every consumer forwards the anchor to its endpoint and lets the server mint
   * against the complete sibling set (`rankAdjacentTo`).
   */
  onMove?: (
    id: string,
    dest: {
      parentId: string | null;
      targetId: string | null;
      zone: "before" | "after";
    },
  ) => void | Promise<void>;
  /**
   * Create child/sibling. Omit → no add buttons. `afterId` is positional intent
   * — place the new row immediately after that existing sibling (absent = the
   * consumer's own default position, normally the end of `parentId`'s children).
   * There is no `rank`: the tree must never mint a key over rows that may be a
   * filtered projection.
   */
  onCreate?: (args: {
    parentId: string | null;
    afterId?: string;
  }) => Promise<string | null | undefined>;
  /**
   * Children listed on demand (a host directory, a remote listing): the rows
   * under a node arrive only after the tree asks for them. `hasChildren` gives a
   * row a chevron before any child is loaded; `state` says where its listing
   * stands (`unloaded` / `loading` / `loaded` / `failed` with a retry), which the
   * tree renders as a placeholder child row; `load` is called by the tree for
   * every OPEN, visible, `unloaded` row — after a chevron click, expand-all,
   * reveal, or an expand map restored on reload alike — so the consumer fetches
   * on first expand without watching the expand map itself; `onOpenChange`,
   * when given, is told the open rows each time that set changes, so a source
   * keeping listings live lets go of a collapsed one. Absent → every row's
   * children are already in `rows`.
   */
  lazyChildren?: LazyChildren<TRow>;
  /**
   * Open a row's label editor from outside the tree — a context menu's
   * Rename, or a row the host just created itself (not through `onCreate`):
   * the row whose label (the primary field, which must write back with
   * `onEdit`) opens for editing once it is painted, as a row `onCreate`
   * made does. Each request is a new object: the same id asked twice opens
   * it twice. `null` / absent: nothing asked.
   */
  editLabel?: { readonly id: string } | null;
}

/**
 * The hierarchy of a LIVE tree (`DataViewLiveOrigin.hierarchy`, over a
 * `liveDataSource` whose collection declares `tree`): only what the consumer
 * adds — the writes and the reference edges. The structure is the
 * collection's: a row's parent and rank are its `tree.parent` / `tree.rank`
 * columns, and its children are read per open node (`web/internal/live-tree`),
 * so `getParentId` / `getRank` / `lazyChildren` cannot be spelled here.
 *
 * `onMove` / `onCreate` mean exactly {@link HierarchyConfig}'s — positional
 * intent, the server mints the rank against the complete sibling set (a partial
 * level never shows it all).
 */
export interface LiveHierarchyConfig<TRow> {
  getParentId?: never;
  getRank?: never;
  lazyChildren?: never;
  /** Use {@link LiveHierarchyConfig.aliases}: an unloaded row's alias parents cannot be asked. */
  getAliasParents?: never;
  /**
   * The read-only reference children ("aliases" — {@link
   * HierarchyConfig.getAliasParents}'s edges, asked from the parent's side)
   * of every row the tree's windows hold, as a DECLARED read, never a
   * consumer-held map: `collection` holds one row per parent (keyed by the
   * tree row's id; no row: no references) and `targets` its referenced ids.
   * The tree reads it by id for the rows its windows hold — one `{ ids }`
   * read per loaded level, in chunks of the collection's `maxIds` — so what
   * it holds is bounded by the windows, never by the edge set. A target no
   * window holds is read by id (`useLive(c, { ids })`) while its alias
   * parent is open. A node with alias children has a chevron. Built with
   * `treeAliases()` (data-view web), which types `targets` by the collection.
   */
  aliases?: LiveTreeAliases;
  onMove?: HierarchyConfig<TRow>["onMove"];
  onCreate?: HierarchyConfig<TRow>["onCreate"];
}

/**
 * A live tree's reference edges ({@link LiveHierarchyConfig.aliases}), their
 * row type erased — `treeAliases()` (data-view web) builds one typed by the
 * collection it reads.
 */
export interface LiveTreeAliases {
  /** Any collection read by id (`:rows`) — a lookup-only one, a window, an `all` set — keyed by one field. */
  readonly collection: LiveRowsCollection<unknown> & { readonly id: string };
  /** The ids one parent's edge row references. Erased here; typed by `treeAliases()`. */
  readonly targets: (edges: unknown) => readonly string[];
  /**
   * Where one referenced id sits among the parent's children, in the tree's
   * `rank` space ({@link HierarchyConfig.getAliasRank}); `null` (or absent) =
   * after the real children. Erased here; typed by `treeAliases()`.
   */
  readonly rank?: (edges: unknown, target: string) => Rank | null;
}

/**
 * A typed create affordance — a single "make a new row" action. Non-generic
 * (a creator produces a *new* row, so there is nothing to parametrize on
 * `TRow`), deliberately unlike `HierarchyConfig<TRow>`. The host renders a list
 * of these in the toolbar (1 → `Button`, N → `+` menu) and threads them to
 * views for opt-in surfaces (gallery trailing card + empty-state CTA).
 */
export type CreateOption = CreateOptionBase &
  (
    | {
        /** Run the create action. May be async — the host tracks in-flight busy state. */
        onSelect: () => void | Promise<unknown>;
        activation?: never;
      }
    | {
        /**
         * A creator that OPENS somewhere (a "new app" flow, a create form in
         * its own pane) rather than creating in place: a link, so ⌘/Ctrl- and
         * middle-click open it in a new browser tab. Never an `onSelect` that
         * runs a `LinkTarget` — that drops every gesture but the plain click.
         */
        activation: LinkTarget;
        onSelect?: never;
      }
  );

interface CreateOptionBase {
  /** Stable id (used as the React key in the menu / button list). */
  id: string;
  /** Action label, e.g. "New story", "Import MIDI". */
  label: string;
  /** Already-sized icon element (matches the `CoverContent` icon convention). */
  icon?: ReactNode;
  /** Longer description shown as a muted sub-line in the N-creator menu only. */
  description?: string;
  /**
   * On a `{ kind: "sections" }` surface: the view-instance ids whose section
   * header offers this creator. Absent ⇒ every section. Ignored by every
   * other chrome, which has one create affordance for the whole surface.
   */
  views?: readonly string[];
}

/**
 * Declares a data source as multi-selectable. Presence on `DataViewProps`
 * (mirroring `hierarchy`) enables checkbox multi-select in the views that
 * support it (the nested table and the list). Gate on `selection != null`,
 * NOT on `bulkActions` truthiness — `selection={{}}` still activates selection.
 */
export interface SelectionConfig {
  /** Bulk-action buttons in the SelectionBar (rendered inside the multi-select
   *  provider, so they may call useMultiSelect()). */
  bulkActions?: ReactNode;
  /**
   * Where the selection bar floats while rows are checked: `"top"` (default)
   * a strip pinned under the top edge of the scroller, `"bottom"` a raised
   * pill centred at the bottom of the list's viewport (`SelectionBar`'s
   * `placement`).
   */
  bar?: "top" | "bottom";
}

/**
 * A view's {@link SelectionConfig} as the host hands it down: plus the key
 * the selection is kept under (`MultiSelectProvider`'s `keep`) — the surface
 * and view instance, so a remount or reload of the same place gives the
 * selection back, and two views never share one.
 */
export interface ViewSelection extends SelectionConfig {
  keep: string;
}

/**
 * Finder-style row selection — a SET of rows plus the anchor a range grows
 * from — controlled by the consumer. A separate thing from the checkbox
 * {@link SelectionConfig}: no checkboxes, no bar; the rows themselves are the
 * selection's gestures (click, ⌘/Ctrl-click, Shift-click, Shift+↑/↓, ⌘/Ctrl+A,
 * Escape), every change reported through `onChange` as the next whole state
 * (`nextRowSelection`, tree/core, computes it over the rows as painted).
 *
 * `selectedRowId` stays the primary (opened / focused) row; with this set the
 * highlight and `aria-selected` come from `selected`. Honoured by the nested
 * table.
 */
export interface RowSelectionConfig extends RowSelectionState {
  onChange: (next: RowSelectionState) => void;
}

/**
 * Rows are native drag sources (HTML5 drag and drop — not a reorder: see
 * `manualOrder` / `HierarchyConfig.onMove` for that). The drag's
 * `DataTransfer` MIME type is the contract with whatever accepts the drop, so
 * a drop target in another plugin needs no shared context.
 */
export interface RowDragConfig<TRow> {
  /**
   * Write the dragged rows onto the drag. They are the grabbed row's
   * {@link RowSelectionConfig} selection when it is in it (in painted order),
   * else the grabbed row alone. With more than one, the drag image reads
   * "N items".
   */
  write: (rows: readonly TRow[], dt: DataTransfer) => void;
  /**
   * Hand the drag to the host instead of the browser — an installed app
   * window dragging files out as real files, which no browser drag can carry.
   * Answer the drag's end (it settles once the drop or the cancel lands), or
   * `null` to drag in the page as usual (`write`). A handed-off drag cancels
   * the browser's: no `dragend` follows, so the rows count as dragging — no
   * drop on themselves — until the answer settles.
   */
  handOff?: (rows: readonly TRow[]) => Promise<unknown> | null;
}

/** Where a drop on a view's empty space landed: the view instance (a
 *  `sections` surface stacks several) and the group-by section, if any. */
export interface RowDropPlace {
  viewId: string;
  group: string | null;
}

/** Where a drop over a row lands: into the row (`placement: "into"`), or
 *  in the gap before / after it (`placement: "between"`). A gap has ONE
 *  spelling: `"after"` the row painted above it, `"before"` only for a
 *  section's first row (the gap above it has no row above). */
export type RowDropEdge = "into" | "before" | "after";

/**
 * Rows (and, optionally, the view's empty space) are native drop targets.
 *
 * Two placements. **`"into"`** (default): a row that `accepts` the drag reads
 * highlighted (the drop-into ring) and takes the drop. **`"between"`**: the
 * drop goes in the gap above or below the row under the pointer (its nearer
 * half), drawn as an insertion line there — for an ordered list the drop is
 * inserted into (a sidebar's Favorites). The gap between two rows is one
 * target whichever of them the pointer is over: `accepts` / `onDrop` see it
 * as `"after"` the upper row, and one line is drawn for it.
 *
 * A row that does not accept lets the drop fall through to `background`; with
 * nothing accepting the pointer shows no-drop. Under a hierarchy (the nested
 * table, `"into"`) a row that does not accept hands the drop to its nearest
 * accepting ancestor instead — a file row's drop goes into its folder, the
 * folder highlighted with its rows — and the roots' to `background`. A drag
 * of this view's own rows is no drop over itself, inside itself, or onto the
 * parent already holding every one of them (it cancels). Independent of sort
 * and of reordering: it works under any field sort.
 *
 * The `DataTransfer` is only readable during the drop event: read it before
 * the first `await` in `onDrop`.
 */
export interface RowDropConfig<TRow> {
  /** Can `row` take a drag carrying these MIME `types` at `edge` (always
   *  `"into"` under the default placement)? The data itself is not readable
   *  until the drop — decide by type. */
  accepts: (row: TRow, types: readonly string[], edge: RowDropEdge) => boolean;
  onDrop: (
    row: TRow,
    dt: DataTransfer,
    edge: RowDropEdge,
    ctx: RowDropContext,
  ) => void | Promise<void>;
  /** Into the row (default), or between rows. List view only takes
   *  `"between"`; the nested table drops into. */
  placement?: "into" | "between";
  /** The view's empty space — between and around the rows (a non-accepting
   *  row's area included); per group-by section in a list. Under
   *  `"between"` it is the gap after the section's last row — that row's
   *  own `"after"` gap when the row accepts it (the same target, line and
   *  `onDrop` as the row's lower half), else this handler's. */
  background?: {
    accepts: (types: readonly string[], at: RowDropPlace) => boolean;
    onDrop: (
      dt: DataTransfer,
      at: RowDropPlace,
      ctx: RowDropContext,
    ) => void | Promise<void>;
  };
  /** The cursor's drop effect over an accepting target. Default `"move"`. */
  dropEffect?: "move" | "copy" | "link";
  /**
   * A collapsed accepting row with children (or lazily, maybe some) springs
   * open after the drag rests on it this long; the rows a drag opened close
   * again when it ends anywhere but inside them. Default 700 ms (tree's
   * `SPRING_OPEN_MS`). Nested table only.
   */
  springOpenMs?: number;
}

/**
 * What a drop knows about the view it landed in. `order` is the view's manual
 * order at the drop's gap — present under `placement: "between"` while the
 * view renders in its manual order (no sort overrides it) and that order can
 * place rows (`ManualOrderConfig.onInsert`); else `null`. `insert(keys)` puts
 * those row keys, as one run in the given order, in the gap the insertion line
 * was drawn at — after the section's last row for a background drop. A key may
 * name a row the consumer has not created yet: insert it FIRST, then write the
 * data, and the new row renders where it was dropped.
 */
export interface RowDropContext {
  order: { insert: (keys: readonly string[]) => Promise<void> } | null;
}

/** {@link RowDropConfig} as a view receives it: the host has bound the view
 *  instance into `background`, so a view passes only its group. */
export type ViewRowDropConfig<TRow> = Omit<
  RowDropConfig<TRow>,
  "background"
> & {
  background?: {
    accepts: (types: readonly string[], group: string | null) => boolean;
    onDrop: (
      dt: DataTransfer,
      group: string | null,
      ctx: RowDropContext,
    ) => void | Promise<void>;
  };
};

/** The row an item action acts on — what a view hands an action arm. */
export interface ItemActionTarget<TRow> {
  row: TRow;
  /** True when this row has at least one child in the data source's hierarchy. */
  hasChildren: boolean;
}

/**
 * Where an action is being drawn: `"cluster"` — the row's action cluster (the
 * hover-revealed chip, or its at-rest twin); `"primary"` — the view's one
 * primary-action slot (over a card's cover or a list / table thumbnail).
 * The gallery card's and the thumbnail's slot own the look: a plain
 * `IconButton` inside draws as the round filled button (`PrimaryActionLook`),
 * so an action never draws that button itself. (The masonry tile's slot
 * draws its action as given.)
 */
export type ItemActionPlacement = "cluster" | "primary";

export interface ItemActionProps<TRow> extends ItemActionTarget<TRow> {
  placement: ItemActionPlacement;
}

/**
 * Where an action belongs, declared once at the contribution site so every view
 * honours the same answer:
 *
 * - `"revealed"` — the default: the hover-revealed cluster.
 * - `"persistent"` — painted at rest where the view has an at-rest region (a
 *   table's trailing track).
 * - `"primary"` — THE row's main verb (Sonata's Play): the view's primary slot
 *   when it has one (revealed on hover), else demoted to `"persistent"`. At most
 *   one per item-action set.
 *
 * Whether an action rests is decided in ONE place (`itemActionRests`, applied by
 * `useItemActionZones`): `persistent` rests unless it declares `useActive` (then
 * only while active); `revealed` / `primary` rest only while active (a
 * `primary` demoted to a view's cluster always rests). A view
 * without an at-rest region demotes everything to its revealed cluster — never
 * drops it.
 */
export type ItemActionZone = "revealed" | "persistent" | "primary";

/**
 * Which of an arm's actions a row draws, by the rest rule (which ZONES an arm
 * holds is decided once per view by `useItemActionZones`, never per row):
 *
 * - `rest` — `true` ⇒ only those resting at rest for this row, `false` ⇒ only
 *   those NOT resting (the hover arm); omitted ⇒ no rest filter.
 * - `demotePrimary` — the view has no primary slot, so a `"primary"` action
 *   always rests.
 */
export interface ItemActionFilter {
  rest?: boolean;
  demotePrimary?: boolean;
}

/** One contribution of an item-action set, as the zone rule sees it. */
export interface ItemActionEntry {
  zone: ItemActionZone;
  /** The contribution declares `useActive` — its rest state depends on the row. */
  hasActive: boolean;
}

/**
 * One action of an item-action set, as a view draws it: its zone rule
 * (`ItemActionEntry`), a key unique in the set, and `draw` — the action for
 * one row, isolated (its contribution's item middlewares: error boundary,
 * element-picker lineage) with the rest filter applied.
 */
export interface ItemActionItem<TRow> extends ItemActionEntry {
  kind: "item";
  key: string;
  draw: (props: ItemActionProps<TRow>, filter: ItemActionFilter) => ReactNode;
}

/**
 * A node the set's layout places among its actions — an overflow group (its
 * `⋯`), a divider, a spacer — as slot-render's tree read hands it over
 * (`SlotLayoutNode`): opaque, drawn through its own `render`, its members
 * (drawn by the view) passed as `children`. No node type is named here.
 */
export interface ItemActionNode<TRow> {
  kind: "node";
  /** The node's id in the layout: a stable React key. */
  key: string;
  /** It holds members (an overflow group, a header); a leaf otherwise. */
  container: boolean;
  /** Its members are put out of the way, shown on demand (the `⋯`). */
  overflow: boolean;
  /** Its members, in order — `[]` for a leaf. */
  members: readonly ItemActionLayoutEntry<TRow>[];
  /** Draws the node at rest, its drawn members as `children`. */
  render: (args: {
    children?: ReactNode;
    orientation: "horizontal" | "vertical";
  }) => ReactNode;
}

/** One entry of an item-action set's layout tree: an action, or a node. */
export type ItemActionLayoutEntry<TRow> =
  ItemActionItem<TRow> | ItemActionNode<TRow>;

/** An item-action set's layout — its actions and the nodes between them, a
 *  container's members inside it — not known until the slot's layout is (a
 *  read, never an empty list standing in for it). */
export type ItemActionItemsRead<TRow> =
  | Exclude<ResourceReadiness, { status: "ready" }>
  | { status: "ready"; entries: readonly ItemActionLayoutEntry<TRow>[] };

/**
 * Minimal item-actions surface the views consume. `defineItemActions` (web)
 * returns a value satisfying this PLUS the callable contribution-registrar.
 *
 * ONE read per view (`useItemActionZones` calls it), never per row: the set's
 * layout is the same on every row, so a row draws only the actions its arm
 * can hold (and the layout's nodes around them) — each in its own isolated box — with no per-row slot render,
 * layout middleware or host measurement (the Sonata library's cards mounted
 * four full slot renders each, ~half of their mount).
 */
export interface ItemActionsDescriptor<TRow> {
  useItems: Hook<() => ItemActionItemsRead<TRow>>;
}

/**
 * One member of a field's closed value set — and how that member PRESENTS.
 *
 * An option describes itself: the chip cell reads `variant`/`hint` straight off
 * the option, so a surface no longer keeps a value→label map and a parallel
 * value→variant map that a render site has to join by hand.
 *
 * Deliberate no-ops: the inline editors and the filter operand input draw
 * `ToggleChip`s, whose vocabulary is not `BadgeVariant`, so they stay untinted;
 * group-by section labels and the control summaries are text-only; server-side
 * filter SQL never reads options at all, so a tint never reaches the server.
 */
export interface FieldOption {
  /**
   * The value's canonical spelling (`fields/core`'s `optionKey`): a string
   * value is itself, a boolean / number its `String` (an enum over a
   * {@link FieldDefBase.valueDomain}), and `"null"` labels the field's
   * no-value — its cell, its group-by "None" section and its filter chip.
   */
  value: string;
  label: string;
  /** Chip tint for the READ cell. Default `"muted"`. */
  variant?: BadgeVariant;
  /** Tooltip on the read chip — why this value means what it means. */
  hint?: string;
  /** Labels filter chips and group sections, but the read cell draws nothing
   *  (`fields/core`'s `FieldOptionMeta.quiet`). */
  quiet?: true;
  /**
   * The value's identity glyph — drawn by a group header (the section this
   * option buckets into, `DataViewSection.identity`) before its label.
   */
  icon?: IconRef;
  /**
   * The value's colour, as a declared colour token (`ColorTokenRef`): tints
   * the identity chip of its group header, and — without a `variant` — the
   * read cell draws a dot in it before the label.
   */
  tint?: ColorTokenRef;
  /**
   * The `value` of this option's parent option, making the set a forest
   * (e.g. a place category under its group). Absent → a root. Read by
   * {@link optionDescendants} (the "incl. nested" tags operators); a value that
   * names no option, or a cycle, is tolerated there.
   */
  parent?: string;
  /**
   * Group-by draws this option's section even when no row holds it — its
   * header and an empty band (a drop target for a manual order's `onReseat`).
   * A section the user made and has not filled yet. Default off: a value no
   * row holds draws no section.
   */
  alwaysGroup?: true;
  /**
   * A value rows carry that is set by other means than this field's editor (a
   * mail role — Inbox, Trash — which triage moves, not a label edit): an
   * editor neither offers it nor removes it from a row, while filters, cells
   * and sections still name it by its option.
   */
  fixed?: true;
  /** The option's own colour (`#rrggbb`, user data — a tag's): a grouping that
   *  carries it to its bucket (`GroupBucket.swatch`) has the section header draw
   *  it as a dot before the label. */
  swatch?: string;
  /** The value's picture, as an image URL (an artist's photo, a person's
   *  avatar): a grouping carries it to its bucket (`GroupBucket.image`) and
   *  the section header draws it as a round avatar before the label — in
   *  place of the glyph or the colour dot. */
  image?: string;
}

/**
 * Per-row emphasis. `"muted"` dims the row's own text, so a switched-off /
 * archived / finished row reads inactive without spending a chip on saying so;
 * `"strong"` weights it, so an unread row stands out from the read ones.
 *
 * Declared here rather than reusing `css/text`'s `TextTone`: that lives in a
 * plugin with no `core` barrel, and only two of its four tones mean anything
 * for a row.
 */
export type RowTone = "default" | "muted" | "strong";

/**
 * A field's option set as a READ STATE — for a field whose closed value set is
 * not known up front but read (a live source's facet: the values its column
 * takes, `liveDataSource({ facets })`). Its not-ready arms are a read's own
 * (`ResourceReadiness`: the typed failure and its `refetch`); `loading` and
 * `error` are states the filter input renders as such, never as an empty list
 * — "no options yet" is not "this column has no values".
 */
export type FieldOptionsResult =
  | Exclude<ResourceReadiness, { status: "ready" }>
  | { readonly status: "ready"; readonly options: readonly FieldOption[] };

/**
 * A field's option set is declared (`options`), read whole (`optionsResult`)
 * or read as a searched window (`optionsWindow`) — never two of them, so no
 * reader has to pick which one wins.
 */
type FieldOptionsSpec =
  | {
      /** type:"enum"/"tags" — the closed value set, and how each value PRESENTS.
       *  Read by the chip cell, the inline editor, the filter input and the
       *  group-by section label. See {@link FieldOption}. */
      options?: FieldOption[];
      optionsResult?: never;
      optionsWindow?: never;
    }
  | {
      options?: never;
      /** The closed value set as a read state (see {@link FieldOptionsResult}).
       *  Read by the filter input, which renders its loading and error arms. */
      optionsResult: FieldOptionsResult;
      optionsWindow?: never;
    }
  | {
      options?: never;
      optionsResult?: never;
      /**
       * An open value set, read one window at a time by the filter input
       * (see {@link FieldOptionsWindow}). Only the filter input reads it; a
       * cell shows the raw value.
       */
      optionsWindow: FieldOptionsWindow;
    };

/**
 * A field's per-row live read ({@link FieldDefBase.rowRead}), its read type
 * erased — `rowRead()` (data-view web) builds one typed by what it reads:
 * a live VALUE per row (`kind: "value"`), or ONE ROW of a collection per row
 * (`kind: "row"` — a row's parent, say).
 */
export type FieldRowRead<TRow> =
  FieldValueRowRead<TRow> | FieldCollectionRowRead<TRow>;

/** A per-row read of a live value: one tuple of `value` per row on screen. */
export interface FieldValueRowRead<TRow> {
  readonly kind: "value";
  /** The live value read once per row on screen. */
  readonly value: LivePlainValue<
    unknown,
    Record<string, string>,
    LiveValueOrigin
  >;
  /** The row's tuple of `value`; `null`: this row reads nothing. */
  readonly params: (row: TRow) => Record<string, string> | null;
  /**
   * The cell, handed the row's read — `loading` while the row is off screen
   * or reads nothing (`params` `null`). Erased here; typed by `rowRead()`.
   */
  readonly cell: (row: TRow, read: unknown) => ReactNode;
}

/**
 * A per-row read of one row of a collection: the rows on screen name the ids
 * they read (`id`), read together as ONE `{ ids }` read of `collection`.
 */
export interface FieldCollectionRowRead<TRow> {
  readonly kind: "row";
  readonly collection: LiveCollection<unknown, unknown, string>;
  /** The id of the row this row reads; `null`: it reads none. */
  readonly id: (row: TRow) => string | null;
  /**
   * The cell, handed the read row as a `ResourceResult` (`null` data: not in
   * the collection) — `undefined` while the row is off screen or reads none.
   * Erased here; typed by `rowRead()`.
   */
  readonly cell: (row: TRow, read: unknown) => ReactNode;
}

/** A field of a DataView's schema. One of `options` / `optionsResult` / `optionsWindow` (see {@link FieldOptionsSpec}). */
export type FieldDef<TRow> = FieldDefBase<TRow> & FieldOptionsSpec;

/** Every {@link FieldDef} property but its option set. */
interface FieldDefBase<TRow> {
  id: string;
  label: string;
  /**
   * The table column's header text. Default: `label`. `false` ⇒ the column is
   * UNLABELLED — its header cell renders empty (a glyph or position column whose
   * meaning is obvious from its cells) — while the field keeps `label` in every
   * "choose a field" surface (sort, filter, group-by, Properties). A string
   * replaces `label` in the header only. Read by the table view alone.
   */
  header?: string | false;
  /** Field type id (open registry id). Default "text". */
  type?: string;
  /** Comparable projection used for sort/search/filter. */
  value?: (row: TRow) => FieldValue;
  /**
   * The filter domain an `enum` field's VALUES live in when they are not its
   * option strings: an enum over booleans (a probe verdict's `true` /
   * `false`, labelled Online / Offline) or numbers. `value` returns the raw
   * value, `options` are keyed by its canonical spelling (`"true"`), and the
   * enum operators lower a picked option back to the value it spells — so
   * the in-memory evaluator and a server column filter the same values.
   * Absent = the values are the option strings themselves.
   */
  valueDomain?: "boolean" | "number";
  /**
   * The values in their declared order (an ordinal enum — `LiveField.order`,
   * from `enumTextField(values, { ordered: true })`): a sort on the field
   * orders rows by each value's position here, as the server orders a live
   * window by it — never by the text. A value it does not list sorts last.
   * Absent = sorted by `value` as it compares.
   */
  valueOrder?: readonly string[];
  /**
   * The field's options are listed in the order the USER arranged them (a
   * tag tree's roots): grouped by the field, the groups follow it, a value no
   * option names after them. Absent = options say how values present, never
   * where they stand (a text field's groups are then in value order).
   */
  optionOrder?: "manual";
  /**
   * The field's number adds up: a group's total of it says something (plays,
   * a song's length — never a year, a rating or a longest time), so a grouped
   * view can order its groups by it.
   */
  total?: true;
  /**
   * The text field sorts as people read it (`LiveField.textOrder`, from
   * `textField({ textOrder: "reading" })`): a sort compares each value's
   * reading-order key (network/live/filter's `readingKey`) by code point —
   * what the server orders a live window by. Absent = sorted by `value`.
   */
  textOrder?: "reading";
  /**
   * A date field's all-day companion (`LiveField.allDayFlag`, from
   * `dateField({ allDayFlag })`): the id of the boolean field flagging the rows
   * whose value is a calendar date held at UTC midnight. The date filter's
   * lowering compares those rows by their date and the rest by the reader's
   * local day, so an all-day event stays "today" all day in any zone. Its
   * value is semantics, not presentation: no override sets it.
   */
  allDayFlag?: string;
  /**
   * Multi-value projection for tags-style fields. Folded into search and read by
   * the filter as a `stringArray` row value. Mutually exclusive with `value`.
   * Grouped (opt-in, `groupable: true`), a row sits under each of its values.
   */
  values?: (row: TRow) => string[];
  /**
   * Structured, display-only projection. Read ONLY by the field type's cell
   * (`TableCellProps.data`). Never sorted, filtered, grouped or searched — pair
   * it with `value` if the field must also be comparable.
   */
  data?: (row: TRow) => unknown;
  /**
   * Custom renderer; falls back to String(value ?? ""). `context` carries the
   * field's `extent` when it declares `extent: true` (`FieldCell` hands it);
   * a site drawing the cell alone (a title, a cover) may omit it — no peers.
   */
  cell?: (row: TRow, context?: FieldCellContext) => ReactNode;
  /**
   * What the field's own `cell` (or `token`) draws on a row, as one comparable
   * value (`null`: it draws nothing). A row view leaves out a value most rows
   * share (common-value elision), comparing a field that draws itself by THIS,
   * never by its `value` — two rows sharing a value may draw different things
   * (a "resting" card's "2 days" and "5 days"). Absent on such a field: it is
   * never left out. Only beside `cell` / `token` (else it throws).
   */
  drawnValue?: (row: TRow) => string | null;
  /**
   * Which of its type's named display forms the field's cell draws (a date
   * as `"month-year"` — "Oct 2025" — instead of its default "3d ago"). The
   * type's cell declares the forms it draws (`DataViewSlots.Cell({
   * displays })`); a name it does not declare throws when the cell is drawn.
   * Absent = the type's default form. Ignored where `cell` is the field's own.
   */
  display?: string;
  /**
   * The renderer for the field drawn as a TOKEN — a gallery card's token line,
   * a compact meta run (`FieldCell context="token"`) — where a short form reads
   * better than the cell (`12×` beside a play-count bar). Resolution there:
   * `token` → `cell` → the type's cell. The cell context ignores it.
   */
  token?: (row: TRow, context?: FieldCellContext) => ReactNode;
  /**
   * `true`: the field's cells are handed its EXTENT (`context.extent`) — the
   * smallest and largest finite number `value` returns across the rows the
   * view shows, computed once per view by the body (only for such fields; no
   * cost for the rest) — so a cell can draw its value against its peers (a
   * play count's bar). `null` when no row holds a number.
   */
  extent?: true;
  /**
   * The field's values FAILED to load and no earlier values are held — set by a
   * field whose values come from a read of its own (a field extension). Every
   * cell of the field then renders the failure with its Retry instead of a
   * value, so a failed read never passes for a column of unset cells. Absent
   * while the values are loading or known.
   */
  readError?: { error: Error; refetch?: () => Promise<void> };
  /**
   * The field's values are NOT KNOWN YET — set by a field whose values come
   * from a read of its own (a field extension) while that read is loading
   * with nothing held. Every cell of the field renders the loading block, and
   * a view that groups, sorts or filters by it renders its loading state:
   * whatever `value` returns meanwhile (an enum's `null` is its "None"
   * bucket) would be a claim about every row that then reverses. Absent once
   * the values are known, or failed (`readError`, which a view laid out by
   * the field renders in place of its rows).
   */
  pending?: boolean;
  /**
   * How much is known about ONE row's value — HOST-STAMPED, never authored:
   * set by the client-values fold for a field whose reader answers per row
   * (`rowPending` / `rowFailed`, `network/live`), from the same call as
   * `value`, so the two cannot disagree. A row not `known`: its cell draws the
   * loading block or the failure (and is not editable), and a view laid out by
   * the field keeps it OUT of the layout — drawn in the pending tail under the
   * view until its value lands — rather than file it under a bucket, a
   * position or a match it does not have. Absent = every row is known (or the
   * whole field is `pending` / failed).
   */
  rowState?: (row: TRow) => RowFieldState;
  /**
   * The field's cell draws a live read of its OWN per row (a folder's item
   * count, a row's probe) — declared here, never a `useLive` inside `cell`.
   * The DataView reads it, ONE list read per field, for the rows on SCREEN
   * (`useVisibleRowKeys`: settled, so a fling reads none of the rows it flies
   * past) and releases a row's tuple the moment the row leaves it — so what a
   * list keeps subscribed is bounded by what it shows, never by its length,
   * nor by how far it was scrolled. A row off screen is handed `loading`.
   * Built with `rowRead()` (data-view web), which types `cell`'s read by the
   * declaration; a field declares `rowRead` or `cell` / `token`, never both.
   */
  rowRead?: FieldRowRead<TRow>;
  /**
   * Inline-edit write-back. Present → the table cell for this field becomes
   * editable (click-to-edit); absent → the cell stays read-only (the default for
   * every existing consumer). The host resolves a per-type editor via the
   * `data-view.cell-editor` slot and calls this on commit. Consumer owns
   * persistence — data-view stays presentational.
   */
  onEdit?: (row: TRow, next: FieldValue) => void | Promise<void>;
  /**
   * Multi-value inline-edit write-back. Pairs with `values` exactly as `onEdit`
   * pairs with `value`: present → the table cell becomes editable and the host
   * calls this with the full new array on commit. Mutually exclusive with `onEdit`
   * in practice (a field is scalar or multi). Consumer owns persistence.
   */
  onEditValues?: (row: TRow, next: string[]) => void | Promise<void>;
  /**
   * What a text edit of this field starts with selected, as `[start, end]`
   * offsets into the value being edited — a file's name without its
   * extension, as a file manager selects it. Absent: the whole value.
   */
  editSelection?: (row: TRow, value: string) => readonly [number, number];
  /** Default: true when `value` is present. */
  sortable?: boolean;
  /**
   * Whether the group-by picker offers this field. Default: true when the
   * field's type declares a grouping (`DataViewSlots.Grouping`), false
   * otherwise — mirroring how `sortable` defaults off `value`. A scalar field
   * a view of the same source groups by is offered whatever this says, an
   * explicit `false` included: the picker marks the grouping in effect.
   *
   * A multi-valued field (`values`) is groupable only with `groupable: true`:
   * grouped, a row sits in EVERY section of its values (none: the "None"
   * section), one entry per placement (`DataViewRowEntry.placement`). In
   * memory only — a live source does not offer it (no server partition of a
   * multi-valued column yet) — and its rows take no drag: one rank and
   * several sections give a drop no single meaning. A field with neither
   * `value` nor `values` is never groupable.
   */
  groupable?: boolean;
  /**
   * A multi-valued groupable field's order of a row INSIDE one of its groups:
   * `value` is the value that placed the row in that section, so a row in two
   * sections can stand at a different place in each (a card's position in
   * each of its decks); a grouping that buckets several of a row's values
   * together passes the first. Read only while the rows have no order of
   * their own (no sort, manual rank or server read order, every row loaded);
   * ascending, numbers by value and strings by code
   * unit (a `Rank` compares that way). Absent: a section keeps the rows'
   * incoming order — one order for the row across all its sections.
   *
   * Only on a field that groups multi-valued (`values`, no `value`,
   * `groupable: true`); anywhere else it throws when the field is grouped by.
   */
  groupRank?: (row: TRow, value: string) => number | string;
  /** Include in default search accessor; default true for text/enum. */
  filterable?: boolean;
  /**
   * The filter-language ops this field's rules may lower to, when fewer than
   * its domain's: the Filter offers only the operators whose `ops` are all
   * among them (a saved rule on another operator is an unavailable rule, with
   * Remove). Stamped by a live `source` from its collection's per-column
   * declaration (`liveCollection({ filterOps })` → `FilterColumn.ops`);
   * absent: every operator of the field's type.
   */
  filterOps?: readonly FilterOpId[];
  /**
   * Under a live `source`: the collection column this field sorts and filters
   * by, when its id is not that column's name (`labels` → `labelIds`) — minted
   * by `collection.column(name)` (or a contributed-column handle), never
   * written. Field ids stay the persisted vocabulary (saved views, presets),
   * so nothing in config moves. A field without one lowers under its own id.
   * On an in-memory DataView it would mean nothing, so it throws
   * at mount.
   *
   * Either way the field's `value` must BE that column's value: the server
   * filters, sorts and — for a one-bucket-per-value grouping — orders and
   * counts sections by the column, so a field showing a derived value (a
   * sender's name over an email column) would be filtered, sorted and grouped
   * by something other than what it shows. A derived field declares none of
   * `sortable` / `filterable` / `groupable` under a live source.
   */
  column?: LiveColumnRef;
  /**
   * CSS grid track size for the table column. Default `"auto"` (content-sized).
   * e.g. `"12rem"` (fixed), `"minmax(0,1fr)"` (absorbs leftover space + truncates).
   */
  width?: string;
  /**
   * Text alignment within the table column (header + cells). Default: `"end"`
   * for a field whose kind reads as a number (quantity, duration, ordinal,
   * instant), `"start"` otherwise. Alignment only — where the field is drawn
   * is its placement (`PlacementSpec`), never this.
   */
  align?: "start" | "end" | "center";
  /** Opaque per-type config for custom columns; understood only by the field
   *  type's own code (e.g. enum options). Passed through untouched by the host. */
  config?: unknown;
  /** type:"media" — the surface's cover source (see `resolveCover`: below a
   *  `DataViewProps.cover` accessor, above the first `media` field). */
  cover?: boolean;
  /**
   * The icon a card's token line draws before this field's value. Default: the
   * field type's identity icon (`fields.identity`). Read by card / list meta.
   */
  icon?: IconRef;
  /**
   * The row's identity: the field that names it — every view's title. Without
   * one, the placement promotes the first label / prose / identifier field.
   */
  primary?: boolean;
  /**
   * Which titled section of the schema this field belongs to — the heading it
   * is listed under in every "choose a field" surface (filter, sort, group-by,
   * Properties). Absent = the host's own fields, listed first under
   * `SHARED_FIELD_SECTION` ("Common") once anything else IS sectioned.
   *
   * Nothing to do with `groupable`, which is about partitioning ROWS.
   *
   * A field contributed through a field extension never authors this: the host's
   * fold stamps the contribution's own `section` over whatever it returned, so
   * a contributor cannot file its columns under someone else's name. Author it
   * only on a host's base schema, to split a long one into bands of its own.
   */
  section?: string;
  /**
   * Whether the field is in the DEFAULT body set (list subtitle, table column,
   * gallery property row, tree secondary chip). Default `true`. `false` = the
   * field feeds sort / filter / group-by / search only, and the user can still
   * switch it on from the view settings' Properties list.
   *
   * It is a DEFAULT, not an enforcement: a view instance whose config already
   * holds an explicit `properties` array either lists it hidden or does not
   * list it (which reads as hidden) — indistinguishable from "the user never
   * switched it on". See the plugin CLAUDE.md ("Per-view visible fields").
   */
  visible?: boolean;
}

/**
 * One level of an ordered, multi-level sort. Priority = position in `SortRule[]`.
 * Keyed by `fieldId` (a field is sortable at most once), so no separate uid is
 * needed — `fieldId` is the React key AND the sortable-list drag id.
 */
export interface SortRule {
  fieldId: string;
  direction: "asc" | "desc";
  /** Sorts before every unpinned rule; header cycling, preset apply and
   *  "Clear sort" leave it in place. Pinned rules form a prefix of the list
   *  (`normalizeSortRules` enforces it at the config read/write boundary). */
  pinned?: true;
}

/** A named, reusable multi-level sort. `rules` priority = list order. */
export interface SortPreset {
  /** Stable id (React key + delete/rename target; persisted in the config row). */
  id: string;
  label: string;
  rules: SortRule[];
}

/** A named, reusable filter — the twin of `SortPreset`. `group` is a full
 *  `FilterGroup` tree applied verbatim into the live filter on click. */
export interface FilterPreset {
  /** Stable id (React key + delete/rename target; persisted in the config row). */
  id: string;
  label: string;
  group: FilterGroup;
}

/**
 * One field of a view's Properties list ({@link ViewState.properties}): its id,
 * and `hidden: true` when it is listed (keeping its place) but not rendered.
 */
export interface PropertyEntry {
  id: string;
  hidden?: true;
  /** Left out of the rows while a group heading already names the field's
   *  value: the view is grouped by this field, one section per value. Under
   *  any other grouping, or none, the field is drawn. */
  hideWhenGrouped?: true;
  /** The slot the user moved the field to (View settings → Properties), over
   *  the surface's placement. Absent = where the surface puts it. */
  slot?: Slot;
}

/**
 * A {@link PropertyEntry} settled for the grouping in effect
 * (`settleProperties`): `hideWhenGrouped` is answered, so `hidden` alone says
 * whether the field is drawn. What the placement and every view take — a
 * stored entry, whose condition is still open, is a type error there.
 */
export interface SettledPropertyEntry extends PropertyEntry {
  hideWhenGrouped?: undefined;
}

export interface ViewState {
  /** Ordered sort rules (priority = list order). `[]` = unsorted (source order). */
  sort: SortRule[];
  /** Per-view quick search. */
  query: string;
  /** The view's filter tree (root is always a group when present), or null. */
  filter: FilterGroup | null;
  /**
   * Per-view-instance Properties list for BODY rendering (Notion "Properties"):
   * which fields render, and in what order. `null`/`undefined` = unconfigured →
   * the schema's default body set in schema order (every field except
   * `FieldDef.visible: false`, so later-added fields auto-appear). An explicit
   * array = the field order, each entry shown unless `hidden: true`; a schema
   * field the array does not list is HIDDEN, drawn at the end of its band (a
   * field added after the view was customized arrives hidden, as in Notion).
   * Hidden entries keep their place, so hiding then showing a field returns it
   * where it was. Display-only — it never touches sort/filter/search, which
   * always operate on the full field schema.
   */
  properties?: PropertyEntry[] | null;
  /**
   * Which field rows are partitioned by (Notion's "Group by") AND how that
   * field buckets, or absent = ungrouped. Persisted in the per-instance config
   * row exactly like `sort`/`filter` (host-injected, merge-written). Legacy rows
   * without the key are ungrouped; a legacy bare `groupBy: "<fieldId>"` string
   * migrates on read to `{ fieldId, groupingId: "value" }` (see `readGroupBy`).
   */
  groupBy?: GroupByRule;
  /**
   * The view's fold rule, or absent = nothing folds. Persisted in the
   * per-instance config row exactly like `filter`/`groupBy` (host-injected,
   * merge-written). A *softer filter*: rows failing `fold.keep`, or past each
   * section's first `fold.limit`, stay counted and one click away behind a
   * "… N more" fold line at the end of their section.
   * The host suspends it while a search query is typed.
   */
  fold?: FoldRule;
  /**
   * What the filter is evaluated on in a hierarchical view — matching rows plus
   * their ancestors (`rows`, the default) or roots, each keeping its whole
   * subtree (`roots`). See {@link FilterScope}. Persisted in the per-instance
   * config row beside `filter` (host-injected, read-only here — authored, never
   * written by a control). Flat views ignore it.
   */
  filterScope?: FilterScope;
  /**
   * How a view that can nest draws a hierarchical source — the tree, every row
   * flat, or only the roots flat. See {@link Nesting}. Persisted in the
   * per-instance config row beside `filterScope` (host-injected); absent =
   * `nested`. Written by the view settings' Sub-items control.
   */
  nesting?: Nesting;
  /** Local expand state for hierarchical views lacking server-persisted expansion. */
  expanded?: Record<string, boolean>;
}

/** A {@link ViewState} as a view draws it: its Properties list settled for the
 *  grouping in effect ({@link SettledPropertyEntry}). */
export interface DrawnViewState extends ViewState {
  properties?: SettledPropertyEntry[] | null;
}

/**
 * A view's fold rule. Rows the rule does not keep fold behind a "… N more" fold
 * line at the end of their section — a softer filter: a filter removes rows, a
 * fold keeps them counted (`DataViewSection.count` stays the total) and one click
 * away. Per section, a row is kept when it matches `keep` (absent: every row
 * does) AND it is among the first `limit` such rows in the order the section is
 * drawn (absent: no limit). The selected row is always kept.
 *
 * `keep` is the ordinary `FilterGroup` language, so every field type's
 * operators, the filter editor, the summary text and the persistence format are
 * shared with `ViewState.filter`. A union so a rule folding nothing — neither a
 * `keep` nor a `limit` — has no spelling.
 */
export type FoldRule =
  | { keep: FilterGroup; limit?: FoldLimit; by?: undefined; head?: undefined }
  | { keep?: undefined; limit: FoldLimit; by?: undefined; head?: undefined }
  | FoldByRule;

/**
 * A fold BY A FIELD: the rows `keep` does not keep (absent: none is kept) that
 * hold a value of field `by` fold into ONE fold row per value — placed at the
 * value's first loaded row in the view's order (window-wide: later members,
 * whatever their section, join it), opening in place onto its members. A row
 * holding no value stays a row of its own, so nothing goes behind a "… N more"
 * line and there is no `limit`. Drawn by a view type declaring `foldsBy` (the
 * list); elsewhere the rule does not apply.
 */
export type FoldByRule =
  | { by: string; keep?: FilterGroup; head?: undefined; limit?: undefined }
  | FoldByHeadRule;

/**
 * A fold by a field whose SOURCE folds (a live source only): the read answers
 * the rows holding no value of `by` plus ONE row per value — the one whose
 * boolean field `head` is true — and that row stands for the whole value,
 * however much of it is loaded: its count and `more` come from the row
 * (`DataViewFoldByConfig.headSummary`), and opened, the value's rows are read
 * on their own (`where ∧ by = value`, newest first, paged in the open
 * group). So a fold row never depends on how far the list has paged — no
 * "+", no rows trickling into it as later pages load. Which rows keep a row
 * of their own is the source's to decide (it answers `by` null for them),
 * so there is no `keep`.
 */
export interface FoldByHeadRule {
  by: string;
  head: string;
  keep?: undefined;
  limit?: undefined;
}

/**
 * How many rows a fold keeps per section (`FoldRule.limit`): a positive whole
 * number. Validated where a rule is read (`readFold`) and written (the Fold rows
 * setting), so a `0` or a fraction never reaches the fold step.
 */
export type FoldLimit = number;

/** Whether a value can be a {@link FoldLimit}: a positive whole number. */
export function isFoldLimit(value: unknown): value is FoldLimit {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/**
 * The fold-line key of the implicit ungrouped section (`key === null`) — the key
 * `DataViewFoldLines.open` / `setOpen` use for it. Holds a control char so it can
 * never collide with a real group key.
 */
export const UNGROUPED_FOLD_KEY = "\u0000__dataview_ungrouped__";

/**
 * The fold-line controls the host hands every flat view
 * (`DataViewRenderProps.foldLines`). Present exactly when the view's fold is in
 * effect (a fold rule is set and no search is typed).
 */
export interface DataViewFoldLines {
  /** Section keys whose fold line is open (`UNGROUPED_FOLD_KEY` for the
   *  implicit section). Ephemeral: in-memory, reset on view switch / reload. */
  open: ReadonlySet<string>;
  /** Open or close one section's fold line. */
  setOpen: (sectionKey: string, open: boolean) => void;
  /** The fold rule in words — the fold line's tooltip. */
  summary?: string;
}

/**
 * One partitioned section of a flat view's rows. The unifying envelope every
 * flat view renders against (`useDataViewSections`): when `state.groupBy` is
 * unset the pipeline returns exactly ONE section `{ key: null, … }` mapping rows
 * 1:1, so the un-grouped render is byte-for-byte identical to the old
 * `useFlatRows`-and-map. When grouped, one section per group key in display
 * order, each collapsible with a header label + member count.
 */
export interface DataViewSection<TRow> {
  /** Group key — the `GroupBucket.key` the field type's grouping minted for the
   *  row's value; `null` = the implicit single section rendered headerless when
   *  no group-by is active. */
  key: string | null;
  /** Header label; absent for the implicit (`key === null`) section. */
  label?: string;
  /** Entry count (post-aggregation, pre-fold) — one per row the user sees, so an
   *  aggregate counts once whatever its `aggregateCount`. The header's number stays
   *  the section's TOTAL while some of its rows are folded. A lower bound when
   *  more rows may still load into the section (see {@link SectionCount}). */
  count: SectionCount;
  entries: DataViewRowEntry<TRow>[];
  /**
   * Present only when the view's fold is in effect AND it folds ≥1 entry of
   * this section (one failing `FoldRule.keep`, or past its `limit`). `hidden` counts those entries; `open` says whether the
   * section's fold line is open. While closed, `entries` holds only the kept
   * entries; while open, every entry in sorted order. A renderer draws the
   * section's entries inside a `SectionBody` (web), which ends in the fold line —
   * otherwise its folded rows would vanish.
   */
  fold?: { hidden: number; open: boolean };
  /**
   * Present only on a DECLARED section ({@link DataViewSectioning}): the section
   * pages its own read. A view draws it as the section's footer — `SectionBody`
   * (web) ends in it, so rendering a section body IS rendering its footer. Its
   * first `loadMore()` starts the read: a section reads nothing until it is
   * expanded and its footer has come into view.
   */
  paging?: DataViewSectionPaging;
  /**
   * Present only on a NESTED section — one partitioned from buckets carrying
   * `GroupBucket.ancestors`: its depth (roots 0) and its parent section's key.
   * Nested sections come in tree order (pre-order: a section, its own rows,
   * then its child sections), and a nested section's `count` covers its whole
   * subtree (its own rows plus every descendant's). The "None" section is never
   * nested. A renderer hides a collapsed section's descendants with
   * `visibleSections`.
   */
  nesting?: { depth: number; parentKey: string | null };
  /**
   * What the section's VALUE looks like — its bucket's `icon` / `tint` /
   * `swatch` (an enum option's, a tag's colour). A group header draws the
   * identity chip before its label when `icon` is present (inked by the
   * colour), else a colour dot when it has only a colour. Absent for a value
   * with no identity, the "None" section and the implicit section.
   */
  identity?: DataViewSectionIdentity;
}

/**
 * A section's identity: its value's glyph and colour (see
 * {@link DataViewSection.identity}). The colour is ONE concept with two
 * spellings — `tint`, a declared colour token (design data: an option a
 * plugin declares), or `swatch`, a `#rrggbb` (user data: a tag's colour).
 * `tint` wins when both are present.
 */
export interface DataViewSectionIdentity {
  icon?: IconRef;
  tint?: ColorTokenRef;
  swatch?: string;
  /** The value's picture (an image URL): the header draws it as a round
   *  avatar, which wins over the glyph and the colour. */
  image?: string;
}

/**
 * How one section pages its own read: a {@link DataViewPaging} with no
 * `isPaged` — every row of the section came from its read.
 */
export type DataViewSectionPaging = Omit<DataViewPaging<unknown>, "isPaged">;

/**
 * A section whose existence and count the SERVER declared (a live source
 * grouped by a groupable column — one `GROUP BY` read), with the rows of its
 * own read. It is listed whether or not any of its rows are loaded: the header
 * and its exact count come from the declaration, the rows from `rows`, the
 * next page from `paging`.
 */
export interface DataViewDeclaredSection<TRow> {
  /** The bucket key (`GroupBucket.key`), or the partition's one "None" key. */
  key: string;
  label: string;
  /** The value's glyph and colour — becomes `DataViewSection.identity`. */
  identity?: DataViewSectionIdentity;
  /** Exact: the server counted it. */
  count: number;
  /** The rows of this section's own read loaded so far, in its order. */
  rows: readonly TRow[];
  paging: DataViewSectionPaging;
}

/**
 * Where a grouped view's sections come from (`DataViewRenderProps.sectioning`):
 *
 * - `bucket` — partitioned from the rows, ordered by each bucket's ordinal (in
 *   memory, and a live grouping the server neither declares nor orders by);
 * - `appearance` — partitioned from the rows, ordered by first appearance,
 *   because the server sorts by the grouped column first (a one-bucket-per-value
 *   grouping over a sortable, non-groupable live column) — which also makes
 *   every section but the last complete;
 * - `declared` — the server listed the sections, each with its exact count, and
 *   each section's rows come from its own read ({@link DataViewDeclaredSection}).
 *   `complete`: no section is left to list (more are loaded as the list is
 *   scrolled); while some are, `rowsTotal` is how many rows all of them hold
 *   together, the unlisted ones included, when known.
 */
export type DataViewSectioning<TRow> =
  | { kind: "bucket" }
  | { kind: "appearance" }
  | {
      kind: "declared";
      sections: readonly DataViewDeclaredSection<TRow>[];
      complete: boolean;
      rowsTotal: number | null;
    };

/**
 * How many rows a section holds, as far as the loaded rows can say: `exact`
 * when nothing more can arrive in it (every row is loaded, or — sections in
 * row order — a later section has started, or — a paged read ordered by the
 * grouped column under a `monotone` grouping — the section's bucket is before
 * the read tail's), else `atLeast` the rows loaded so far. Printed by one formatter (`formatSectionCount`: `n` / `n+`), so a view
 * cannot print a lower bound as a total.
 */
export type SectionCount =
  { kind: "exact"; n: number } | { kind: "atLeast"; n: number };

/**
 * What the active view draws, counted: the rows its sections hold and — while
 * grouped — how many groups (`null` ungrouped). Each a lower bound while rows
 * remain unread. Reported by the view's section pipeline; drawn by the
 * toolbar as {@link DataViewBaseProps.tally} asks.
 */
export interface DataViewTally {
  rows: SectionCount;
  groups: SectionCount | null;
}

/** What one row is called, singular and plural ("song" / "songs"). */
export interface DataViewTallyNoun {
  one: string;
  other: string;
}

/**
 * One row entry within a `DataViewSection`: a 1:1 wrapper around a row, or —
 * aggregating (`aggregate`) — one entry standing for a collapsed group of rows
 * sharing a key (`aggregateCount` / `members`). Attaching (`attach`), it also
 * carries the entries drawn beneath it (`children`).
 */
export interface DataViewRowEntry<TRow> {
  /** Representative row (== the row when not aggregated). */
  row: TRow;
  /**
   * The entry's identity in the drawing — React key, focus stop, window item.
   * `rowKey(row)` (also the record's identity: selection, `hasChildren`) —
   * except on an entry with a {@link placement}, whose row may sit in several
   * sections: there it is the placement's own key, and the record's is
   * `placement.rowKey`. Read a row's identity with `entryRowKey(entry)`.
   */
  key: string;
  /**
   * Present on every entry of a MULTI-VALUED group-by (a `values` field
   * grouped — `FieldDef.groupable`): the row sits in one section per value it
   * holds, each placement its own entry, keyed by `placementKey(rowKey,
   * sectionKey)`. One record, several entries: selection, `hasChildren` and
   * every action name `placement.rowKey` (`entryRowKey`), and the toolbar's
   * tally counts the row once.
   */
  placement?: DataViewEntryPlacement;
  /** >1 when this entry stands for a collapsed group (aggregating only). */
  aggregateCount?: number;
  /** Collapsed members (aggregating only). */
  members?: readonly TRow[];
  /** The members' keys, in `members` order (aggregating only): what the
   *  entry stands for besides its own key (`listedEntries`). */
  memberKeys?: readonly string[];
  /**
   * The entries attached beneath this one (`attach`), in order — each itself
   * possibly aggregated and carrying children of its own. Absent when none
   * attach. They take no section slot: the section counts this entry once.
   */
  children?: readonly DataViewRowEntry<TRow>[];
  /**
   * Present on a FOLD ROW (`ViewState.fold.by`): this entry stands for every
   * loaded row holding one value of the fold's field, and `children` are those
   * rows' entries, in the view's order. `row` is the first of them (the
   * newest under a date-desc read) and `key` is `foldGroupKey(fieldId,
   * valueKey)` — never a row's key. A view drawing fold rows draws the value
   * (its identity, label and count) in the entry's place, and its children
   * beneath it while open (the list's one open fold row, by `foldGroupExpandKey`).
   */
  foldGroup?: DataViewFoldGroup<TRow>;
}

/**
 * What a fold row stands for: one value of the fold's field and its loaded
 * rows (see {@link DataViewRowEntry.foldGroup}).
 */
export interface DataViewFoldGroup<TRow = unknown> {
  /** The fold's field (`FoldByRule.by`). */
  fieldId: string;
  /** The value's bucket key — what its grouping keys it by. */
  valueKey: string;
  /** The value in words (an option's label, a tag's name). */
  label: string;
  /** The value's glyph and colour, when it declares any. */
  identity?: DataViewSectionIdentity;
  /** How many rows it holds — exactly what opening it shows (aggregate
   *  members and attached rows counted), never a bound on the value's rows
   *  beyond the read. */
  count: number;
  /** The read can still load more rows, so the value may have rows not
   *  loaded yet (what `openAsView` is offered for). */
  more: boolean;
  /** Every loaded row of the value, in the view's order (aggregates and
   *  attached rows included). */
  rows: readonly TRow[];
  /**
   * The row the fold row stands on: its first loaded row (a headed fold's
   * head) — or, an open fold row whose value has no loaded row for a moment
   * (its head marked done, the next one on its way), the copy of the row it
   * opened on (its anchor). What a surface reads the value's summary from.
   */
  head: TRow;
}

/**
 * How an open headed fold row (`FoldByHeadRule`) reads its value's rows: the
 * view's live collection and its window query for one value (the view's
 * where ∧ `by = value`, its order) — the members read
 * (`DataViewMembersRead`) the list reads with `useMembersRead`. Set by a
 * live source while a headed fold is in effect, null otherwise.
 */
export interface DataViewFoldMembersSource {
  collection: LiveDataSource<unknown>["collection"];
  query: (value: string) => {
    where: Filter;
    orderBy?: LiveOrderBy<string>;
    columns?: readonly LiveColumnsDeclaration[];
  };
}

/** The entry key of a fold row: prefixed with a control char, so it never
 *  collides with a row's key. */
export function foldGroupKey(fieldId: string, valueKey: string): string {
  return `\u0000fold:${fieldId}:${valueKey}`;
}

/**
 * The attribute a drawn element carries for rows it stands for beside its
 * own `data-row-key`: a JSON array of row keys. While the element is on
 * screen, those rows count as on screen too (the viewport measurement,
 * `useVisibleRowKeys`), so their pages stay held. A closed fold row stands
 * for every member it counts: without it, an older member's page was
 * released once that page scrolled away, and the member left the fold row
 * (its count dropping under the user's eyes).
 */
export const HELD_ROW_KEYS_ATTR = "data-held-row-keys";

/** The {@link HELD_ROW_KEYS_ATTR} props for `keys` (none when empty). */
export function heldRowKeysProps(
  keys: readonly string[],
): Record<string, string> {
  return keys.length === 0
    ? {}
    : { [HELD_ROW_KEYS_ATTR]: JSON.stringify(keys) };
}

/** A fold row's open-state key: the list's one open fold row, the selection's
 *  reveal and the fold group's box (`data-fold-group`) name it by this. Never
 *  an entry of the view's saved expand map — an open fold row lasts the
 *  list's life only. */
export function foldGroupExpandKey(fieldId: string, valueKey: string): string {
  return `fold:${fieldId}:${valueKey}`;
}

/**
 * A surface's say about its fold rows (`DataViewProps.foldBy`): what more a
 * fold row draws, and where "Open as a view" goes. Both optional — a fold row
 * draws its value and count without either.
 */
export interface DataViewFoldByConfig<TRow> {
  /** More for the fold row, after its label and count (Mail's peek and
   *  senders): drawn as the row's muted subtitle run. */
  renderSummary?: (group: DataViewFoldGroup<TRow>) => ReactNode;
  /**
   * Open the value as a view of its own (`where ∧ by = value`, paging its own
   * members). Offered at the end of an open fold row while the read can still
   * grow (its loaded members are then a lower bound). Absent: not offered.
   */
  openAsView?: (group: DataViewFoldGroup<TRow>) => void;
  /**
   * The fold row's own actions (Mail's bundle: Done all over its members,
   * its ⋯ menu), drawn in the row's hover cluster like a row's item actions;
   * `null` for a group with nothing to offer. `drawn` are the members the
   * open row draws under it ({@link DrawnRows}): none while it is closed,
   * more as "Show more" grows them. An action on the value's rows acts on
   * `drawn` — never on `group.rows`, the rows the VIEW's read holds (under a
   * headed fold its head alone), nor on the value by name, whose rows the
   * user was not all shown.
   */
  renderActions?: (
    group: DataViewFoldGroup<TRow>,
    drawn: DrawnRows<TRow>,
  ) => ReactNode;
  /**
   * The fold row's body in the surface's own row layout — for a surface whose
   * rows draw themselves (`viewOptions.list.renderRow`), so the fold row
   * lines up with them: the same columns, one line, its time where theirs
   * is (Mail's bundle row). Drawn in place of the label, count, summary,
   * trailing fields and chevron; `open` says whether the row is open.
   * Beside `renderSummary` it throws (the summary would never be drawn).
   */
  renderRow?: (
    group: DataViewFoldGroup<TRow>,
    state: { open: boolean },
  ) => ReactNode;
  /**
   * What a headed fold row (`FoldByRule.head`) stands for, read off its head
   * row: how many rows the value holds, and whether the source may still
   * have more of them it has not reached. Required under a headed rule (a
   * headed fold row without it throws): the loaded rows say nothing about
   * the value.
   */
  headSummary?: (row: TRow) => { count: number; more: boolean };
  /**
   * The fold row's glyph in the rows' leading form (the list's
   * `renderLeading`: Mail's bundle icon in the avatar's box), drawn where a
   * row's leading glyph is. Absent: the value's identity glyph.
   */
  renderLeading?: (group: DataViewFoldGroup<TRow>) => ReactNode;
  /**
   * What an OPEN fold row opens onto, when the value is more than its rows
   * (Mail's trip: its itinerary above its mail). `body` is drawn under the
   * fold row, ABOVE its members; `members: false` leaves the members (and
   * their Show more / Open as a view) out — the body is all it opens onto.
   * `undefined`: the members alone, as without it. Asked of every fold row
   * (cheap: an element, not mounted); drawn only while open and while it
   * folds away.
   */
  renderOpen?: (group: DataViewFoldGroup<TRow>) => DataViewFoldOpen | undefined;
}

/** What an open fold row opens onto (`DataViewFoldByConfig.renderOpen`). */
export interface DataViewFoldOpen {
  /** Drawn under the fold row, above its members. */
  body?: ReactNode;
  /** Whether its members are drawn under the body. */
  members: boolean;
}

/**
 * Aggregating-sections config: collapse the rows of a section sharing a key
 * into one representative entry + count badge (`aggregateSections`).
 */
export interface DataViewAggregateConfig<TRow> {
  /** Group rows sharing a non-null key into one representative; `null` =
   *  standalone (never collapsed). */
  getKey: (row: TRow) => string | null;
  /** Pick the representative row for a collapsed group (default: first in
   *  current order). */
  pickRepresentative?: (members: readonly TRow[]) => TRow;
}

/**
 * Attach config: a row is drawn BENEATH another row of the same view while
 * that row is loaded, and where it is not, stays a row of its own. A relation
 * between loaded rows, never the source's structure (that is `hierarchy`, with
 * its ranks and moves): so it composes with `paging`, `manualOrder`, group-by,
 * fold and `aggregate`.
 *
 * - An attached row rides with its parent: it lands in the parent's section
 *   whatever its own group-by value, takes no section slot, and is never a
 *   manual-order drop target or drag source.
 * - The parent is the first top-level entry (section order, then entry order)
 *   holding a row whose `getKey` is the child's `getParentKey` — several rows
 *   may share a key (an aggregate's members).
 * - A parent key no loaded row holds, one naming the row itself, or a cycle ⇒
 *   the row stays top-level. A row the read pages (`DataViewPaging.isPaged`)
 *   never attaches: hung far from its page, it would hold every page between
 *   live.
 *
 * Drawn by a view type declaring `nestsAttach` (the list) while the view's
 * Sub-items setting (`ViewState.nesting`) is `nested`; `flat` draws every row
 * on its own, `roots` hides the rows that would attach.
 */
export interface DataViewAttachConfig<TRow> {
  /** The row's identity in the relation (`null` ⇒ nothing attaches to it). */
  getKey: (row: TRow) => string | null;
  /** The key of the row it is drawn beneath; `null` ⇒ top-level. */
  getParentKey: (row: TRow) => string | null;
  /** A parent's children start open (the view's expand map overrides it per
   *  row). Default false. */
  defaultExpanded?: boolean;
}

/**
 * Flat manual-order config — the flat twin of `HierarchyConfig`. Supplied on
 * `DataViewProps` (not the per-view `options` channel) because it carries write
 * capability and gates the manual-order mode. Present AND the active view opts in
 * (`supportsManualOrder`) → that view orders rows by `getRank` (skipping the
 * field sort, like the tree ignores sort), shows drag affordances, and the host
 * hides the Sort control. Ungrouped → the single implicit `null` section.
 *
 * `onMove` is the **within-a-section** reorder; `onReseat` is the separate,
 * optional cross-section capability. Which drops a view accepts follows from
 * **handler presence** — the same convention `HierarchyConfig` uses for a
 * read-only tree — not from a flag.
 */
/**
 * A row moved into another section, as the view lays it out: `id` (the row's
 * key) drawn in `groupKey`'s section, `zone` of `targetId` — or, with no
 * anchor, at the section's head. Both the live drag preview and a held
 * cross-section drop whose write is in flight (`DataViewRenderProps.heldReseats`)
 * are one of these, applied by `applySectionMove`.
 */
export interface SectionMove {
  id: string;
  dest: {
    groupKey: string | null;
    targetId?: string;
    zone?: "before" | "after";
  };
}

/**
 * Editable section headers (`DataViewProps.groupEdit`): which sections the
 * user may rename and reorder, and how each edit is written. Data-view names
 * no field: the consumer knows which sections are its own (a user-made
 * section) and how to persist them.
 */
export interface GroupEditConfig {
  /** Whether this section's header renames and drags. Non-editable sections
   *  stay where they are, and moving sections reorder only among the
   *  editable ones. */
  editable: (key: string) => boolean;
  /** Persist a rename — `name` trimmed and non-empty. */
  onRename: (key: string, name: string) => void | Promise<void>;
  /** Persist a section move: `key` lands `zone` of `targetKey`. */
  onMove: (
    key: string,
    dest: { targetKey: string; zone: "before" | "after" },
  ) => void | Promise<void>;
  /** The section whose name field is open (controlled, so a consumer can
   *  open it right after creating a section). A double-click on an editable
   *  header's label opens it too. */
  renaming: string | null;
  setRenaming: (key: string | null) => void;
}

export interface ManualOrderConfig<TRow> {
  /**
   * The sort `Rank` of a row — rows render in this order in manual mode.
   * Returning **`null`** marks the row as NOT orderable: it is neither a drag
   * source nor a drop target, and keeps its incoming (source/section) order.
   * A section is homogeneous — either all-ranked or all-null (the consumer
   * guarantees it) — so a null-ranked section simply keeps incoming order.
   */
  getRank: (row: TRow) => Rank | null;
  /**
   * Persist a reorder **within one section**. `id` is `rowKey(row)`;
   * `dest.rank` is the new rank; `dest.targetId` / `dest.zone` are the drop
   * neighbor's row id + side (`"before"`/`"after"`): rank-based consumers ignore
   * them and persist `dest.rank`; endpoint-based (neighbor-based) consumers use
   * them and ignore `dest.rank`.
   *
   * There is deliberately **no destination group**: the drop neighbour is always
   * in the dragged row's own section, so the group is unchanged by construction.
   * A drop into another section goes to `onReseat` instead.
   *
   * Return a promise when the write is in flight and this config's `getRank`
   * only moves once it lands: the host then holds the row at `dest.rank` until
   * `getRank` for it changes (or the promise rejects), so it never snaps back.
   * Return nothing when the new order is already applied (optimistically) or
   * the drop was a no-op.
   */
  onMove: (
    id: string,
    dest: {
      rank: Rank;
      targetId?: string;
      zone?: "before" | "after";
    },
  ) => void | Promise<void>;
  /**
   * Persist a **cross-section** move: a write of the group-by field (moving the
   * row into `dest.groupKey`'s group) **plus** a reorder next to
   * `dest.targetId`/`dest.zone`. Only the consumer can do that — the primitive
   * knows the section key, not which field produced it nor how to write it.
   *
   * Anchor-only on purpose (no `rank`): the destination section's rank space is
   * the consumer's to mint over the complete membership, exactly as
   * `HierarchyConfig.onMove` documents.
   *
   * **Absent ⇒ the view refuses cross-section drops**, and does so *visibly*:
   * while a drag is in flight every row outside the dragged row's section
   * disables its drop zones, so no indicator paints there and the drop cannot be
   * made. (It is not a drop-time no-op — the user sees the refusal mid-gesture.)
   * `groupKey` is `null` for the implicit ungrouped section, which is why the
   * ungrouped surface never reaches this handler.
   *
   * **No anchor** (`targetId` / `zone` absent) means the row was dropped on the
   * section itself — its header, or the band an empty section draws: move it
   * into the section and keep its rank. That is the only way into an empty or
   * collapsed section.
   *
   * While the drag is over another section the list lays the row out there,
   * so that section's rows slide around it. Return a promise when the write
   * is in flight: the row is held in the destination section until its
   * group-by value changes (or the promise rejects) — no snap-back.
   */
  onReseat?: (id: string, dest: SectionMove["dest"]) => void | Promise<void>;
  /**
   * Which sections take a row from another one (default: every section). A
   * section it refuses — a read-time partition nothing can be moved into —
   * is no target for a row from elsewhere: its header, empty band and rows
   * are left out of the drag, so the row is never previewed there. Read only
   * with `onReseat`.
   */
  reseatInto?: (groupKey: string) => boolean;
  /**
   * A drop into a section that does not exist yet. While a row drag is in
   * flight the list floats a "+ `label`" target over the bottom of its
   * scroller (taking no layout space); a drop there calls `onDrop(id)` — the
   * consumer creates the section and files the row into it. Absent ⇒ no
   * target.
   */
  onReseatNew?: {
    label: string;
    onDrop: (id: string) => void | Promise<void>;
  };
  /**
   * Place `keys` as one contiguous run, in the given order, immediately
   * `dest.zone` of `dest.targetId` — rows already present, or keys of rows that
   * do not exist yet (they render there once the consumer writes them). What a
   * `rowDrop` under `placement: "between"` reaches through
   * `RowDropContext.order`. Absent ⇒ such drops get no `order`.
   */
  onInsert?: (
    keys: readonly string[],
    dest: { targetId: string; zone: "before" | "after" },
  ) => Promise<void>;
}

/**
 * The rows a view's fold rows stand for ({@link
 * DataViewRenderProps.reportFoldedRows}), as data — the measurement of the
 * rows on screen cannot know them: a member is drawn in its group, or not at
 * all, and a closed fold row scrolled out of the window is not drawn either.
 */
export interface DataViewFoldedRows {
  /**
   * The members of every OPEN fold row: their pages stay live wherever the
   * view is scrolled. An open fold row draws rows of many pages at ONE place
   * (its newest member's), so a released page of it would move it or shrink
   * it — room no placeholder at a page's read position can stand for. Held
   * for paging only, never "on screen" for a row read.
   */
  held: readonly string[];
  /**
   * Every member not drawn at its own place in the read: a closed fold
   * row's all but the first (whose key the fold row wears), an open one's
   * all (drawn in the group). At that place they take no room: their
   * advance is 0, so a released page's placeholder is sized without them.
   */
  away: readonly string[];
}

/**
 * A view's whole-view expand-all, as it reports it ({@link
 * DataViewRenderProps.reportExpandAll}): whether every expandable row it draws
 * is open, and the batch that sets them all to `next` (only the rows that
 * change). Present only while there IS an expandable row — no capability is
 * `null`, never an inert value.
 */
export interface ViewExpandAll {
  allExpanded: boolean;
  changes(next: boolean): ExpandChange[];
}

/**
 * How much room the hosting surface gives the view. `"comfortable"` (the
 * default) is the full inline toolbar and the roomier row rhythm; `"compact"`
 * folds every toolbar control behind the one options trigger regardless of
 * measured width, and tightens the rows.
 *
 * It is a per-surface declaration, not a measurement: a narrow surface already
 * folds on its own (the toolbar measures itself), so density only removes the
 * *need for room* — it never claims the surface has any. That is why the two
 * combine with `||` rather than replacing one another: a compact surface that
 * also happens to be narrow is still compact, and a comfortable surface that is
 * genuinely too narrow still folds.
 */
export type DataViewDensity = "comfortable" | "compact";

export interface DataViewRenderProps<TRow> {
  /** RAW rows. Each view applies the processing matching its own semantics
   * (gallery/table call `useFlatRows`; the tree feeds them straight to `TreeList`). */
  rows: readonly TRow[];
  fields: FieldDef<TRow>[];
  rowKey: (row: TRow, index: number) => string;
  /** This view's own state, its Properties list settled for the grouping in
   *  effect. */
  state: DrawnViewState;
  /**
   * null→asc→desc→null cycle; writes THIS view's sort only. Throws for a field
   * outside `sortHeader.sortable` — a rule this list cannot sort by would
   * replace a live list with its error, persisted in the view's config.
   */
  setSort: (fieldId: string) => void;
  /**
   * Makes `fieldId` THIS view's primary sort, in `direction` (a column menu's
   * Sort ascending / Sort descending): secondary rules kept, pinned rules in
   * front (`setPrimarySort`). Throws for a field outside `sortHeader.sortable`,
   * as `setSort` does.
   */
  setSortDirection: (fieldId: string, direction: "asc" | "desc") => void;
  /**
   * Merges `patch` into THIS view's stored options (its config row's view
   * value — the keys the view reads back from `options`), e.g. the table's
   * `columnWidths` / `frozenUpTo`. A key set to `undefined` is dropped.
   * Bound to the view it was handed to: called after the surface switched
   * views (a debounced save, an unmount), it still writes this view's row.
   */
  updateViewOptions: (patch: Readonly<Record<string, unknown>>) => void;
  /**
   * Hides `fieldId` in THIS view's Properties list — the same write a
   * Properties toggle makes (the whole list, the field `hidden`), so it comes
   * back from Properties where it was.
   */
  hideField: (fieldId: string) => void;
  /**
   * What a view's column headers show and offer. `active`: the view's sort
   * rules, for DISPLAY (a header's arrow) — `state.sort` is emptied under a
   * server-ordered source, whose rows arrive sorted. `sortable`: the fields a
   * sort may name (the Sort control's sortable fields — under a live source,
   * the fields bound to a sortable column); a header offers sort on these only.
   */
  sortHeader: { active: readonly SortRule[]; sortable: ReadonlySet<string> };
  /** Writes THIS view's whole filter tree (null clears it). */
  setFilter: (filter: FilterGroup | null) => void;
  /**
   * **Per-row** activation: the handler for THIS row, or `undefined` when this
   * row does not activate. Resolved once by the host from `rowActivation` /
   * `onRowActivate`, so a view never sees the two.
   *
   * The handler is SEALED (`StopActivation`, focus-group): the row's
   * activation (a plain action, or a link whose ⌘/Ctrl- and middle-click open
   * its URL in a new browser tab) in a form only a focus stop can draw. A view
   * draws its item through `useDataViewRowStop(key, result)` — the stop of
   * the DataView's focus group (the arrow keys) and the click's gestures, in
   * one — and runs it from a path that draws nothing (a step key, a map pin)
   * with `runStopActivation` / `stopActivationHref`. A view has no
   * `Activation` to spread on an element itself, so a focusable, clickable
   * item the arrow keys never reach has no spelling.
   *
   * A view MUST hand the result straight through — `undefined` and all —
   * never wrap it in a closure: its PRESENCE is what says the item activates
   * (a stop, a button); one that does not is a plain container whose body
   * may hold controls.
   */
  rowActivation?: (row: TRow) => StopActivation | undefined;
  /**
   * The OPEN gesture — double-click a row, or Enter on a focused row — threaded
   * from `DataViewProps.onRowOpen`. Distinct from `rowActivation` (a single
   * click). Honoured by the tree and the table; absent ⇒ no open gesture.
   */
  onRowOpen?: (row: TRow) => void;
  /** Currently-selected row id (tree highlight + auto-expand-to-selected). */
  selectedRowId?: string;
  /**
   * Whether this view should bring `selectedRowId` into view (expand its
   * ancestors, scroll to it). `false` when the selection was made by clicking
   * the row in ANOTHER section of the same `sections` surface — a starred page
   * clicked in Favorites must not jerk the tree below to its place. The
   * selection still highlights; only the reveal is withheld. Always `true`
   * outside a `sections` surface.
   */
  revealSelection: boolean;
  /** viewOptions[activeViewId] — opaque to the host, typed by each view. */
  options: unknown;
  /** Custom search accessor; each view passes it into its own `useFlatRows`. */
  searchAccessor?: (row: TRow) => string;
  /** The surface's placement say (`DataViewProps.recipe` / `place` /
   *  `emphasis`) — a view reads it only through `usePlacement`. */
  placement: PlacementSpec;
  /** Per-row emphasis, threaded from `DataViewProps.rowTone`. Absent ⇒ every
   *  row is `"default"`. list / gallery / tree apply it to the row title; the
   *  table deliberately ignores it (see `DataViewProps.rowTone`). */
  rowTone?: (row: TRow) => RowTone;
  /** Present only when the data source is hierarchical (gates the tree view). */
  hierarchy?: HierarchyConfig<TRow>;
  /**
   * Present → the active view supports manual order AND the consumer supplied a
   * `manualOrder`. The view orders rows by `getRank`, shows drag affordances,
   * and reorders within a section via `rank-reorder`. The host already zeroes
   * this for views that opt out (`supportsManualOrder` falsy), so a view simply
   * checks presence.
   */
  manualOrder?: ManualOrderConfig<TRow>;
  /**
   * Present → rows sharing a non-null `getKey` collapse into one representative
   * entry + count badge (within each section). A pure pipeline transform —
   * orthogonal to the `supports*` flags — so the host threads it to every flat
   * view unconditionally; views read `entry.aggregateCount`/`entry.members` and
   * render the badge in their natural trailing spot.
   */
  aggregate?: DataViewAggregateConfig<TRow>;
  /**
   * Present → rows attach beneath other rows (`DataViewAttachConfig`). The host
   * passes it only to a view declaring `nestsAttach`, and only while the view's
   * Sub-items setting is `nested`; the view hands it to `useDataViewSections`
   * and draws each entry's `children` under it.
   */
  attach?: DataViewAttachConfig<TRow>;
  /**
   * The surface's fold-row config (`DataViewProps.foldBy`), handed to a view
   * declaring `foldsBy`. Fold rows themselves come from `ViewState.fold.by`
   * through `useDataViewSections`; this only says what more they draw.
   */
  foldBy?: DataViewFoldByConfig<TRow>;
  /**
   * A headed fold in effect (`FoldByHeadRule`): how an open fold row reads
   * its value's rows (`useMembersRead`). Absent otherwise — a fold row
   * then opens onto the rows it gathered.
   */
  foldMembers?: DataViewFoldMembersSource;
  /**
   * The order a live source's read answers its rows in (its query's
   * `orderBy`, then the id), as a comparison: what places a row the read
   * does not hold — an open fold row's anchor — where the read would. Absent
   * in memory (the view's own sort orders the rows there).
   */
  readOrder?: (a: TRow, b: TRow) => number;
  /** Present → the view enables checkbox multi-select (the nested table and
   *  the list). */
  selection?: ViewSelection;
  /** Finder-style row selection (see {@link RowSelectionConfig}). */
  rowSelection?: RowSelectionConfig;
  /** Rows are native drag sources (see {@link RowDragConfig}). */
  rowDrag?: RowDragConfig<TRow>;
  /** Rows and the view's empty space are native drop targets (see
   *  {@link RowDropConfig}); `background` already bound to this view. */
  rowDrop?: ViewRowDropConfig<TRow>;
  /** This view's expand map — the ONE home for tree collapse state. Kept view
   * state of the place the surface renders in (a reload gives it back, closing
   * the place drops it), keyed per (surface, view-instance, row). */
  expanded?: Record<string, boolean>;
  /**
   * The key this view instance keeps its own view state under
   * (`useKept(<a view-tier owner>, …, { key: props.keep })`, kept-state):
   * `<storageKey>/<viewId>`, unique in its place and stable across a reload.
   * Where the user was looking that the expand map does not hold (the list's
   * one open detail and one open fold row) is kept under it — never in React
   * state, which a reload loses.
   */
  keep: string;
  /**
   * The rows are a search's hits, narrowed by their source (a live tree's
   * server-side search): a hierarchical view draws every node open, without
   * writing `expanded` — the user's open state, which a fold reads a toggle
   * from (`useTreeModel`'s `holdOpen`). Absent = false.
   */
  holdOpen?: boolean;
  /** Write this view's expand map (writes THIS view's ViewState). Always supplied
   *  by the host, so a hierarchical view can rely on it. Batch-shaped: the whole
   *  gesture lands in ONE write, so expand-all over a large tree
   *  costs one serialization rather than one per row. */
  setExpanded: (changes: readonly ExpandChange[]) => void;
  /**
   * Report this view's whole-view expand-all capability up to the host, or
   * `null` when it has none (it draws no hierarchy, or no row it draws has
   * children). The host files the report under THIS view instance and offers
   * it to the toolbar as `useDataViewControls().expandAll` — the built-in
   * expand-all control and the view settings' Expand all / Collapse all rows —
   * so the toolbar names no view type. Always supplied by the host (optional
   * only so a fixture rendering a view directly owes none); a view that never
   * nests simply never calls it. A nesting view reports again whenever its
   * answer changes, and `null` on unmount.
   */
  reportExpandAll?: (state: ViewExpandAll | null) => void;
  /**
   * The view's fold rows (`fold.by`), as the rows they stand for — reported
   * by the view that draws them (none folded: both empty; and on unmount).
   * See {@link DataViewFoldedRows}.
   */
  reportFoldedRows?: (rows: DataViewFoldedRows) => void;
  /**
   * Local midnight of the current day, as epoch ms — the `now` every grouping
   * plans against. Quantized and re-armed at the day boundary by the host
   * (`useGroupingClock`), never read from the clock inside a grouping: an
   * implicit `Date.now()` would change the partition's memo key on every render,
   * and would make the buckets untestable.
   */
  now: number;
  /**
   * Which end of `GroupBucket.order` the sections read from, derived by the host
   * from the view's own sort direction on the grouped field ("asc" when it has
   * none). The host computes it from `activeState.sort` rather than the view's
   * `state.sort`, which a server-ordered source zeroes out — so a
   * server-sorted grouped view still reads the right way round. A direction
   * the user picked for the groups' own order (`GroupByRule.sort` by `field`)
   * wins; any other group order is applied to the sections after this one
   * (`sortSections`), which then breaks its ties.
   */
  groupOrder: "asc" | "desc";
  /**
   * Whether `rows` is the whole set: always in memory without `paging`; a
   * server-ordered list (live) only once read to its end. Section counts are
   * exact only when it is (or when a later section has started — see
   * `sectioning`; a declared section's count is the server's). `{ growable }`: a list some (or all) of whose rows are a
   * paged read not read to its end ({@link DataViewPaging.isPaged}) — only a
   * section holding a `growable` row can gain rows, so only its count is a
   * lower bound — unless the read's `total` makes it exact
   * ({@link DataViewPagingTotal}).
   */
  rowsComplete: DataViewRowsComplete<TRow>;
  /**
   * Where grouped sections come from — partitioned from `rows` (ordered by
   * bucket, or by appearance), or declared by a live source's server with
   * their own reads. See {@link DataViewSectioning}; a view hands it to
   * `useDataViewSections` untouched.
   */
  sectioning: DataViewSectioning<TRow>;
  /** Device-local set of collapsed group-by section keys (absence = expanded).
   *  Flat views render group headers and hide a section's members when collapsed. */
  collapsedSections?: ReadonlySet<string>;
  /** Toggle a group-by section's device-local collapsed state. */
  setSectionCollapsed?: (key: string, collapsed: boolean) => void;
  /** `DataViewProps.groupEdit`: editable section headers (rename, reorder).
   *  The list honours it; other views draw their headers read-only. */
  groupEdit?: GroupEditConfig;
  /** `DataViewProps.headerActions`: a section-scoped affordance in each group
   *  header's hover cluster (`GroupedSectionsProps.headerActions`). */
  headerActions?: (
    section: DataViewSection<unknown>,
    drawn: DrawnRows<unknown>,
  ) => ReactNode;
  /** `DataViewProps.sectionSummary`: each group header's trailing cluster at
   *  rest (`GroupedSectionsProps.sectionSummary`). */
  sectionSummary?: (section: DataViewSection<unknown>) => ReactNode;
  /**
   * Cross-section drops whose `onReseat` write is still in flight: the view
   * draws each row in its destination section (`applySectionMove`) until the
   * row's group-by value changes — so it never snaps back to the section it
   * left. Held by the host for every view, like the pending rank of `onMove`.
   */
  heldReseats?: readonly SectionMove[];
  /**
   * The fold-line controls, present exactly when `state.fold` is in effect. A
   * flat view passes `foldLines.open` to `useDataViewSections` and renders each
   * section's entries in a `SectionBody` (web), which ends in the fold line for a
   * section carrying `section.fold`. The tree view ignores folding — a
   * deliberate no-op.
   */
  foldLines?: DataViewFoldLines;
  /**
   * The flat paged read's placeholders the body draws around the view — present
   * exactly when it draws them (every row of `rows` is the read's: see
   * {@link DataViewPaging.placeholders}); absent in memory, and under `isPaged`.
   * A declared section's are on its `section.paging`. A grid view reads `before`
   * to keep each card in the column it was drawn in when the pages above it are
   * released or land (the gallery's and icons' phase pad); a stacked view needs
   * nothing from it.
   */
  placeholders?: DataViewPagePlaceholders;
  /** Empty-state node, rendered only on confirmed-empty (`rows.length === 0`).
   *  Views NEVER see a loading state — the host renders the skeleton itself and
   *  skips `renderIsolated` while loading, so empty here always means empty.
   *  While a search or filter narrows the view it is the host's "Nothing
   *  matches" state (with Clear search / Clear filter), never the surface's
   *  `emptyState` — which claims the data itself is empty. */
  emptyState?: ReactNode;
  /** Per-item action slot descriptor; views draw it through
   *  `useItemActionZones` in their own trailing affordance (type-erased; views
   *  re-cast at the boundary). */
  itemActions?: ItemActionsDescriptor<TRow>;
  /** The surface's cover accessor, threaded from `DataViewProps.cover`. Views
   *  resolve the effective cover with `resolveCover(fields, cover)`. */
  cover?: (row: TRow) => CoverContent | null;
  /** True when `rowId` has ≥1 child — derived once by the host from
   *  `hierarchy.getParentId` over `rows`. Flat views (table/gallery) call this
   *  for a correct `hasChildren`; the tree uses its own node count. */
  hasChildren?: (rowId: string) => boolean;
  /**
   * Typed create affordances, threaded from `DataViewProps.creators`. Views may
   * opt into them (the gallery renders a trailing "+" card for a single creator
   * and an empty-state CTA). The host already renders the toolbar affordance —
   * views only render their own surface-specific create UI.
   */
  creators?: CreateOption[];
  /**
   * The surface's declared density, threaded from `DataViewProps.density` so a
   * view child can tighten itself. Absent ⇒ `"comfortable"`. The list child
   * reads it as its default row `size`; the table hands it to `DataTable` as
   * `density`, which pads its rows with the compact row token
   * (`py-row-compact`). The gallery ignores it — a deliberate no-op: its shape
   * is governed by the card grid's cell width, so there is nothing a compact
   * surface would want it to drop.
   */
  density?: DataViewDensity;
  /**
   * The linked row hover — the row the pointer is over, on THIS view or on
   * another surface showing the same rows (a map pin beside a list) —
   * threaded from `DataViewProps.rowHover`. A view reports each row's
   * enter / leave through `report` (a leave names the row it leaves, never a
   * bare "none") and draws a row hovered by reading it where the row is drawn
   * (`useIsHovered`), never as a value passed down, so a hover re-renders the
   * rows it changes and nothing else. Absent ⇒ the surface does not track
   * hover.
   */
  rowHover?: LinkedHover;
}

/**
 * Props passed to a `data-view.cell` contribution. `value` is the already-projected
 * `field.value(row)`; `raw` is the row itself (escape hatch only, non-canonical).
 */
export interface TableCellProps {
  value: FieldValue;
  /** Multi-value projection (`field.values(raw)`) for tags-style read cells. */
  values?: readonly string[];
  /** `field.data(raw)` — the structured display projection, `unknown` at this
   *  boundary exactly like `raw` / `FieldDef.config`. */
  data?: unknown;
  field: FieldDef<unknown>;
  raw?: unknown;
  /**
   * How the enclosing view presents chip-typed values: `"chip"` (default — a
   * table cell: a filled `Badge`) or `"quiet"` (a row view's term — a dot and
   * the label, no chip). Set by `FieldCell` from the view's
   * `FieldPresentationProvider`; a cell type that draws no chip ignores it.
   */
  presentation?: "chip" | "quiet";
}

/**
 * Props passed to a `data-view.cell-editor` contribution — the inline editor for
 * one editable cell. Mirror of `TableCellProps` plus the commit/cancel channel.
 * `value` is the already-projected `field.value(row)`; `raw` is the row (escape
 * hatch). The editor is COMPACT (no label/header), fills the cell, autofocuses on
 * mount, and calls `onCommit(next)` on Enter/blur or `onCancel()` on Esc.
 */
export interface CellEditorProps {
  value: FieldValue;
  /** Current multi-value (`field.values(raw)`) for tags-style editors. */
  values?: readonly string[];
  field: FieldDef<unknown>;
  raw?: unknown;
  /** Commit a new scalar value. The host closes the editor and forwards to FieldDef.onEdit. */
  onCommit: (next: FieldValue) => void;
  /** Commit a new multi-value array. The host closes the editor and forwards to FieldDef.onEditValues. */
  onCommitValues: (next: string[]) => void;
  /** Abandon editing with no change. The host closes the editor. */
  onCancel: () => void;
}

/**
 * Props passed to an operator's `ValueInput` editor — the operand editor for a
 * single filter rule. `value` is the rule's stored operand (JSON-safe); the
 * editor writes new operands through `onChange`.
 *
 * WITHOUT `onChange` the editor is a VIEWER (a view's locked base rule): it
 * shows the operand and still opens whatever it hides behind a summary
 * ("2 selected" → the two values), but offers no way to change it. Optional
 * rather than a separate flag so an editor cannot write to a rule it was
 * handed read-only: every call site must handle its absence (tsc).
 */
export interface FilterValueInputProps {
  value: unknown;
  onChange?: (value: unknown) => void;
  field: FieldDef<unknown>;
  /** What the editor shows with no operand (an operand quick filter's
   *  "All pages"); absent → the editor's own. */
  placeholder?: string;
}

/**
 * What `FilterOperator.lower` is handed: the column the clause reads (the
 * field's id) and the clock. `now` is epoch ms; READ IT ONLY WHEN THE OPERAND
 * NEEDS IT (a relative date anchor) — the host records the read and re-renders
 * at the next local midnight only for a filter that made one. Whether `lower`
 * answers `undefined` must never depend on `now`.
 */
export interface FilterLowerContext {
  readonly column: string;
  /** The field the rule is on — an operator reads its `options` (e.g. the
   *  option hierarchy) from it. */
  readonly field: FieldDef<unknown>;
  readonly now: number;
}

/**
 * One operator within a field type's operator set. `lower` translates a rule
 * into the one filter language (`network/live/plugins/filter`) — the in-memory
 * evaluator and a server source run the SAME lowered `Filter`. `ValueInput` is
 * the (optional) operand editor — present iff `hasValue` is true. Living on the
 * operator (not the type) lets `date · is between` (two pickers) and
 * `date · is` (one picker) differ, and value-less operators (`is empty`) render
 * no input.
 */
export interface FilterOperator {
  /** Unique within the set, e.g. "contains", "is-empty". */
  id: string;
  /** Dropdown label, e.g. "Contains", "Is empty". */
  label: string;
  /**
   * Optional section label used to group operators in the picker dropdown.
   * Operators sharing a `group` render under one uppercase-muted header, in
   * first-seen group order; operators with no `group` fall into a single
   * unlabeled default section (the pre-grouping flat-list behavior).
   */
  group?: string;
  /**
   * When true the operator is NOT offered in the picker dropdown, but stays
   * resolvable by id — so an already-saved filter using it still evaluates and
   * still shows its label in the trigger. Deprecation-without-breakage.
   */
  hidden?: boolean;
  /** false → no value editor (is-empty / is-not-empty). */
  hasValue: boolean;
  /**
   * Present iff `hasValue`. The operand editor for a single rule. Its identity
   * is the operand's shape: switching a rule between two operators sharing one
   * `ValueInput` keeps the operand as is (`carryOperand`).
   */
  ValueInput?: ComponentType<FilterValueInputProps>;
  /**
   * The operand is ONE item (`"one"`) or a list of the same items (`"many"`)
   * — declared by the operators of a set whose single and multi editors pick
   * the same items (enum `is` / `is any of`, tags `contains` / `contains any
   * of`), so switching between them converts the operand (`x` ↔ `[x]`)
   * instead of dropping it.
   */
  arity?: "one" | "many";
  /**
   * Every filter-language op `lower` may emit, for any operand — what a
   * source must run for this operator to be offered on its field
   * (`FieldDef.filterOps`). Checked on every lowering: a lowered clause
   * naming an op not listed here throws, so the list cannot drift from
   * `lower`.
   */
  ops: readonly FilterOpId[];
  /**
   * The rule as a filter-language `Filter` over `ctx.column` (whose domain is
   * the set's `domain`), or `undefined` when the rule is INCOMPLETE — it
   * constrains nothing (an empty operand, an open range with no bound).
   *
   * One answer serves both the evaluator (an incomplete rule keeps every row)
   * and the chip's rule counter, so the two cannot disagree. `operand` is the
   * rule's stored value (JSON-safe, possibly stale or malformed — read it
   * defensively). A negative operator lowers to a negative op, which is the
   * exact complement of its positive — a row with no value matches it.
   */
  lower: (operand: unknown, ctx: FilterLowerContext) => Filter | undefined;
  /**
   * How this operand reads in the closed Filter control's summary
   * ("Status is none of 2"), or `undefined` to fall back to the generic
   * rendering (string → itself, number/boolean → `String`, a one-element string
   * array → that option's label, a longer one → its count, anything else →
   * omitted).
   *
   * It lives on the OPERATOR beside `lower` for the same reason that one does:
   * the operand's shape is the operator's own. Only `date · is between` knows
   * its operand is a pair of instants; only `bool · is` knows an absent operand
   * means "Unchecked". No operator implements it today — the generic fallback
   * covers every current type — and each one that adopts it improves its own
   * summary with no edit to the summarizer.
   */
  summarize?: (
    operand: unknown,
    field: FieldDef<unknown>,
  ) => string | undefined;
}

/**
 * A `data-view.filter` contribution — one per field type. The host resolves a
 * field's set via the `extends` chain (so inherited types reuse a parent's set).
 */
export interface FilterOperatorSet {
  /** Field type id, e.g. "text". */
  match: string;
  /**
   * The filter-language domain every operator lowers over: the field's column
   * is declared with it, and the in-memory evaluator coerces the row's
   * projected value to it.
   */
  domain: FilterDomainId;
  operators: FilterOperator[];
  /** Op id used when a rule is first created (default: operators[0]). */
  defaultOperator?: string;
}

export type FilterConjunction = "and" | "or";

export interface FilterRule {
  kind: "rule";
  /** Local uid (for React keys / edits). */
  id: string;
  fieldId: string;
  operatorId: string;
  /** Operand, JSON-serializable. */
  value?: unknown;
  /**
   * A base rule of the view: part of what the view IS (a mail view leaving
   * spam and trash out), authored with it and carried into every copy (Save
   * as new view, Duplicate). Only on a direct child of an `and` root. No edit
   * of the filter drops or changes it (`keepLockedRules`, the one write
   * path); the Filter panel draws it dimmed, without remove, and it is no
   * chip, no badge count and nothing "Clear filter" clears.
   */
  locked?: true;
}

export interface FilterGroup {
  kind: "group";
  id: string;
  conjunction: FilterConjunction;
  children: FilterNode[];
}

export type FilterNode = FilterRule | FilterGroup;

/**
 * The chromes that show ONE active instance: a toolbar band (optionally laid
 * out by an arrangement) with its `title` / `actions`, or a
 * {@link HostedToolbar} whose frame is the surface's own header — which is why
 * `title` / `actions` do not type-check alongside it: the frame renders its
 * own, and a second source would be silently dropped.
 *
 * `DataViewSwitcher` takes only these: it mounts ONE source's data at a time,
 * so it cannot stack every instance as {@link SectionsToolbar} does.
 */
export type DataViewActiveChrome =
  | {
      title?: ReactNode;
      actions?: ReactNode;
      /**
       * How the WIDE toolbar band is laid out — pass an arrangement value (e.g.
       * a plugin's exported arrangement), or a {@link HostedToolbar} for no band
       * at all. Absent → the default bar. The compact fold
       * (`density="compact"` or a narrow toolbar) applies whatever arrangement
       * is passed here.
       */
      toolbar?: ToolbarArrangement;
    }
  | {
      title?: never;
      actions?: never;
      /** No band: the surface's own frame places the options trigger. */
      toolbar: HostedToolbar;
    };

/**
 * The surface's chrome: one of the {@link DataViewActiveChrome}s, or
 * {@link SectionsToolbar} — every instance stacked, each under its own header.
 * A sections surface has no band for `title` / `actions` and no single
 * instance to pin, so all three are type errors beside it.
 */
export type DataViewSurfaceChrome =
  | DataViewActiveChrome
  | {
      title?: never;
      actions?: never;
      pinnedView?: never;
      /** Every view instance, stacked in config order. */
      toolbar: SectionsToolbar;
    };

export type DataViewProps<TRow> = DataViewBaseProps<TRow> &
  DataViewDataOrigin<TRow> &
  DataViewSurfaceChrome;

/**
 * The props a surface's rows are identified and shaped by — for rows the
 * consumer holds in memory. A live `source` refuses these: its row key is
 * its collection's `id`, a consumer's rank would reorder server-sorted
 * segments, and its search is the source's `searchable`. (Its structure, if
 * any, is its collection's `tree` — never a `HierarchyConfig` over a partial
 * paged set, which would orphan children.)
 */
interface DataViewHeldRowProps<TRow> {
  rowKey: (row: TRow, index: number) => string;
  searchAccessor?: (row: TRow) => string;
  /**
   * Flat manual-order accessors + mutation. Present → views that opt in
   * (`supportsManualOrder`: list/table) order by `getRank` and enable rank-based
   * drag reordering; the host hides the Sort control on the active view while
   * manual order is active. Composes with group-by: in-section drags reorder as
   * usual, and cross-section drags are accepted only when the config supplies
   * `onReseat` (otherwise the other sections paint no drop zone).
   */
  manualOrder?: ManualOrderConfig<TRow>;
}

/**
 * Rows the consumer holds — all of them as a tree (`hierarchy`), or a loaded
 * prefix of a paged read (`paging`), never both: a tree over a partial paged
 * set orphans the children whose parents are not loaded yet. Both keys stay
 * optional, so a `HierarchyConfig | undefined` prop still fits its arm.
 * Either way they are rows of a live collection (`collection` — its fields are
 * derived from it, see {@link DataViewBaseProps.fields}), or rows of nothing
 * declared, whose schema is the hand `fields` (required).
 */
export type DataViewInMemoryOrigin<TRow> = DataViewInMemoryRows<TRow> &
  (DataViewHierarchyRows<TRow> | DataViewPagedRows<TRow>) &
  (
    | {
        collection?: undefined;
        /**
         * The schema BY HAND — for rows of nothing declared. Rows read from
         * a live collection (`CollectionRow`) are a tsc error here: their
         * fields are the collection's, so the list passes `collection` and
         * says what it changes in `overrides` / adds in `extraFields`.
         */
        fields: FieldDef<TRow>[];
        rows: readonly NotCollectionRow<TRow>[];
      }
    | {
        fields?: never;
        /**
         * The live collection the rows come from, when they are one's (the
         * Queue's `conversationsActive`, merged in memory with other reads):
         * its fields — declared by fields, picked and own — and every field
         * an extension exposes for an entity it reaches join the schema,
         * read off the rows (`network/live`, "Fields").
         */
        collection: DataViewRowsCollection;
      }
  );

/** An in-memory origin whose rows form a tree. */
interface DataViewHierarchyRows<TRow> {
  /** Hierarchy accessors + mutations. Present → hierarchical views (tree) appear. */
  hierarchy?: HierarchyConfig<TRow>;
  paging?: never;
  /**
   * A footer under the rows saying what the active view's FILTER hides of
   * what the search shows — "N hidden · <values of the filtered fields> ·
   * Show" — whose Show clears the view's filter (a draft under
   * `viewEdits: "draft"`). Only for rows held whole in memory: a paged or
   * live read cannot count what it has not read (a type error there).
   */
  revealHidden?: true;
  /** A tree draws its own structure; a second relation beside it has no row. */
  attach?: never;
}

/** An in-memory origin whose rows are a loaded prefix of a paged read. */
interface DataViewPagedRows<TRow> {
  hierarchy?: never;
  /** A paged read cannot count what it has not read. */
  revealHidden?: never;
  /**
   * `rows` hold a loaded prefix of a longer read that pages as the user
   * scrolls: the body renders the same infinite-scroll footer a live `source`
   * does (loading-more, Retry on a failed page, the line saying it stops),
   * and section counts holding paged rows read as lower bounds until the read
   * is complete. For a consumer that must derive its rows in memory from a
   * paged read (live pages, `pagesPaging`) — a list whose rows ARE one
   * collection's is a live `source` instead.
   */
  paging?: DataViewPaging<TRow>;
  /**
   * Rows drawn beneath other rows while those are loaded — see
   * {@link DataViewAttachConfig}. Safe over a partial read (unlike
   * `hierarchy`): a row whose parent is not loaded stays a row of its own.
   */
  attach?: DataViewAttachConfig<TRow>;
}

/**
 * What a function `errorState` is handed: the failure the body would
 * otherwise render with `ResourceErrorInline`.
 */
export interface DataViewReadFailure {
  /**
   * The rows' read failing: a `ResourceError` (`kind`; a refusal's `code`).
   * A field's values failing (`field` set): that field's error.
   */
  error: Error;
  /** Re-read it — absent when the failure offers none. */
  refetch?: () => Promise<void>;
  /** The label of the field whose values failed; absent for the rows' own read. */
  field?: string;
}

/** What every in-memory origin holds, tree or paged. */
interface DataViewInMemoryRows<TRow> extends DataViewHeldRowProps<TRow> {
  /**
   * The surface — a `defineDataView` id: its config file, its views, its
   * custom columns. A live origin takes none: its source names its surface
   * (`liveDataSource(c, { surface })`).
   */
  storageKey: DataViewId;
  rows: readonly TRow[];
  /**
   * The state of the read backing `rows` — pass the read itself
   * (`readiness={result}`: any `useLive` / `useResource` / combined result).
   * `loading` renders `loadingState` (default: the view's skeleton), `error`
   * renders `errorState` (default: the failure with Retry), and only `ready`
   * renders the view — so neither a loading nor a failed list can masquerade
   * as a confirmed-empty one (`emptyState` needs `ready` and zero rows).
   *
   * A needsMachine read's `unavailable` arm (a host without the computer)
   * renders its `message` in place of the whole surface — the title and
   * actions stay, the view and its controls do not: nothing will arrive to
   * search, sort or show, and an empty view would claim "nothing here".
   */
  readiness?: ResourceReadiness | ResourceUnavailable;
  source?: never;
}

/**
 * What a DataView needs of the collection its rows come from: its fields,
 * entity and reach — and, for a union (a Meta-DataView), its `arms`, whose
 * discriminator is the derived source field.
 */
export type DataViewRowsCollection = Pick<
  LiveRowsCollection<unknown>,
  "key" | "exposes" | "pushesEveryWrite" | "fields" | "from"
> & {
  readonly rowKeys: readonly string[];
  readonly arms?: LiveArms | null;
};

/**
 * What a list may change of one derived field (`DataViewBaseProps.overrides`)
 * — its presentation, which controls offer it and the options it offers,
 * never its value or type.
 * `cell` is a method so an override built against the collection's row type
 * applies to a list whose rows extend it (the Queue's): a cell reads the row
 * the list hands it.
 */
export type FieldOverride<TRow> = Partial<
  Pick<
    FieldDefBase<TRow>,
    | "label"
    | "header"
    | "width"
    | "align"
    | "visible"
    | "groupable"
    | "optionOrder"
    | "total"
    | "sortable"
    | "filterable"
    | "primary"
    | "section"
    | "icon"
    | "extent"
    | "display"
  >
> & {
  cell?(row: TRow, context?: FieldCellContext): ReactNode;
  /** The field's token renderer (`FieldDefBase.token`) — a method, like `cell`. */
  token?(row: TRow, context?: FieldCellContext): ReactNode;
  /**
   * What the override's `cell` / `token` draws (`FieldDefBase.drawnValue`) — a
   * method, like `cell`. An override drawing a cell of its own drops the
   * declaration's: that one described the cell it replaces.
   */
  drawnValue?(row: TRow): string | null;
  /**
   * The list's inline-edit write-back (`FieldDefBase.onEdit`): persistence is
   * the list's, never the declaration's — a method for the same reason as
   * `cell`.
   */
  onEdit?(row: TRow, next: FieldValue): void | Promise<void>;
  /**
   * The list's multi-value inline-edit write-back (`FieldDefBase.onEditValues`)
   * — the twin of `onEdit` for a `values` field; a method, like `cell`.
   */
  onEditValues?(row: TRow, next: string[]): void | Promise<void>;
  /** What a text edit starts with selected (`FieldDefBase.editSelection`) — a method, like `cell`. */
  editSelection?(row: TRow, value: string): readonly [number, number];
  /**
   * The field's option set as the list READS it (`FieldOptionsResult`) — the
   * values a column takes within the list's own scope (one site's visited
   * pages), which only the list knows how to read. Replaces any declared
   * `options`; the filter input renders its loading and error arms.
   */
  optionsResult?: FieldOptionsResult;
  /**
   * The field's option set as a searched WINDOW of a live collection
   * (`FieldOptionsWindow`, built by `optionsWindow`) — for a column whose values grow with the data,
   * which no read may hold whole. Replaces any declared `options`; never set
   * beside `optionsResult`.
   */
  optionsWindow?: FieldOptionsWindow;
};

/**
 * A list's overrides of its derived fields, by id — built by
 * `fieldOverrides(collection, { … })`, which types the ids against the
 * collection's (an unknown id is a tsc error, and throws at mount).
 */
export interface FieldOverrides<TRow> {
  /** The collection the ids are its fields' (asserted against the DataView's). */
  readonly collection: string;
  readonly byId: Readonly<Record<string, FieldOverride<TRow>>>;
}

/** See {@link DataViewRenderProps.rowsComplete}. */
export type DataViewRowsComplete<TRow> =
  | boolean
  | {
      growable: (row: TRow) => boolean;
      /**
       * The paged read's known total — only while nothing hides rows of it
       * (no search or filter narrows the view); `null` otherwise.
       */
      total: DataViewPagingTotal | null;
      /**
       * The paged read's leading order key ({@link DataViewPaging.order}),
       * `null` when unknown. Grouped by that very column with a `monotone`
       * grouping, the unloaded rows can only land in the tail's bucket or
       * beyond it, so every section before the tail's counts exactly.
       */
      order: DataViewReadOrder | null;
    };

/**
 * A paged read's LEADING order key: the column its rows come in order of, and
 * which way. Every unloaded row sorts at or past the loaded tail on it.
 */
export interface DataViewReadOrder {
  /** The column's wire name — a field binds to it by `column`, else by its id. */
  column: string;
  direction: "asc" | "desc";
}

/**
 * How many rows a paged read holds in all — loaded or not — when that is known
 * cheaply (a live collection declared `count: true`). A section holding the
 * read's rows then counts exactly: its other rows plus the total — when the
 * read's unloaded rows can only land in it.
 */
export interface DataViewPagingTotal {
  /** Rows in the whole read. */
  count: number;
  /**
   * Field ids every row of the read has ONE value of — so, grouped by one, the
   * unloaded rows land in the section the loaded ones are in (the queue's
   * synthetic `section`: every ended conversation is "done"). Ungrouped, they
   * always do.
   */
  uniform?: readonly string[];
  /**
   * The view filter the read was narrowed by WHOLE (`useLivePagesPaging`'s
   * `narrowBy`), so `count` is how many rows the view shows. The body counts
   * with it only while the view's filter is this very tree (a filter edit is
   * a new tree, whose count is a new read) and no search hides rows of it.
   * Absent: a total over the read's own scope, which counts only while no
   * search or filter hides rows of it.
   */
  filter?: FilterGroup;
}

/** A read failing under rows that stay on screen — a notice above them, with its own Retry. */
export interface DataViewPageNotice {
  /** Unique among the notices (the failing read's identity). */
  key: string;
  /** The row key of the last row before the failing read; `null` = it is the head. */
  afterRowId: string | null;
  error: Error;
  retry: () => void;
}

/**
 * Which of a paged read's rows a DataView has on screen, by row key, in the
 * read's order: the first and the last drawn and visible, or none of them. A
 * placeholder the read draws ({@link DataViewPagePlaceholder}) is named by
 * its `key`, in its place before or after the rows.
 */
export type DataViewVisibleRows =
  { kind: "none" } | { kind: "rows"; first: string; last: string };

/**
 * A page of a paged read drawn as one placeholder — released past the read's
 * stale budget, its rows dropped — standing in for `rows` rows: the DataView
 * draws it (through `primitives/loading`) at the height those rows had, and
 * reports it on screen by `key`, which subscribes the page again. Never a
 * row: no field of it is ever rendered as a value.
 */
export interface DataViewPagePlaceholder {
  /** Unique among the read's placeholders and row keys. */
  key: string;
  rows: number;
  /**
   * Rows never loaded yet (a declared section's first page on its way), not
   * released ones: no room of their own to keep, so it is drawn at the
   * CURRENT row pitch while it stands.
   */
  loading?: true;
}

/**
 * The placeholders of a paged read: those before its rows and those after
 * them — never between two rows.
 */
export interface DataViewPagePlaceholders {
  before: readonly DataViewPagePlaceholder[];
  after: readonly DataViewPagePlaceholder[];
}

/**
 * Where a DataView reports which of a paged read's rows are on screen — the
 * `sink` of data-view's `usePagesViewport`, whose `viewport` the read pages
 * by. Reported after every settled scroll (and whenever the rows drawn
 * change), never while the DataView is still measuring.
 */
export interface DataViewViewportSink {
  report(rows: DataViewVisibleRows): void;
}

/**
 * Where a list's read stands at its end — what its tail line says
 * (`footnote` as a function):
 * - `growing`: the next page is loading; `wait`, what it waits on when its
 *   server says (a provider's quota — `until`, when it should resume);
 * - `more`: more rows below, read once the end is scrolled to (also a growth
 *   stopped because the user scrolled away from the end);
 * - `end`: every row is loaded — `rows` of them drawn by the read;
 * - `failed`: paging stopped on a failed read — `retry` re-reads it;
 * - `stopped`: the read cannot page further (the footer says why).
 *
 * `where`: the filter the read asks its server ({@link DataViewPaging.where}).
 */
export type DataViewTail = { where?: Filter } & (
  | { kind: "growing"; wait?: LoadWait }
  | { kind: "more" }
  | { kind: "end"; rows: number }
  | { kind: "failed"; retry: () => void }
  | { kind: "stopped" }
);

/**
 * The paging state of a read whose loaded rows a DataView shows — see
 * {@link DataViewPagedRows.paging}. A live `source` produces one
 * internally; `pagesPaging` maps a `useLive` read onto it.
 */
export interface DataViewPaging<TRow> {
  /** A next page would add rows. */
  canGrow: boolean;
  /** A next page is loading; the rows shown are the previous ones. */
  growing: boolean;
  /** What the loading next page waits on, when its server says (a provider's quota, and when it resumes). */
  growWait?: LoadWait;
  loadMore: () => void;
  /**
   * The list's end left the screen while a next page loads: stop working on
   * it (a live read releases the page, so its server stops — growth runs only
   * while it is looked for). `canGrow` stays true; scrolling back resumes it.
   * Absent: a page in flight runs to its end.
   */
  stopGrowing?: () => void;
  /**
   * The filter the read asks its server — a live source's lowered `where`
   * (view filter, search, scope, a headed fold) — so the list's own tail
   * line can read what its server knows of that question (Mail: how far back
   * its cache checked). Absent for a read with no server-side filter.
   */
  where?: Filter;
  /** Every row of the read is loaded. */
  complete: boolean;
  /** Paging stopped on a failed read: the footer's Retry re-reads it (never a new page). */
  stalled: { retry: () => void } | null;
  /** Rows exist past the tail that cannot be paged to; `hint` says how to reach them. */
  truncated: false | { hint: string };
  /** Reads failing under rows that stay on screen. */
  notices: readonly DataViewPageNotice[];
  /**
   * Where the DataView reports which of the read's rows it has on screen
   * (`usePagesViewport().sink`) — the read keeps the pages near them live.
   * A read that pages by no viewport (one bounded read, a section not read
   * yet) passes a sink that discards the report.
   */
  viewport: DataViewViewportSink;
  /**
   * The read's pages drawn as placeholders. The DataView draws them before
   * and after the read's rows: a flat read's around the whole view (when
   * every row of the view is the read's — with `isPaged` they are not drawn,
   * since the read's rows sit among others), a declared section's inside its
   * band (`SectionBody`).
   */
  placeholders: DataViewPagePlaceholders;
  /**
   * The read's known total, if any: section counts holding its rows read
   * exact rather than "N+" before every page is loaded (while no search or
   * filter hides rows of it — the filter the total was narrowed by does not,
   * {@link DataViewPagingTotal.filter}). Absent or `null`: unknown.
   */
  total?: DataViewPagingTotal | null;
  /**
   * The read's leading order key (`useLivePagesPaging` fills it from the
   * query's `orderBy`, else the collection's default): grouped by that
   * column with a `monotone` grouping (`FieldGrouping.monotone`), only the
   * tail's section can still grow — every earlier one counts exactly.
   * Absent or `null`: unknown, every section holding a paged row is "N+".
   */
  order?: DataViewReadOrder | null;
  /**
   * Which of `rows` came from the paged read — absent: all of them. They must
   * appear in `rows` in the read's order, so the LAST one is the read's tail:
   * the page after it loads only while that tail is on screen (not folded,
   * not in a collapsed section, not hidden by the view's search or filter).
   */
  isPaged?: (row: TRow) => boolean;
}

/**
 * A live `network/live` collection read as key-range pages
 * (`liveDataSource`): the view's sort, filter, search and group-by lower onto
 * its window params, and the rows stay live through the routed runtime.
 */
export type DataViewLiveOrigin<TRow> =
  DataViewLiveRows<TRow> | DataViewLiveTree<TRow>;

/**
 * A live source over a TREE collection (`tree` declared): its rows nest —
 * the root window paged by the viewport, each open node's children read by
 * a window of its own ("Load more" per level), a filter or search read as
 * its hits plus their ancestors (data-view CLAUDE.md, "Hierarchy" → live
 * trees). `hierarchy` adds the consumer's writes and reference edges; it is
 * optional — a tree source nests without it (read-only).
 */
export interface DataViewLiveTree<TRow> extends Omit<
  DataViewLiveRows<TRow>,
  "source" | "hierarchy"
> {
  source: LiveTreeDataSource<TRow>;
  hierarchy?: LiveHierarchyConfig<TRow>;
}

interface DataViewLiveRows<TRow> {
  /** The source also names the surface it is listed on (`source.surface`) — the DataView's config, views and custom columns. */
  source: LiveDataSource<TRow>;
  /** The surface is the source's (`liveDataSource(c, { surface })`): never stated twice. */
  storageKey?: never;
  /** Derived from the source's collection — `overrides` / `extraFields` change and add. */
  fields?: never;
  rows?: never;
  collection?: never;
  readiness?: never;
  paging?: never;
  rowKey?: never;
  searchAccessor?: never;
  /** A source over a flat collection has no structure to nest: only a tree collection's takes one (`DataViewLiveTree`). */
  hierarchy?: never;
  manualOrder?: never;
  /** Sections and order are the server's; attaching is in-memory only. */
  attach?: never;
  /** Its hidden count is unknown: the server filtered. */
  revealHidden?: never;
}

/** Where a DataView's rows come from — exactly one, so a stand-in (`rows={[]}` beside a server source) cannot be spelled. */
export type DataViewDataOrigin<TRow> =
  DataViewInMemoryOrigin<TRow> | DataViewLiveOrigin<TRow>;

/**
 * Every `DataViewProps` key except the data origin ({@link DataViewDataOrigin})
 * and the surface chrome ({@link DataViewSurfaceChrome}).
 */
/**
 * One option of a {@link QuickFilter}: the rule it puts on the quick filter's
 * field, or `null` — no rule on the field.
 */
export interface QuickFilterOption {
  id: string;
  label: string;
  /** The rule this option puts on the field (an operator of the field's type
   *  and its operand); `null` = no rule on the field. */
  rule: { operatorId: string; value?: unknown } | null;
}

/**
 * A one-field control in the toolbar — see
 * {@link DataViewBaseProps.quickFilters}. Either way it IS a top-level rule of
 * the active view's filter: what it shows is read off the filter, and using
 * it rewrites the filter, so the control and the Filter panel can never
 * disagree.
 */
export type QuickFilter = SegmentedQuickFilter | OperandQuickFilter;

/** A segmented control: each option one rule on the field (or none). */
export interface SegmentedQuickFilter {
  kind: "segmented";
  id: string;
  /** The field every option's rule is on (a field of the source's schema). */
  fieldId: string;
  /** The segmented control's accessible name ("Whose visits"). */
  label: string;
  options: readonly QuickFilterOption[];
  /**
   * Draw after each option how many rows picking it would leave ("All 198 ·
   * New 66"). Derived by the DataView, never handed in: the active view's
   * filter with this option's rule put on the field, its locked rules kept
   * (exactly what picking it writes), counted over the rows in memory — the search not applied, as a
   * view's count. No number while the rows are not known (loading, failed)
   * or a rule does not resolve. Rows the surface does not hold whole — a live
   * `source`, or `paging` — cannot be counted: it throws. Default off.
   */
  counts?: true;
}

/**
 * One operator of the field's type, its operand edited in the toolbar by the
 * operator's own `ValueInput` (the Filter panel's editor — a multi-pick over
 * the field's options for `contains-any-of`): an operand puts the rule on
 * the field, clearing it takes the rule off.
 */
export interface OperandQuickFilter {
  kind: "operand";
  id: string;
  /** The field the rule is on (a filterable field of the source's schema). */
  fieldId: string;
  /** An operator of the field's type that takes a value. */
  operatorId: string;
  /** The control's name, shown before it ("Pages"). */
  label: string;
  /** What the editor shows with no operand ("All pages"). */
  placeholder: string;
}

/** A controlled search query — see {@link DataViewBaseProps.search}. */
export interface DataViewSearch {
  query: string;
  onQueryChange: (query: string) => void;
  /**
   * A panel under the search field — "search or add": what the query matches
   * beyond the rows the view filters (results to add, say). The toolbar owns
   * how it behaves: it hangs under the field (which grows wider), opens when
   * the field takes focus or is typed in, closes on Escape and on a press
   * outside the field and the panel, and ArrowDown moves into it; focus stays
   * in the field. `open` is the host's, so it can also open the panel from
   * elsewhere (a click on a result's pin) or close it (a pick).
   */
  suggestions?: DataViewSearchSuggestions;
  /**
   * Beside the field, inside the search's own box: a status the query started
   * (a background search's progress pill). The host's — the toolbar only
   * places it.
   */
  trailing?: ReactNode;
  /**
   * Enter in the field (`mod`: with ⌘ / Ctrl) — the query handed on as a
   * question rather than a filter. Absent → Enter does nothing.
   */
  onSubmit?: (query: string, opts: { mod: boolean }) => void;
}

/** The search field's panel — see {@link DataViewSearch.suggestions}. */
export interface DataViewSearchSuggestions {
  content: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * What a surface has loaded, as its {@link DataViewBaseProps.loadedFrame}
 * reads it.
 */
export interface DataViewLoadedWindow<TRow> {
  /**
   * `loading` while nothing is known yet (no rows to derive from — never an
   * empty window), `error` when the read failed, `ready` otherwise.
   */
  status: "loading" | "error" | "ready";
  /**
   * The rows loaded: a live source's as its read answered them (already the
   * view's — filtered and searched on the server), in memory the rows given.
   * Empty unless `ready`.
   */
  rows: readonly TRow[];
  /**
   * How many rows the active view matches, when that is known: the read's
   * total (`paging.total`, a live source's count) while no search or filter
   * could hide read rows, or a complete live read's row count; else `null`
   * — `rows` is then a lower bound.
   */
  total: number | null;
}

/** The props of a {@link DataViewBaseProps.loadedFrame}. */
export interface DataViewLoadedFrameProps<TRow> {
  loaded: DataViewLoadedWindow<TRow>;
  /** The surface: drawn as it is. */
  children: ReactNode;
}

export interface DataViewBaseProps<TRow> extends PlacementSpec {
  /** Changes to derived fields, by id (`fieldOverrides(collection, { … })`). */
  overrides?: FieldOverrides<TRow>;
  /**
   * Fields the list computes itself (the Queue's `section`), after the
   * derived ones — an id a derived field already uses throws.
   */
  extraFields?: FieldDef<TRow>[];
  /** Restrict + order by view id; omitted → all contributions by order/title. */
  views?: string[];
  defaultView?: string;
  /**
   * The schema the surface's fields are, when they depend on the RECORD it is
   * opened on (one deck's cards: each deck has its own fields). A write of a
   * view's field-bound keys — sort, filter, grouping, fold and Properties — is
   * then kept for this key alone, as an override under the row's `schemas`
   * (`{ [schemaKey]: { … } }`): an explicit Properties list made on one deck
   * never hides another deck's fields, and a filter on a field another deck
   * lacks is never a rule error there. A key this schema never changed reads
   * the row's own (the view's authored default). Everything else in the row
   * (type, name, the view type's options) stays shared. Absent (every surface
   * whose schema is the surface's own): the row's own keys, read and written
   * as they always were.
   */
  schemaKey?: string;
  /**
   * Show exactly this view instance, and hide the switcher.
   *
   * The active instance is otherwise device-local **per `storageKey`**, so every
   * host of one surface shares a selection — which is right for hosts that are
   * tab strips over the same thing, and wrong for a host that is one scoped list
   * ("the backups", inside the backup app). A pinned host reads the named
   * instance and never writes the shared selection, so it cannot drag the other
   * hosts onto its own tab.
   *
   * Hiding the switcher is part of the same decision rather than a second prop:
   * a visible switcher whose selection does not persist is worse than none.
   *
   * Names an instance that the surface's config does not author → the surface
   * says so instead of quietly falling back to whatever tab was last used.
   */
  pinnedView?: string;
  /**
   * Per-row emphasis — see {@link RowTone}. A data accessor closed over row
   * identity (the `searchAccessor` shape), NOT a declaration about the surface
   * like `density`, so it flows straight through to the view children.
   *
   * Honoured by list / gallery / tree on the row's own title. The TABLE is a
   * deliberate no-op: its only per-row seam (`DataTableProps.useRowDecoration`)
   * is already held by manual-order drag decoration, and merging two
   * decorations is its own change.
   */
  rowTone?: (row: TRow) => RowTone;
  /**
   * Editable section headers under group-by ({@link GroupEditConfig}): an
   * editable section's header renames inline (double-click its label, or
   * `renaming`) and drags its whole section to reorder it among the editable
   * ones. Drawn by the list.
   */
  groupEdit?: GroupEditConfig;
  /**
   * A section-scoped affordance in each group header's hover cluster (a "+",
   * a "⋯" menu); `null` for a section with nothing to offer. Drawn by the
   * views rendering through `GroupedSections`.
   *
   * An action on the section's rows acts on `drawn`: the rows its open body
   * draws on their own — none while it is collapsed ({@link DrawnRows}).
   * `section.entries` are there collapsed or not: read them to describe the
   * section, never to act on its rows.
   */
  headerActions?: (
    section: DataViewSection<unknown>,
    drawn: DrawnRows<unknown>,
  ) => ReactNode;
  /**
   * What each group header says about its section AT REST, trailing its
   * label run (the `+a −d` sums of a section of changed files); `null` for a
   * section with nothing to say. Unlike `headerActions` (an affordance,
   * hover-revealed) it is information, so it always shows. Drawn by every
   * view rendering through `GroupedSections` (list, gallery, icons, tree) and
   * the table's group headers.
   */
  sectionSummary?: (section: DataViewSection<unknown>) => ReactNode;
  /**
   * The keys of the group-by sections that start collapsed, for a group the
   * reader seldom needs (equin's own background work): its header alone shows
   * until they open it, and it then stays as they left it, like any other
   * section. Pass a referentially stable array.
   */
  collapsedByDefault?: readonly string[];
  /**
   * One line under the rows, once the view is drawn — what the list says
   * about its own coverage (Mail's Upcoming: "Older mail isn't sorted yet").
   * On the text edge, after the drawn view (its empty state included) and the
   * hidden-rows footer; not drawn while the body is loading or failed.
   *
   * A FUNCTION is the list's tail line: handed where the read stands at its
   * end ({@link DataViewTail}) on every change, it always says it — loading
   * more (and what that waits on), more to scroll to, the end, or a failure
   * with its Retry — in the list's words, and the footer draws no spinner
   * nor Retry of its own. `DataViewTailLine` (web) draws one, with generic
   * words by default, and only while the user waits (a growth past its
   * first second) or must act (a failure).
   */
  footnote?: ReactNode | ((tail: DataViewTail) => ReactNode);
  /**
   * `DataViewSlots.Setting` ids (`"data-view.group-by"`) promoted out of View
   * settings to toolbar controls of their own — one icon trigger each,
   * opening that setting alone, ahead of the other controls, in this order.
   * The settings panel then leaves them out. A setting must declare
   * `promote` (its trigger's glyph, name and what it is set to); an id naming
   * no setting, or one without `promote`, throws. Group-by, Properties and
   * the masonry zoom declare one, and stay in View settings unless promoted.
   */
  promotedSettings?: readonly string[];
  /**
   * Every row activates, this way. The simple case, and what most surfaces want.
   *
   * Mutually exclusive with {@link DataViewProps.rowActivation} — passing both
   * throws, because two props asserting whether a row activates can disagree.
   */
  onRowActivate?: (row: TRow) => void;
  /**
   * **Per-row** activation: the handler for this row, or `undefined` when this
   * row does not activate.
   *
   * A resolver rather than a predicate beside `onRowActivate`, so there is no
   * second fact to keep in step: the handler's PRESENCE is what says the row
   * activates. A row that resolves to nothing renders as a plain container
   * rather than a button, which is what lets its body hold an interactive
   * control — a `<button>` inside a `<button>` is invalid DOM, and the outer row
   * swallows the click.
   *
   * `undefined` and not `null`, matching the render-props shape it is folded
   * into: the value's destination is an `onClick`, and a second spelling of
   * "no handler" bought only an impedance mismatch at that boundary. (`null`
   * would additionally reject an implicit return — but a resolver that falls off
   * the end means precisely "this row does not activate", so that is a spelling
   * difference, not a mistake worth a type error.)
   *
   * Reach for it when one list holds rows of different kinds: a merged run list
   * where builds open a detail pane and backups offer a Grant-access button.
   *
   * **A row that opens a pane returns a link**, so middle- and ⌘-click open it
   * in a new browser tab as on any link:
   * `rowActivation={(r) => openPane.to(detailPane, { id: r.id }, { mode: "push" })}`.
   * A plain `() => void` is for activation that is not navigation.
   */
  rowActivation?: (row: TRow) => Activation | undefined;
  /**
   * The OPEN gesture: double-click a row, or press Enter on a focused one —
   * distinct from activation (a single click). A file browser's "click selects,
   * double-click descends / opens". Honoured by the tree and the table (where a
   * focused row's Enter then opens, and Space still activates); the list,
   * gallery and icons views ignore it.
   */
  onRowOpen?: (row: TRow) => void;
  /**
   * A CONTROLLED search query, for a surface whose search field lives in its
   * own chrome (a file browser's toolbar filter). Present → this query is the
   * one every view applies and every built-in search field shows, and edits go
   * to `onQueryChange`; the per-tab stored query is neither read nor written.
   * Absent → the host owns the query (per browser tab), the default.
   */
  search?: DataViewSearch;
  /**
   * One-click controls over the active view's filter: per field, a segmented
   * control whose options are each a top-level rule on that field (or none),
   * or one operator's operand editor (an "any of these pages" pick).
   * Not a second filter — the selected option is derived from the active
   * view's filter (none selected when it holds something no option names: a
   * hand-edited rule), and a pick rewrites that filter, as the Filter panel
   * does (a draft under `viewEdits: "draft"`). Declared with the rows (a
   * `DataViewSwitcher` source declares its own, over its own fields). Placed
   * by the toolbar arrangement (`ToolbarParts.quickFilters`); the compact
   * fold, a hosted frame's options and a section's `⋯` show them in the
   * options panel.
   */
  quickFilters?: readonly QuickFilter[];
  /** Currently-selected row id (tree highlight + auto-expand-to-selected). */
  selectedRowId?: string;
  /**
   * What the view says when the data is empty ("No prototypes yet"). Drawn
   * only when nothing narrows the view: under a search or a filter the body
   * draws "Nothing matches…" with the way to clear it instead.
   *
   * A function answers per view (`{ viewId }`): a surface whose preset views
   * are filters over one source says what each one's emptiness means ("The
   * trash is empty…"). Its node is that view's empty state under its own
   * filter too (the filter is what the view is) — never under a search; its
   * `undefined` keeps the generic state (a view the user made).
   */
  emptyState?: ReactNode | ((view: { viewId: string }) => ReactNode);
  /** Override the loading render; default is each view's own skeleton shape. */
  loadingState?: ReactNode;
  /**
   * A component wrapped around the whole surface — band and body — handed
   * the surface's LOADED window ({@link DataViewLoadedWindow}): for what a
   * list derives from the rows it holds and shares between its toolbar and
   * its rows (a shared axis, a summary over the loaded rows), through its
   * own context. The one way a live `source`'s loaded rows reach the
   * surface's consumer; in memory it is handed the rows given. It draws its
   * `children` (the surface) as they are — a frame, never a second view.
   */
  loadedFrame?: ComponentType<DataViewLoadedFrameProps<TRow>>;
  /**
   * Override the render of a failed read (`readiness.status === "error"`, a
   * live `source`'s failed head page, a field the view is laid out by whose
   * values failed); default `<ResourceErrorInline variant="block"/>` — the
   * failure's message with Retry, or Reload when the tab is out of date, or
   * a refusal's message alone (no Retry: the same question gets the same
   * answer). Never `emptyState`.
   *
   * A function is handed the failure ({@link DataViewReadFailure}), so a host
   * renders its own state for a refusal it expects — a source declared
   * `refusals` (`liveCollection`) refused its read: `error` is a
   * `ResourceError` with `kind: "refused"` and its `code`
   * (`f.error instanceof ResourceError && f.error.code === "not-connected"`
   * → a connect action), and the default rendering for anything else
   * (return `undefined` for it).
   */
  errorState?:
    ReactNode | ((failure: DataViewReadFailure) => ReactNode | undefined);
  /**
   * A notice about the surface's data — something the user must act on that
   * no row can say (a source it cannot read). Drawn between the toolbar and
   * the rows, on the text edge, in every view and every body state (loading,
   * empty, failed), scrolling with the rows. The host adds no spacing — a
   * notice that renders nothing leaves no gap, so it owns the room under it.
   */
  notice?: ReactNode;
  /**
   * Per-layout options, keyed by view TYPE (`list`, `gallery`, …): each
   * type's own code options (opaque to the host, typed by the view), plus
   * what that layout says over the surface's own reading column and
   * placement ({@link DataViewLayoutOptions}: `measure`, `place`).
   */
  viewOptions?: DataViewViewOptions;
  /**
   * Aggregating sections — collapse rows sharing a non-null `getKey` into one
   * representative row + count badge (within each group-by section). Present →
   * flat views (list/table/gallery) render the representative with a `×N` badge;
   * absent → every row renders 1:1 (the default). "Acting on the representative
   * acts on the group" is the consumer's mutation concern — the primitive only
   * owns the visual collapse + representative selection + count badge. Composes
   * with `manualOrder` (collapse the rank-ordered entries) and group-by.
   */
  aggregate?: DataViewAggregateConfig<TRow>;
  /**
   * What a fold row draws beyond its value and count, and where "Open as a
   * view" goes — for a view folding by a field (`ViewState.fold.by`). See
   * {@link DataViewFoldByConfig}. Works over a live source: a fold row is a
   * view of the loaded rows.
   */
  foldBy?: DataViewFoldByConfig<TRow>;
  /** Present → checkbox multi-select: honoured by the nested table and the
   *  list (see {@link SelectionConfig}). */
  selection?: SelectionConfig;
  /**
   * Finder-style row selection — a set and an anchor, controlled here. See
   * {@link RowSelectionConfig}. Honoured by the nested table.
   */
  rowSelection?: RowSelectionConfig;
  /**
   * Rows are native (HTML5) drag sources — see {@link RowDragConfig}.
   * Honoured by the nested table (which then must not also reorder:
   * `hierarchy.onMove` beside it throws).
   */
  rowDrag?: RowDragConfig<TRow>;
  /**
   * Rows and the view's empty space are native drop targets — see
   * {@link RowDropConfig}. Honoured by the nested table (with spring-open
   * folders) and the list (per-section `background`).
   */
  rowDrop?: RowDropConfig<TRow>;
  /** Per-item action slot descriptor minted by `defineItemActions`; views render
   *  each contributed action in their natural trailing affordance. */
  itemActions?: ItemActionsDescriptor<TRow>;
  /**
   * Each row's cover — the picture its gallery card IS, and its list row's
   * leading thumbnail. Takes precedence over a `FieldDef.cover` field and the
   * first `media` field (`resolveCover`). `null` = this row has none (a blank
   * frame in a covered surface). A data accessor, like `rowTone`.
   */
  cover?: (row: TRow) => CoverContent | null;
  /**
   * Typed create affordances. The host renders them in the toolbar (1 → a
   * `Button`, N → a "+" dropdown menu, with host-owned in-flight busy state) and
   * threads them to views (gallery trailing card + empty-state CTA). Domain-pure
   * — a `CreateOption` carries only `id`/`label`/`icon`/`description` and what it does (`onSelect` or `activation`).
   */
  creators?: CreateOption[];
  /**
   * The label of the create control when the surface declares several
   * creators (`"Add"`): a labelled button opening the creators menu instead of
   * the bare "+". Absent ⇒ the "+" as today. One creator keeps its own label.
   */
  createLabel?: string;
  /**
   * How much room this surface gives the view — see {@link DataViewDensity}.
   * A small popover or a dense side panel declares `"compact"` and gets the
   * folded chrome (one options trigger) plus tighter rows without having to be
   * narrow enough for the toolbar's own measurement to catch it. Default
   * `"comfortable"`.
   */
  density?: DataViewDensity;
  /**
   * The search field's placeholder, naming what this surface searches
   * ("Search apps"). Default `"Search…"`.
   */
  searchPlaceholder?: string;
  /**
   * Draw a tally of what the active view shows in the toolbar — "3,515 songs ·
   * 17 groups": its top-level entries as the sections count them (after
   * search and filter; an aggregate and a `fold.by` fold row count once, an
   * attached row not at all, a `fold.limit` fold hides none) and, while
   * grouped, its top-level groups (an `alwaysGroup` section with no row
   * included), each "N+" while rows remain unread. The value names a row (`{ one: "song", other: "songs" }`). Counted
   * by the view's own sections (every view drawn through
   * `useDataViewSections`), so it says what is drawn; a view that partitions
   * otherwise (the nested table) reports none and no tally is drawn — nor
   * while the view has not reported yet. Absent: no tally. The wide band
   * places it (`ToolbarParts.tally`); the compact fold and a hosted or
   * sections toolbar draw none.
   */
  tally?: DataViewTallyNoun;
  /**
   * A panel the surface places beside its view — a facet sidebar, a tag
   * tree. It renders INSIDE the DataView's controls context, so code in it
   * reads and edits the active view's state through `useDataViewControls()`
   * (`filter.setFilter(…)`, `sort`, the query) exactly as a toolbar control
   * does; the view body stays outside that context.
   *
   * Placement is the toolbar's: beside an {@link ToolbarArrangement.overlay}
   * arrangement it is a floating card on the left (the surface's height minus
   * gutters, its own scroll), and the arrangement's cards start past it
   * (`ToolbarParts.asideInset`); otherwise it is a left column beside the band
   * and the view. The panel sizes its own width. Shown once the surface has an
   * active view (there is no view state to edit before). Only a band chrome
   * takes it: a hosted or sections toolbar throws.
   */
  aside?: ReactNode;
  /**
   * The reading column: the widest the view body is drawn (a CSS length,
   * `"53.75rem"`), centred in the room the band and the `aside` leave — a
   * list read like a page (Mail's threads) rather than a table spanning the
   * pane. Published as `--dv-measure` (`DATA_VIEW_MEASURE_VAR`) on the band
   * and body, so a toolbar arrangement centres its own content on the same
   * column (`max-w-(--dv-measure)`) with no second number. An in-flow band
   * only (an overlay one throws: its view is the canvas). Absent: the body
   * spans the room.
   */
  measure?: string;
  /**
   * A view type (`"map"`) the surface keeps mounted UNDER every view — its
   * canvas. Only beside an {@link ToolbarArrangement.overlay} arrangement, and
   * only a type declaring `fullBleed` (anything else throws).
   *
   * While the active view is of this type it IS the backdrop. Any other view
   * floats over it as a card (below the band, past the aside, a gutter from
   * the other edges, its own scroll), and the backdrop draws the active view's
   * rows, search, filter and selection with the code options
   * `viewOptions[backdrop]` — so it shows exactly what the card lists, and
   * activating a row on it activates that row. One mount for every view: the
   * backdrop's own state (a map's camera) survives switching views.
   */
  backdrop?: string;
  /**
   * Room on the surface's edges the consumer covers with chrome of its own (a
   * detail card pinned right), as CSS lengths from the edge: the floating view
   * card of a {@link DataViewBaseProps.backdrop} surface stops a gutter short
   * of it, and so does `asideEnd`. Only with `backdrop` or `asideEnd`
   * (anything else throws — there is nothing to move).
   */
  reserve?: DataViewReserve;
  /**
   * A panel on the surface's RIGHT edge — the mirror of `aside`: a floating
   * card below the band, a gutter from the right edge (past `reserve.right`)
   * and the bottom, sizing its own width and height (capped at the room it
   * has). Rendered inside the controls context like `aside`, so it reads the
   * active view (`useDataViewControls()`, its `rows`, `useFlatRows`). Only
   * beside an {@link ToolbarArrangement.overlay} arrangement (anything else
   * throws); a floating view card stops short of it.
   */
  asideEnd?: ReactNode;
  /**
   * How the surface's view edits behave. `{ mode: "draft" }`: an edit to a
   * view's filter, sort or grouping goes to a per-tab WORKING COPY of the view
   * (its saved config is untouched) — the view reads as dirty
   * (`ReadyViewModel.dirtyFor`) until the copy is saved, saved as a new view,
   * or discarded (`ReadyViewModel.drafts`); switching to another view
   * discards it, with an Undo toast. Renaming, icons, reordering, adding and
   * deleting views stay durable. `home` names the view that is always first
   * and never dragged, renamed or deleted (an "All" view). Absent → every
   * edit is saved as it is made.
   */
  viewEdits?: DataViewViewEdits;
  /**
   * Which form of the view switcher the band shows: `"strip"` (default — the
   * arrangement's choice, today's behaviour), `"chip"` (the collapsed chip
   * only; under `viewEdits` drafts, a chip carrying the active view's count and
   * dirty dot whose popover lists every view, draggable), or `"none"` (no
   * switcher: the surface lists its views itself, e.g. `DataViewViewList` in
   * its `aside`).
   */
  switcherForm?: "strip" | "chip" | "none";
  /**
   * ⌥1–⌥9 select the surface's first nine views (in order). Surface-scoped,
   * and yielding to a focused text field.
   */
  viewShortcuts?: true;
  /**
   * The row hover, linked with another surface showing the same rows (a map
   * pin) — DataView's row-hover store (`LinkedHover`, held by `useLinkedHover()`). Threaded to the
   * views as `DataViewRenderProps.rowHover`: each reports its rows' enter /
   * leave to it, and each row reads whether IT is hovered, so a hover never
   * re-renders the surface.
   */
  rowHover?: LinkedHover;
}

/** {@link DataViewBaseProps.viewEdits}. */
export interface DataViewViewEdits {
  mode: "draft";
  /** The always-first, fixed view's id. */
  home?: string;
  /**
   * Views the surface defines itself rather than in its config — built-in
   * mailboxes, one per label of the data (`DataViewLockedView`): copy-only
   * (their ⋯ menu is Duplicate, an edit is saved as a NEW view), each with
   * its own icon or colour — a view derived from code or data, so not the
   * config's to hold. Its PLACE is the config's: a config row of its id is
   * its placeholder (authored `{ id, name, view: { type } }`, or written when
   * it is dragged), and one without a placeholder is listed first, in this
   * order. Pass a stable array.
   */
  locked?: readonly DataViewLockedView[];
}

/**
 * One view the surface defines itself (`DataViewViewEdits.locked`): an id
 * (no config row may share it), its name, an icon or a colour, and the view
 * value — `type` plus the host keys a config row's `view` holds (`filter`,
 * `groupBy`, `properties`, …).
 */
export interface DataViewLockedView {
  id: string;
  name: string;
  icon?: IconRef;
  /** A CSS colour: a dot in the icon's place wherever views are listed. */
  color?: string;
  /**
   * The `DataViewSwitcher` source it shows (a source contribution's id);
   * absent: the switcher's `defaultSource`, or a plain DataView's own rows.
   */
  source?: string;
  view: {
    type: string;
    filter?: FilterGroup | null;
    groupBy?: GroupByRule;
    properties?: PropertyEntry[] | null;
  } & Record<string, unknown>;
}

/** {@link DataViewBaseProps.reserve}: covered room per edge, a CSS length. */
export interface DataViewReserve {
  right?: string;
}

/**
 * What one layout (a view type) says over the surface's own `measure` and
 * `place` — so Rows and Gallery of the same list can read at different
 * widths and draw a field in different slots. Read from
 * `viewOptions[type]` by the host; the view's own options sit beside them.
 * Absent: the layout takes the surface's.
 */
export interface DataViewLayoutOptions {
  /**
   * This layout's reading column (a CSS length), over the surface's
   * {@link DataViewBaseProps.measure}. In-flow band only, like the surface's
   * (anything else throws). A surface where any layout has a column keeps
   * its column box in every layout (a layout with none spans the room), so
   * toggling the layout re-centres the band and the body without remounting
   * them.
   */
  measure?: string;
  /**
   * Field pins for this layout, layered per field over the surface's
   * {@link PlacementSpec.place} (and under the user's own
   * `PropertyEntry.slot`): `{ english: "line2" }` under the title in a
   * gallery tile, while the rows keep the surface's column for it. Same
   * rules as the surface's: an unknown id throws, two pins on a one-field
   * slot throw. A layout adds or moves pins but cannot remove the
   * surface's: moving another field onto a one-field slot the surface pins
   * throws (pin that field per layout instead).
   */
  place?: Readonly<Record<string, Slot>>;
}

/**
 * `viewOptions[type]`: the layout's say beside its view's own options.
 * `measure` and `place` are reserved there: the host reads them and strips
 * them before the options reach the view.
 */
export type DataViewTypeOptions = DataViewLayoutOptions &
  // A view's options interface (`GalleryViewOptions`, no index signature),
  // or an inline literal of its keys (checked against the index signature,
  // not as excess properties).
  (object | Readonly<Record<string, unknown>>);

/** {@link DataViewBaseProps.viewOptions}: per view type. */
export type DataViewViewOptions = Readonly<
  Record<string, DataViewTypeOptions | undefined>
>;
