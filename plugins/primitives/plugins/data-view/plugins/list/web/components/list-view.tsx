import { LiveRowScope } from "@plugins/network/plugins/live/web";
import { z } from "zod";
import {
  defineKept,
  useKept,
} from "@plugins/primitives/plugins/kept-state/web";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefCallback,
  type RefObject,
} from "react";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { DATA_VIEW_PICKS } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import { Row } from "@plugins/primitives/plugins/css/plugins/row/web";
import { revealElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import {
  Inset,
  Stack,
} from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { clipClasses } from "@plugins/primitives/plugins/css/plugins/clip/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Inline } from "@plugins/primitives/plugins/css/plugins/inline/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Ringed } from "@plugins/primitives/plugins/css/plugins/ring/web";
import { Surface } from "@plugins/primitives/plugins/css/plugins/surface/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  TREE_ROW_GROUP,
  TreeLeading,
  TreeRowChrome,
} from "@plugins/primitives/plugins/tree/web";
import {
  FoldMotion,
  PinnedFold,
} from "@plugins/primitives/plugins/collapsible/web";
import {
  CoverFrame,
  DROP_RING,
  DROP_TARGET_WASH,
  DropBackground,
  DropInsertLine,
  FieldCell,
  attachExpandKey,
  attachedChildrenOpen,
  revealsSelection,
  useSelectionReveal,
  FieldPresentationProvider,
  DrawnAt,
  DrawnPlaces,
  GroupedSections,
  PrimaryOverThumbnail,
  SectionBody,
  SubtitleRun,
  drawnSubtitleTerms,
  isElidedRead,
  drawnFields,
  leadingSlot,
  resolveCover,
  readFallback,
  rowToneClass,
  useDataViewSections,
  useFieldPresentation,
  useIsChipField,
  useItemActionZones,
  usePlacement,
  wearsTimeInk,
  dropOrderOf,
  useResolveCell,
  useResolveCellEditor,
  useResolveOperatorSet,
  useRowDropState,
  useRowDnd,
  RowReadsFor,
  withRowReadCells,
  type CoverContent,
  type DataViewAggregateConfig,
  type DataViewAttachConfig,
  type DataViewFoldByConfig,
  type DataViewRowEntry,
  type DataViewRenderProps,
  type DataViewSection,
  type FieldDef,
  type FieldPresentation,
  type ItemActionArms,
  type ItemActionRender,
  type ItemActionsDescriptor,
  type ManualOrderConfig,
  type Placement,
  type RowDnd,
  type RowDndSequence,
  type ViewRowDropConfig,
} from "@plugins/primitives/plugins/data-view/web";
import {
  RankReorderProvider,
  useRankDragState,
  useRankGroupDropTarget,
  useRankNewGroupTarget,
  useRankSortableItem,
  type RankDragPreview,
  type RankReorderItem,
  type RankReseatDest,
  type RankSortableGroups,
} from "@plugins/primitives/plugins/rank-reorder/web";
import { Sticky } from "@plugins/primitives/plugins/css/plugins/sticky/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { layerClasses } from "@plugins/primitives/plugins/css/plugins/layer/web";
import {
  MultiSelectWithBar,
  SelectionActionsRelay,
  SelectionBox,
  useClearOnEscape,
  useMultiSelectItem,
  useSelectionBoxShown,
  useTouchSelection,
} from "@plugins/primitives/plugins/multi-select/web";
import { Icon } from "@plugins/ui/plugins/icons/web";
import type { Rank } from "@plugins/primitives/plugins/rank/core";
import { VirtualRows } from "@plugins/primitives/plugins/virtual-rows/web";
import { RowFoldColumn } from "@plugins/primitives/plugins/virtual-rows/plugins/row-fold/web";
import { useEventCallback } from "@plugins/primitives/plugins/latest-ref/web";
import {
  useDataViewRowStop,
  useDataViewSectionStops,
  useIsHovered,
  type DataViewRowStop,
} from "@plugins/primitives/plugins/data-view/web";
import {
  applySectionMove,
  applySectionMoves,
  listedEntries,
  dataPart,
  entryRowKey,
  foldGroupExpandKey,
  type DataViewFoldedRows,
  type LinkedHover,
  type ListedEntries,
  type ViewSelection,
} from "@plugins/primitives/plugins/data-view/core";
import type {
  Activation,
  Gesture,
} from "@plugins/primitives/plugins/link-gesture/core";
import {
  FocusGroup,
  OutsideFocusGroup,
  runStopActivation,
  stopActivation,
  stopActivationHref,
} from "@plugins/primitives/plugins/dom/plugins/focus-group/web";
import type { StopActivation } from "@plugins/primitives/plugins/dom/plugins/focus-group/core";
import type { ClassName } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import {
  nextDetailEntry,
  rowsQueryOf,
  windowsSurface,
  type ViewSlots,
} from "@plugins/primitives/plugins/data-view/core";
import type { ListDetailControls, ListViewOptions } from "../../core";
import { slotWidthVar, useSlotWidths, type SlotRef } from "./use-slot-widths";
import { stepOrder, useStepKeys } from "./use-step-keys";
import { FoldRow, memberKeys } from "./fold-row";
import { OPEN_ROW_PIN } from "./open-row-top";
import { useFoldDismiss } from "./use-fold-dismiss";
import { foldLiftClass, foldLiftStyle } from "./fold-lift";
import {
  EntryMembers,
  MembersReader,
  readEntries,
  type HeldMembersRead,
} from "./entry-members";

/** An entry's place in its section's card (`frame: "section"`). */
interface SectionPiece {
  first: boolean;
  last: boolean;
  /** An open fold row: lifted out of the card. */
  open: boolean;
  afterOpen: boolean;
  beforeOpen: boolean;
}

/**
 * Wraps one list row with its sortable drag wiring: the whole row is the drag
 * source (Notion-style, no grip), follows the pointer while dragged, and slides
 * out of the way while another row of its section is dragged past it. Only
 * mounted in manual-order mode, in both the windowed and the plain branch.
 *
 * `group` is the row's section key: unless the config declared `onReseat`, a
 * drag only slides and lands among its own section's rows.
 *
 * It re-renders whenever dnd-kit's context does (every droppable registering
 * once after mount, every frame of a drag), so it stays a thin shell: its
 * `children` is the row element `ListEntry` built, which React skips when it
 * is the same element — the row content never re-renders with it.
 */
function ManualOrderRow({
  id,
  rank,
  group,
  children,
}: {
  id: string;
  rank: Rank;
  group: string | null;
  children: ReactNode;
}): ReactNode {
  // Destructured so render never reads a member off the hook output
  // (react-hooks/refs flags member access on it, not destructuring).
  const { ref, listeners, style } = useRankSortableItem(id, rank, group);
  return (
    <div ref={ref} style={style} data-row-key={id} {...listeners}>
      {children}
    </div>
  );
}

/** `Row`'s own hover paint (`bg-hover-fill`, the scrim the actions pin
 *  paints), held while the row is the surface's hovered row. */
const ROW_HOVERED_CLASS = "bg-hover-fill [--scrim:var(--hover-fill)]";

/** The pointer enter/leave pair reporting a row's hover, or nothing. */
function hoverProps(
  hover: LinkedHover | null,
  key: string,
): {
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
} {
  if (hover === null) return {};
  return {
    onPointerEnter: () => hover.report(key, true),
    onPointerLeave: () => hover.report(key, false),
  };
}

const expandIcon = symbol("expand-more");
const collapseIcon = symbol("expand-less");

/** Above this row count the list windows its rows (VirtualRows finds the nearest
 *  scroll ancestor); smaller lists keep the plain `.map` — no absolute
 *  positioning / measurement overhead, exact byte-for-byte legacy markup. */
const VIRTUALIZE_THRESHOLD = 100;

const NO_ITEMS: readonly RankReorderItem[] = [];
const NO_KEYS: readonly string[] = [];
// A module value, never a `{}` made in render: the React Compiler would take
// a fresh object for something a call (`members.read(…)`) may mutate, and
// give up on every memo derived from the options.
const NO_OPTIONS: ListViewOptions<unknown> = {};

/** The one open fold row and the one open exclusive detail of a list view —
 *  where the user was looking, kept per view instance (`props.keep`). */
const listOpened = defineKept({
  owner: "data-view.list.opened",
  tier: "view",
  schema: z.object({
    fold: z.string().nullable(),
    detail: z.string().nullable(),
  }),
});
const NOTHING_OPENED = { fold: null, detail: null } as const;

/**
 * The slots a list row draws: a glyph lead (`Row.icon`), the title with its
 * marks after it, the subtitle run (beside the title on one line, under it on
 * two), the aligned trailing slots and the faint edge at the far right.
 */
export const LIST_SLOTS: ViewSlots = {
  lead: { capacity: 1, form: "glyph" },
  title: { capacity: 1 },
  afterTitle: {},
  line2: {},
  trail: {},
  edge: { capacity: 1 },
};

/**
 * Everything a row is drawn from that is the SAME for every row of one render:
 * the field layout, the resolvers, the view's options and the host's per-row
 * accessors. `ListView` memoizes it on exactly those inputs, so it keeps its
 * identity while none of them changes — which is what lets `ListEntry` be a
 * memo boundary: a row re-renders when its own data or its per-row state
 * (selected, open, …) changes, or when this does, never because a sibling did.
 */
interface ListRowConfig {
  /** The field placed in the row's lead (`usePlacement`). */
  leadingField: FieldDef<unknown> | undefined;
  /** The row's cover thumbnail, when the lead is the cover's (see
   *  {@link resolveListLeading}); `null` when a field holds the lead. */
  thumbnail: ((row: unknown) => CoverContent | null) | null;
  /** The primary action's arms, drawn over the thumbnail; `null` without a
   *  thumbnail (the primary then sits in the hover cluster) or a primary. */
  primary: ItemActionArms<unknown> | null;
  titleField: FieldDef<unknown> | undefined;
  /** The marks drawn right after the title (the `afterTitle` slot). */
  afterTitleFields: FieldDef<unknown>[];
  /** The subtitle run (the `line2` slot). */
  subtitleFields: FieldDef<unknown>[];
  /** The trailing fields, each in its aligned slot (see {@link useSlotWidths}):
   *  the `trail` slot, then the `edge` field — the row's far right. */
  trailingFields: FieldDef<unknown>[];
  /** Per trailing field: its slot's ref (measuring it for the column width),
   *  whether it presents as a chip (a chip starts its slot, anything else ends
   *  it), whether it wears the faint time ink (`wearsTimeInk`), and whether it
   *  is drawn — a field gives way, lowest priority first, rather than starve
   *  the title (`useSlotWidths`). */
  trailingSlots: {
    ref: SlotRef;
    chip: boolean;
    timeInk: boolean;
    shown: boolean;
  }[];
  /** The trailing cell's ref: measures the room the row's title and its
   *  trailing fields share, for the fit above. */
  trailingCellRef: SlotRef;
  /** Which terms of the row's run are chips (resolved once, per schema). */
  titleIsChip: boolean;
  subtitleIsChip: boolean[];
  resolveCell: ReturnType<typeof useResolveCell>;
  resolveEditor: ReturnType<typeof useResolveCellEditor>;
  lines: 1 | 2;
  /** A two-line row's trailing fields as one right-aligned column, a field
   *  per line (`ListViewOptions.stackedTrailing` "column", the default) —
   *  false for a one-line row and for "slots", which draw aligned slots. */
  trailingColumn: boolean;
  rowSize: "sm" | "md";
  rowChrome: ListViewOptions<unknown>["rowChrome"];
  renderRow: ListViewOptions<unknown>["renderRow"];
  /** The DataView's fields by id — what `renderRow`'s `cell` draws from. */
  fieldById: ReadonlyMap<string, FieldDef<unknown>>;
  /** `ListViewOptions.bodyControls`. */
  bodyControls: boolean;
  renderLeading: ListViewOptions<unknown>["renderLeading"];
  /** The action cluster is painted at rest (`ListViewOptions.actionsAtRest`). */
  actionsAtRest: boolean;
  /** Where the leading glyph sits (`ListViewOptions.leadAlign`). */
  leadAlign: "center" | "start";
  labelClassName: ((row: unknown) => ClassName | undefined) | undefined;
  detail: ListViewOptions<unknown>["detail"];
  /** The row opens onto something: its `detail`, or its `members` (drawn
   *  by the list under the row, not by the row). */
  opens: boolean;
  /** Activating the row toggles its detail (`ListViewOptions.detailOnActivate`). */
  detailOnActivate: boolean;
  /** An open entry wears the accent's tint (`ListViewOptions.openTint`). */
  openTint: boolean;
  /** What each row's detail is handed: `openNext` from the row's key
   *  (`ListDetailControls`). Stable identity. */
  openNextDetail: (
    key: string,
    rank: ((row: unknown) => number | null) | undefined,
  ) => string | null;
  /** Opens or closes one row's detail — closing every other open one first
   *  under `ListViewOptions.detailExclusive`. Stable identity. */
  toggleDetail: (key: string, open: boolean) => void;
  /** The entry's box (`ListViewOptions.frame`, never `"section"`: that one
   *  is the section's, drawn by `renderSection`). */
  frame: "card" | "fold" | undefined;
  /** What the row's leading disclosure folds (`TreeLeading` in `Row`'s
   *  `lead`, the tree's own disclosure in the icon's place): its attached
   *  rows (`attach`, while any entry holds some), else its detail band;
   *  `null` — no disclosure, the
   *  glyph is a plain icon. Per list, so every row of it draws the same lead
   *  (a column disclosure reserves its box on a row with nothing to fold). */
  disclosure: "attach" | "detail" | null;
  /** The disclosure look the list pins (`ListViewOptions.disclosureVariant`). */
  disclosureVariant: string | undefined;
  rowActivation: DataViewRenderProps<unknown>["rowActivation"];
  rowTone: DataViewRenderProps<unknown>["rowTone"];
  revealed: ItemActionRender<unknown> | null;
  setExpanded: DataViewRenderProps<unknown>["setExpanded"];
  /** Native drop targets (`rowDrop`): `null` when the view takes none. */
  dnd: RowDnd<unknown> | null;
  /** The surface's linked row hover (`rowHover`): each row reports its
   *  enter / leave to it and reads whether IT is hovered (`ListEntry`);
   *  `null` when the surface tracks none. */
  hover: LinkedHover | null;
  /** Checkbox multi-select (`DataViewRenderProps.selection`): every row
   *  leads with its selection box ({@link SelectLead}) and wears the checked
   *  tint ({@link CheckedTint}). The provider is the list's. */
  selectable: boolean;
}

/** One row's props: the shared config plus what is this row's own. Each is a
 *  value that keeps its identity while the row is unchanged (the row object
 *  itself, its key, booleans), so the `memo` comparison is meaningful. */
interface ListEntryProps {
  config: ListRowConfig;
  row: unknown;
  /** The entry's own key: its focus stop, its `data-row-key`, its drag id —
   *  a placement's under a multi-valued group-by. */
  rowKey: string;
  /** The record's key (`entryRowKey`): its hover, its reads, its tick. */
  recordKey: string;
  aggregateCount: number | undefined;
  selected: boolean;
  hasChildren: boolean;
  /** The row's detail is expanded (always `false` without `detail`). */
  open: boolean;
  /** How many entries are attached beneath this one (`attach`); 0 ⇒ none,
   *  and the row draws no disclosure for them. */
  childCount: number;
  /** Its attached entries are drawn (always `false` without any). */
  childrenOpen: boolean;
  /** An attached entry: drawn beneath its parent — never a manual-order drag
   *  source or drop target, nor a native drop target. */
  attached: boolean;
  /** Manual order: the row's rank — `null` when the row is not orderable (or
   *  no order is active), so it renders plain. */
  rank: Rank | null;
  /** The row's section key, the drag's collision scope. */
  group: string | null;
}

/**
 * One list entry, and the list's memo boundary. In manual-order mode the row is
 * wrapped in its drag affordances — except when its rank is null, which marks
 * the row non-orderable: it renders plain, so the `useRankSortableItem` hook
 * (inside ManualOrderRow) is never mounted for it. This is an element-type
 * choice, not a conditional hook.
 */
const ListEntry = memo(function ListEntry(props: ListEntryProps): ReactNode {
  // The view's presentation (quiet terms, the elided common values): a
  // context, so it changes only when the elision does.
  const presentation = useFieldPresentation();
  // The row is the surface's hovered row — under the pointer here, or on
  // another surface showing the same rows. Read here, per row: a hover
  // re-renders the row it enters and the one it leaves, never the list.
  const hovered = useIsHovered(props.config.hover, props.recordKey);
  // The row's one activation, and the stop and click it makes the row (a
  // stop of the DataView's focus group: the arrows reach it). A row that
  // does not activate is neither.
  const activation = entryActivation(
    props.config,
    props.rowKey,
    props.open,
    props.row,
  );
  const rowStop = useDataViewRowStop(props.rowKey, activation);
  const row = listRowNode({ ...props, hovered }, presentation, rowStop);
  const { dnd } = props.config;
  const node =
    dnd && !props.attached ? (
      <DropRow dnd={dnd} rowKey={props.rowKey} row={props.row}>
        {row}
      </DropRow>
    ) : (
      row
    );
  if (props.rank == null) return node;
  return (
    <ManualOrderRow id={props.rowKey} rank={props.rank} group={props.group}>
      {node}
    </ManualOrderRow>
  );
});

/**
 * A row as a native drop target (`rowDrop`): its box takes the drop when the
 * row accepts it — highlighted while it would, with the drop-into ring, or
 * under `placement: "between"` the insertion line on the edge the drop goes
 * in at — and lets it fall through to its section's empty space otherwise. A
 * box of its own around the row, so it serves `Row` and the tree chrome alike.
 */
function DropRow({
  dnd,
  rowKey,
  row,
  children,
}: {
  dnd: RowDnd<unknown>;
  rowKey: string;
  row: unknown;
  children: ReactNode;
}): ReactNode {
  const over = useRowDropState(dnd, rowKey);
  return (
    <Ringed
      {...dnd.rowProps(rowKey, row)}
      className="rounded-md"
      ring={over === "into" ? DROP_RING : null}
    >
      {children}
      {over === "before" || over === "after" ? (
        <DropInsertLine at={over} />
      ) : null}
    </Ringed>
  );
}

/**
 * List view: a compact, single-row-per-item dense list. Composes the `Row`
 * primitive and draws the view's placement (`usePlacement`): lead → the row's
 * icon, title + its marks, line 2 → the subtitle run, trail + edge → the
 * aligned trailing slots.
 *
 * Renders against `useDataViewSections`: ungrouped → one implicit section
 * rendered headerless (byte-for-byte the legacy markup); grouped → one
 * collapsible section per group key with a header + count. Windowing still
 * applies WITHIN a section's rows.
 *
 * Each row is a `ListEntry` — a memo boundary fed the row object and a shared
 * {@link ListRowConfig} — so a re-render of the list (a new row elsewhere, a
 * selection change, the host re-rendering) re-renders only the rows whose own
 * data or state changed.
 *
 * `rows`/`fields` arrive type-erased as `unknown`; this is the documented re-cast
 * boundary for the view child.
 */
/**
 * The list is a focus group of its rows — one Tab stop, the selected row
 * where Tab lands, ↑/↓ / Home / End along the rows as drawn. Inside a
 * DataView it joins the host's group (the toolbar's search above it); alone
 * it is a group of its own.
 */
export function ListView(props: DataViewRenderProps<unknown>): ReactNode {
  return (
    <FocusGroup preferred={props.selectedRowId}>
      <ListViewBody {...props} />
    </FocusGroup>
  );
}

function ListViewBody(props: DataViewRenderProps<unknown>): ReactNode {
  const resolveCell = useResolveCell();
  // "Does this field render as a chip?", asked of the SAME registry `resolveCell`
  // consults — so the subtitle's separators follow the field types' own
  // declarations and this view names none of them.
  const isChipField = useIsChipField();
  const resolveEditor = useResolveCellEditor();
  const resolveOperatorSet = useResolveOperatorSet();
  // Manual order arrives type-erased; present only when the host activated it.
  const manualOrder = props.manualOrder as
    ManualOrderConfig<unknown> | undefined;
  // Cross-section capability: present ⇒ a drop into another section is offered
  // and reported; absent ⇒ the primitive refuses those drops visibly.
  const hasReseat = manualOrder?.onReseat != null;
  // Aggregate arrives type-erased; present only when the consumer supplied it.
  const aggregate = props.aggregate as
    DataViewAggregateConfig<unknown> | undefined;
  // Attach arrives type-erased; present only while the view's Sub-items
  // setting draws attached rows under their parent.
  const attach = props.attach as DataViewAttachConfig<unknown> | undefined;
  // Fold rows' surface config, type-erased like the rest.
  const foldBy = props.foldBy as DataViewFoldByConfig<unknown> | undefined;
  // The open fold row's anchor (`FoldAnchor`): a copy of the row it stood at
  // when it opened, laid out among the rows so its fold row stays there while
  // open — its own rows leaving (a member marked done) or arriving never move
  // it; closed, it takes its read place. Set and dropped below, while
  // rendering, from the fold row drawn open.
  const [foldAnchor, setFoldAnchor] = useState<FoldAnchor | null>(null);
  // A headed fold: the open value's own read (mounted below), which says
  // whether the value still has rows while the list's read has none of it
  // (its head drawn done at once, the next head still on its way).
  const foldMembersSource = props.foldMembers ?? null;
  const [membersRead, setMembersRead] = useState<HeldMembersRead | null>(null);
  // An anchor stands while its value has rows: a headed value's are its own
  // read's (once that read is empty with nothing more to load — every member
  // done — the fold row leaves; empty with more behind it, the loaded ones
  // were all marked done and the next are on their way); a gathered value's are the loaded ones (`foldByValue`).
  const anchorInEffect =
    foldAnchor !== null &&
    !(
      foldMembersSource !== null &&
      membersRead !== null &&
      membersRead.key === foldAnchor.value &&
      membersRead.read.status === "ready" &&
      membersRead.read.data.length === 0 &&
      !membersRead.read.canGrow
    )
      ? foldAnchor
      : null;
  const computedSections = useDataViewSections(
    props.rows,
    props.fields,
    props.state,
    resolveOperatorSet,
    props.searchAccessor,
    {
      rowKey: props.rowKey,
      manualRank: manualOrder?.getRank,
      aggregate,
      attach,
      now: props.now,
      groupOrder: props.groupOrder,
      rowsComplete: props.rowsComplete,
      sectioning: props.sectioning,
      openFolds: props.foldLines?.open,
      selectedRowId: props.selectedRowId,
      // A fold row whose first row is in a released page above stays there.
      releasedAbove: (props.placeholders?.before ?? []).reduce(
        (n, p) => n + p.rows,
        0,
      ),
      ...(foldBy?.headSummary !== undefined
        ? { foldHeadSummary: foldBy.headSummary }
        : {}),
      ...(anchorInEffect !== null ? { foldAnchor: anchorInEffect.row } : {}),
      ...(props.readOrder !== undefined ? { readOrder: props.readOrder } : {}),
    },
  );
  // A cross-section drop whose write is in flight is drawn in its
  // destination section (`heldReseats`), so it never snaps back.
  const heldReseats = props.heldReseats;
  const sections = useMemo(
    () =>
      heldReseats && heldReseats.length > 0
        ? applySectionMoves(computedSections, heldReseats)
        : computedSections,
    [computedSections, heldReseats],
  );
  const groupEdit = props.groupEdit;
  const options = (props.options ?? NO_OPTIONS) as ListViewOptions<unknown>;
  // Density is the SURFACE's declaration, not the view's: a compact surface gets
  // the tighter row unless this view instance pinned a size of its own.
  const rowSize = options.size ?? (props.density === "compact" ? "sm" : "md");
  // Documented cast boundary: itemActions arrives type-erased.
  const itemActions = props.itemActions as
    ItemActionsDescriptor<unknown> | undefined;
  const { properties } = props.state;
  // While what the rows are a window of holds, a row leaving folds out.
  // What the rows are a window of — and which of the read's pages are
  // released: a row leaving with its page (into a placeholder) is not leaving
  // the list, so a commit that releases or reloads a page lands as it is
  // (its room is the placeholder's) instead of folding those rows out on top.
  const releasedPages = props.placeholders
    ? [...props.placeholders.before, ...props.placeholders.after]
        .map((p) => p.key)
        .join(",")
    : "";
  const foldQuery = `${rowsQueryOf(props.state)}\u0000${releasedPages}`;
  const { fields, rowActivation, rowTone, cover } = props;
  const {
    rowChrome,
    renderRow,
    renderLeading,
    labelClassName,
    disclosureVariant,
  } = options;
  const actionsAtRest = options.actionsAtRest === true;
  const bodyControls = options.bodyControls === true;
  const leadAlign = options.leadAlign ?? "center";
  // Where every field goes (the surface's recipe and pins, the user's
  // Properties); the section pipeline above keeps using the full
  // `props.fields` for sort/filter/search.
  const placement = usePlacement(
    fields,
    properties,
    props.placement,
    LIST_SLOTS,
  );
  // What the leading slot holds, decided once per schema: the lead field,
  // else the cover thumbnail.
  const layout = useMemo(
    () => resolveListLeading(placement, cover, rowChrome),
    [placement, cover, rowChrome],
  );
  const drawn = useMemo(() => drawnFields(placement), [placement]);
  // A list row has no permanent trailing region (a reserved one would take width
  // from the title in the app's narrowest surfaces), so EVERY cluster action —
  // persistent zone included — renders in the one hover cluster. The primary
  // action has a slot only over a thumbnail; without one it joins that cluster.
  // Resolved unconditionally (hooks rules) BEFORE the early empty-state return.
  const {
    cluster: { revealed },
    primary,
  } = useItemActionZones(itemActions, {
    hasPersistentSlot: false,
    hasPrimarySlot: layout.thumbnail !== null,
    // A chromeless row has no `⋯` to list touch "Edit <field>" entries in.
    editFields: options.rowChrome === "none" ? NO_EDIT_FIELDS : drawn,
  });
  // Row detail (`options.detail`): which rows are open is the view's expand
  // map — the one home for per-row disclosure state.
  const detail = options.detail;
  // A row's members (`options.members`): rows of another collection, drawn
  // under the open row as entries of the list. Opened as a detail is.
  const members = options.members;
  if (members !== undefined)
    assertMembersChrome(detail !== undefined, options.rowChrome, options.frame);
  // What a row opens onto: its detail, or its members.
  const opens = detail !== undefined || members !== undefined;
  if (detail && options.rowChrome === "tree") {
    throw new Error(
      "data-view list: `detail` needs the default row chrome — a tree-chrome row is one label line",
    );
  }
  const detailOnActivate = options.detailOnActivate === true;
  if (detailOnActivate && !opens) {
    throw new Error(
      "data-view list: `detailOnActivate` needs a `detail` or `members` to open",
    );
  }
  const openTint = options.openTint === true;
  if (openTint && !opens) {
    throw new Error(
      "data-view list: `openTint` needs a `detail` or `members` to open",
    );
  }
  if (openTint && (options.frame === "card" || options.frame === "fold")) {
    throw new Error(
      "data-view list: `openTint` is for the bare or section frame — a card or fold frame marks an open entry by its border",
    );
  }
  if (options.detailExclusive === true && !opens) {
    throw new Error(
      "data-view list: `detailExclusive` needs a `detail` or `members` to open",
    );
  }
  // One open row at a time: asked for, or a row with members (the list
  // holds ONE members read).
  const detailExclusive =
    options.detailExclusive === true || members !== undefined;
  if (options.rowChrome === "none") {
    // No chrome: nothing is drawn around the body, so what only the chrome
    // draws has no place to go.
    const refused = [
      options.renderRow === undefined && "no `renderRow` (the row is its body)",
      detail && "`detail`",
      options.frame !== undefined && "`frame`",
      // The descriptor is always there (the collection's actions are merged
      // into it); what is refused is an action that could land on a row.
      (revealed !== null || primary !== null) && "item actions",
      props.selection !== undefined && "checkbox `selection`",
    ].filter((r): r is string => typeof r === "string");
    if (refused.length > 0)
      throw new Error(
        `data-view list: \`rowChrome: "none"\` draws no row chrome, so it refuses ${refused.join(", ")}`,
      );
  }
  const frame = options.frame;
  if (frame && options.rowChrome === "tree") {
    throw new Error(
      "data-view list: `frame` needs the default row chrome — a tree-chrome row is the tree's",
    );
  }
  // The host hands a fresh `setExpanded` closure each render; only a click
  // calls it, so a stable identity keeps it out of the rows' memo key.
  // Every expand-map write the list makes goes through the selection's
  // reveal too, so a disclosure collapsed while it holds the selected row
  // stays collapsed (`useSelectionReveal`).
  const { reveal, record: recordExpanded } = useSelectionReveal(
    props.selectedRowId,
  );
  const setExpanded = useEventCallback(
    (changes: Parameters<DataViewRenderProps<unknown>["setExpanded"]>[0]) => {
      recordExpanded(changes);
      props.setExpanded(changes);
    },
  );
  // The ONE fold row the user opened (its `foldGroupExpandKey`) and the ONE
  // row whose detail is open under `detailExclusive`, or none: single values,
  // so two open fold rows (or details) have no spelling. Kept view state of
  // this place (`props.keep`): a reload or a remount gives them back, closing
  // the place drops them — so a fresh visit opens with every fold row closed.
  const [opened, setOpened] = useKept(listOpened, NOTHING_OPENED, {
    key: props.keep,
  });
  const openFold = opened.fold;
  const setOpenFold = (
    next: string | null | ((cur: string | null) => string | null),
  ): void =>
    setOpened((cur) => ({
      ...cur,
      fold: typeof next === "function" ? next(cur.fold) : next,
    }));
  // Whether a fold row is open: the one opened — or while a member is the
  // selected row, which must be on screen to be seen, unless the user
  // collapsed it under that selection: a press always toggles it.
  const foldOpen = (entry: DataViewRowEntry<unknown>): boolean => {
    const foldGroup = entry.foldGroup;
    if (!foldGroup) return false;
    const expandKey = foldGroupExpandKey(foldGroup.fieldId, foldGroup.valueKey);
    return (
      openFold === expandKey ||
      revealsSelection(reveal, expandKey, entry.children ?? [], (row) =>
        props.rowKey(row, 0),
      )
    );
  };
  // The fold row drawn open, and its anchor for the next render: kept while
  // the same value is open, taken from its row when one opens, dropped once
  // none is (React's "adjusting state while rendering": the frame a row
  // would move in never paints).
  const openFoldEntry = openFoldEntryOf(sections, foldOpen);
  const openGroup = openFoldEntry?.foldGroup ?? null;
  const nextAnchor: FoldAnchor | null =
    openFoldEntry === null || openGroup === null
      ? null
      : foldAnchor !== null && foldAnchor.key === openFoldEntry.key
        ? foldAnchor
        : {
            key: openFoldEntry.key,
            value: openGroup.valueKey,
            row: anchorRowOf(openFoldEntry.row),
          };
  if (nextAnchor !== foldAnchor) setFoldAnchor(nextAnchor);
  // The open value whose own read the list holds (a headed fold only).
  const readValue =
    foldMembersSource === null ? null : (openGroup?.valueKey ?? null);
  // Close fold rows: the opened one if among them, and each under the
  // selection's reveal, so one open because it holds the selected row folds
  // too and stays folded for that selection.
  const closeFolds = (keys: readonly string[]): void => {
    recordExpanded(keys.map((id) => ({ id, expanded: false })));
    setOpenFold((cur) => (cur !== null && keys.includes(cur) ? null : cur));
  };
  // A fold row's press. Opening one replaces the opened one (one bundle open
  // at a time) and folds the one open because it holds the selected row.
  const toggleFold = useEventCallback(
    (entry: DataViewRowEntry<unknown>, open: boolean) => {
      const foldGroup = entry.foldGroup;
      if (!foldGroup) throw new Error("data-view list: not a fold row");
      const key = foldGroupExpandKey(foldGroup.fieldId, foldGroup.valueKey);
      if (open) {
        closeFolds([key]);
        return;
      }
      const others = sections.flatMap((section) =>
        section.entries.flatMap((other) => {
          const g = other.foldGroup;
          return g && other.key !== entry.key && foldOpen(other)
            ? [foldGroupExpandKey(g.fieldId, g.valueKey)]
            : [];
        }),
      );
      recordExpanded([
        { id: key, expanded: true },
        ...others.map((id) => ({ id, expanded: false })),
      ]);
      setOpenFold(key);
    },
  );
  // The list's root: j / k reveal the row stepped to under it
  // (`stepKeys`), and a click away from an open fold row is judged by it.
  const listRoot = useRef<HTMLElement | null>(null);
  // Every fold row drawn open (by the map or the selection): a click away
  // from them closes them (`useFoldDismiss`).
  const openFoldKeys = sections.flatMap((section) =>
    section.entries.flatMap((entry) =>
      entry.foldGroup && foldOpen(entry)
        ? [
            foldGroupExpandKey(
              entry.foldGroup.fieldId,
              entry.foldGroup.valueKey,
            ),
          ]
        : [],
    ),
  );
  useFoldDismiss({
    root: listRoot,
    openKeys: openFoldKeys,
    close: closeFolds,
  });
  // The rows the fold rows stand for (`reportFoldedRows`): an open one's
  // members stay live wherever the list is scrolled (its group draws rows of
  // many pages at its newest member's place, and a page of it released would
  // move or shrink it), and every member drawn away from its place in the
  // read takes no room there.
  const foldedSignature = JSON.stringify(
    foldedRowsOf(
      sections,
      foldOpen,
      props.rows.map((row, i) => props.rowKey(row, i)),
    ),
  );
  const reportFoldedRows = props.reportFoldedRows;
  useEffect(() => {
    reportFoldedRows?.(JSON.parse(foldedSignature) as DataViewFoldedRows);
  }, [reportFoldedRows, foldedSignature]);
  useEffect(
    () => () => reportFoldedRows?.({ held: [], away: [] }),
    [reportFoldedRows],
  );
  // The rows as painted, per section: a `"between"` drop's gap is spelled by
  // the row above it, so the gap between two rows is one target and one line.
  const sequence = useMemo<RowDndSequence<unknown>>(
    () => paintedSequence(sections),
    [sections],
  );
  // The rows drawn as entries of their own, and each open fold row's
  // members: whether the open row and the selection's owner are on screen.
  // A placed entry (a multi-valued group-by) is listed by its record's key
  // too: `openRowId` and a members owner name records.
  const listedRows = new Set(
    sections.flatMap((section) =>
      section.entries.flatMap((e) => [
        e.key,
        ...(e.placement ? [e.placement.rowKey] : []),
        ...(e.foldGroup && foldOpen(e)
          ? (e.children ?? []).map((m) => m.key)
          : []),
      ]),
    ),
  );
  // The ONE row whose detail is open under `detailExclusive` (kept with
  // `openFold`). Without it, each row's detail is its own entry of the
  // view's expand map.
  const openDetail = opened.detail;
  const setOpenDetail = (
    next: string | null | ((cur: string | null) => string | null),
  ): void =>
    setOpened((cur) => ({
      ...cur,
      detail: typeof next === "function" ? next(cur.detail) : next,
    }));
  const detailOpen = (key: string): boolean =>
    detailExclusive ? openDetail === key : props.expanded?.[key] === true;
  // `members`: the open row (one at a time), whose members the list reads
  // (`MembersReader`, mounted below) and holds — its members are the list's
  // selectable rows and its j / k stops while it is open.
  const openMembersEntry =
    members !== undefined && openDetail !== null
      ? findEntry(sections, openDetail)
      : null;
  const [rowMembersRead, setRowMembersRead] = useState<HeldMembersRead | null>(
    null,
  );
  const membersRowKey = members?.rowKey;
  // The members of the last row read, as entries of the list — kept once
  // the row closes, so they fold away with it.
  const heldRowMembers = useMemo(
    () =>
      rowMembersRead === null || membersRowKey === undefined
        ? null
        : {
            key: rowMembersRead.key,
            entries: readEntries(rowMembersRead.read, membersRowKey),
          },
    [rowMembersRead, membersRowKey],
  );
  // A row's members as drawn: its read's, once it answered (`null`: not
  // known yet, or another row's).
  const rowMembersOf = (
    key: string,
  ): readonly DataViewRowEntry<unknown>[] | null =>
    heldRowMembers?.key === key ? heldRowMembers.entries : null;
  // The open row's members, for the selection and the step keys: `undefined`
  // without `members` (every row is a row of its own).
  const openMembersOf =
    members === undefined
      ? undefined
      : (
          entry: DataViewRowEntry<unknown>,
        ): readonly DataViewRowEntry<unknown>[] =>
          entry.key === openMembersEntry?.key
            ? (rowMembersOf(entry.key) ?? NO_ENTRIES)
            : NO_ENTRIES;
  // A headed fold's open value: its members as drawn — its own read's once
  // it answered (`null`: not yet, or another value's; the gathered rows then).
  const foldRowKey = props.rowKey;
  const heldFoldMembers =
    membersRead === null
      ? null
      : {
          key: membersRead.key,
          entries: readEntries(membersRead.read, (row) => foldRowKey(row, 0)),
        };
  // What the list draws now — every entry, attached row, fold row member
  // and aggregate member, and an open headed fold's members from its own
  // read — read ONCE: every copy a fold holds after it left (a row folding
  // out, a section folding away, an open fold row's member) is drawn only
  // through `listed.held`, so it never draws a key the list draws live
  // (report-1797369717-ocsq8d). A drag's preview only moves rows, so the
  // sections as given list the same keys.
  const listed = listedEntries(sections, heldFoldMembers?.entries ?? []);
  const foldMembersOf = (
    entry: DataViewRowEntry<unknown>,
  ): readonly DataViewRowEntry<unknown>[] | null => {
    const g = entry.foldGroup;
    if (!g || foldMembersSource === null || !foldOpen(entry)) return null;
    return heldFoldMembers?.key === g.valueKey ? heldFoldMembers.entries : null;
  };
  // What an entry stands for in the selection and the steps: an open entry's
  // members — a fold row's (its value's own read once it answered, else the
  // rows it gathered), a row with `members`' (the open one's read) — or
  // `null`: a row of its own.
  const entryMembersOf = (
    entry: DataViewRowEntry<unknown>,
  ): readonly DataViewRowEntry<unknown>[] | null =>
    entry.foldGroup
      ? (foldMembersOf(entry) ?? entry.children ?? NO_ENTRIES)
      : openMembersOf !== undefined
        ? openMembersOf(entry)
        : null;
  // One row's detail toggle. Exclusive: opening it replaces the open one.
  const toggleDetail = useEventCallback((key: string, open: boolean) => {
    if (detailExclusive) {
      setOpenDetail((cur) => (open ? (cur === key ? null : cur) : key));
      return;
    }
    setExpanded([{ id: key, expanded: !open }]);
  });
  // A detail's "next" (`ListDetailControls.openNext`): close this row's
  // detail, open the next drawn row's (exclusive: every other one closed in
  // the same write), and reveal it — a windowed section through its
  // `revealKey`, a mounted row once the fold has laid it out.
  const [detailRevealKey, setDetailRevealKey] = useState<string | null>(null);
  const openNextDetail = useEventCallback(
    (
      key: string,
      rank: ((row: unknown) => number | null) | undefined,
    ): string | null => {
      const order = stepOrder(sections, props.collapsedSections, foldOpen);
      const next = nextDetailEntry(order, key, rank);
      if (next === undefined) return null;
      if (detailExclusive) setOpenDetail(next.key);
      else
        setExpanded([
          { id: key, expanded: false },
          { id: next.key, expanded: true },
        ]);
      setDetailRevealKey(next.key);
      requestAnimationFrame(() => {
        revealElement(
          listRoot.current?.querySelector(
            `[data-row-key="${CSS.escape(next.key)}"]`,
          ),
          { block: "nearest", scope: "nearest" },
        );
      });
      return next.key;
    },
  );
  // `openRowId`: the row a move into the list asked to show — opened and
  // revealed once it is drawn, again each time the id changes (never twice
  // for one id, so closing it keeps it closed).
  const openRowId = options.openRowId;
  if (openRowId !== undefined && !opens) {
    throw new Error(
      "data-view list: `openRowId` needs a `detail` or `members` to open",
    );
  }
  const openRowShown = useRef<string | undefined>(undefined);
  const openRowDrawn = openRowId !== undefined && listedRows.has(openRowId);
  const showOpenRow = useEventCallback((asked: string) => {
    // A record asked for (`openRowId`, a members owner) opens at its first
    // placement when its rows are placed (a multi-valued group-by).
    const key =
      sections
        .flatMap((section) => section.entries)
        .find((e) => e.placement?.rowKey === asked)?.key ?? asked;
    if (detailExclusive) setOpenDetail(key);
    else setExpanded([{ id: key, expanded: true }]);
    setDetailRevealKey(key);
    requestAnimationFrame(() => {
      revealElement(
        listRoot.current?.querySelector(`[data-row-key="${CSS.escape(key)}"]`),
        { block: "start", scope: "nearest" },
      );
    });
  });
  useEffect(() => {
    if (openRowId === undefined) {
      openRowShown.current = undefined;
      return;
    }
    if (!openRowDrawn || openRowShown.current === openRowId) return;
    openRowShown.current = openRowId;
    showOpenRow(openRowId);
  }, [openRowId, openRowDrawn, showOpenRow]);
  // `members.selectedOwner`: the row holding the selected member opens and
  // is revealed once per selection — never twice, so the user closing it
  // keeps it closed (a fold row holding the selected row does the same).
  const selectedOwner = members?.selectedOwner;
  const selectedRowId = props.selectedRowId;
  const ownerDrawn =
    selectedOwner !== undefined && listedRows.has(selectedOwner);
  const ownerShownFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (selectedRowId === undefined || selectedOwner === undefined) return;
    if (!ownerDrawn || ownerShownFor.current === selectedRowId) return;
    ownerShownFor.current = selectedRowId;
    if (openDetail !== selectedOwner) showOpenRow(selectedOwner);
  }, [selectedRowId, selectedOwner, ownerDrawn, openDetail, showOpenRow]);
  const stepRevealKey = useStepKeys({
    root: listRoot,
    enabled: options.stepKeys !== undefined && options.stepKeys !== false,
    stepper: typeof options.stepKeys === "object" ? options.stepKeys : null,
    sections,
    collapsedSections: props.collapsedSections,
    foldOpen,
    selectedRowId: props.selectedRowId,
    rowActivation,
    foldMembersOf,
    ...(members !== undefined && openMembersOf !== undefined
      ? {
          members: {
            of: openMembersOf,
            activation: members.rowActivation,
          },
        }
      : {}),
  });
  // Rows and each section's empty space as native drop targets. A list row is
  // no native drag source: its drag is the manual order's reorder.
  const dnd = useRowDnd<unknown>({
    rowDrag: undefined,
    rowDrop: props.rowDrop as ViewRowDropConfig<unknown> | undefined,
    dragRows: () => [],
    // A drop in a gap inserts there in the manual order, when one is active.
    order: manualOrder,
    sequence,
  });

  // The linked hover: a store the host holds for its life, so the row
  // config keeps its identity across hovers.
  const hover = props.rowHover ?? null;
  // Checkbox multi-select: a box on every row, the bar over the list.
  const selection = props.selection;
  const selectable = selection != null;
  // The provider's order: the rows as painted (attached rows under their
  // parent), so a range runs down the screen and a row leaving the window
  // leaves the selection.
  // With `members`, the open row's members (the rows themselves are not
  // selectable).
  // An open entry stands for its members (`entryMembersOf`): a fold row's,
  // a row with `members`' — the open one's (the rows themselves are not
  // selectable). Kept by its keys, so it changes only when they do.
  const hasMembers = members !== undefined;
  const selectableSignature = selectable
    ? paintedKeys(sections, entryMembersOf).join("\u0000")
    : "";
  const selectableKeys =
    selectableSignature === "" ? NO_KEYS : selectableSignature.split("\u0000");
  // The row's terms, split once per schema: the title, the subtitle run and
  // the trailing slots.
  const terms = useMemo(() => {
    const { slots } = layout;
    const titleField = slots.title[0];
    const subtitleFields = [...slots.line2];
    const trailingFields = [...slots.trail, ...slots.edge];
    return {
      titleField,
      afterTitleFields: [...slots.afterTitle],
      subtitleFields,
      trailingFields,
      trailingTimeInk: trailingFields.map((f) =>
        wearsTimeInk(f, trailingSlotOf(slots, f), placement),
      ),
      // What gives way first when the row is narrow — the table's column
      // drop order, so a field yields before the same fields in both.
      trailingDropOrders: trailingFields.map((f) =>
        dropOrderOf(f, trailingSlotOf(slots, f), placement),
      ),
      // What the view's presentation may elide: the row's terms, never its
      // title, its marks or its lead (the row's identity).
      elisionFields: [...subtitleFields, ...trailingFields],
    };
  }, [layout, placement]);
  // A row is two lines when its placement puts anything on line 2 (prose, an
  // identifier under a record's title), one otherwise; a surface may only
  // flatten it (`ListViewOptions.lines: 1`) — never ask for a second line
  // with nothing on it.
  const lines: 1 | 2 =
    options.lines === 1 || terms.subtitleFields.length === 0 ? 1 : 2;
  // A stacked row's trailing fields: one column of lines (the default), or
  // the one-line row's aligned slots beside the stacked cell (`"slots"`).
  const trailingColumn = lines === 2 && options.stackedTrailing !== "slots";
  // The trailing slots' shared widths, as CSS variables on the list root.
  const {
    rootRef: slotRootRef,
    slotRef,
    cellRef: trailingCellRef,
    shown: trailingShown,
  } = useSlotWidths(
    terms.trailingFields.map((f) => f.id).join("\u0000"),
    terms.trailingFields.length,
    { dropOrders: terms.trailingDropOrders, stacked: trailingColumn },
  );
  // The list's root: the slot widths' variables, and where a step finds its row.
  const rootRef = useCallback<RefCallback<HTMLElement>>(
    (el) => {
      listRoot.current = el;
      slotRootRef(el);
    },
    [slotRootRef],
  );
  const trailingSlots = useMemo(
    () =>
      terms.trailingFields.map((f, i) => ({
        ref: slotRef(i),
        chip: isChipField(f),
        timeInk: terms.trailingTimeInk[i]!,
        shown: trailingShown[i] ?? true,
      })),
    [terms, slotRef, isChipField, trailingShown],
  );
  // Whether any entry holds attached rows: only then do the rows lead with a
  // disclosure — a column variant reserves its box on EVERY row, which a list
  // with nothing to fold would pay for nothing.
  // A fold row's members are no attached rows — it draws its own
  // disclosure — but a member may carry attached rows of its own.
  const anyAttached = sections.some((s) =>
    s.entries.some((e) =>
      e.foldGroup
        ? (e.children ?? []).some((m) => (m.children?.length ?? 0) > 0)
        : (e.children?.length ?? 0) > 0,
    ),
  );
  const config = useMemo<ListRowConfig>(() => {
    const { leadingField, thumbnail } = layout;
    const { titleField, afterTitleFields, subtitleFields, trailingFields } =
      terms;
    return {
      leadingField,
      thumbnail,
      primary,
      titleField,
      afterTitleFields,
      subtitleFields,
      trailingFields,
      trailingSlots,
      trailingCellRef,
      // Which terms of the row's run are chips. Resolved once per schema, so a
      // long list pays one lookup per field.
      titleIsChip: titleField != null && isChipField(titleField),
      subtitleIsChip: subtitleFields.map((f) => isChipField(f)),
      resolveCell,
      resolveEditor,
      lines,
      trailingColumn,
      rowSize,
      rowChrome,
      renderRow,
      fieldById: new Map(fields.map((f) => [f.id, f])),
      bodyControls,
      renderLeading,
      actionsAtRest,
      leadAlign,
      labelClassName,
      detail,
      opens,
      detailOnActivate,
      openTint,
      openNextDetail,
      toggleDetail,
      // The section frame is the section's box, drawn around its rows.
      frame: frame === "section" ? undefined : frame,
      // A row that IS its detail's disclosure draws no glyph for it.
      disclosure: anyAttached
        ? "attach"
        : opens && !detailOnActivate
          ? "detail"
          : null,
      disclosureVariant,
      rowActivation,
      rowTone,
      revealed,
      setExpanded,
      dnd,
      hover,
      // With `members` a row is no row to select: its members are.
      selectable: selectable && !hasMembers,
    };
  }, [
    anyAttached,
    opens,
    hasMembers,
    disclosureVariant,
    layout,
    terms,
    trailingSlots,
    trailingCellRef,
    primary,
    isChipField,
    resolveCell,
    resolveEditor,
    lines,
    trailingColumn,
    rowSize,
    rowChrome,
    renderRow,
    fields,
    bodyControls,
    renderLeading,
    actionsAtRest,
    leadAlign,
    labelClassName,
    detail,
    detailOnActivate,
    openTint,
    openNextDetail,
    toggleDetail,
    frame,
    rowActivation,
    rowTone,
    revealed,
    setExpanded,
    dnd,
    hover,
    selectable,
  ]);

  // How a row's members draw (`members`): their own body, glyph, actions,
  // activation and fields — rows of another collection, so none of the
  // view's fields (a `rowRead` one's cell reads the open row's members,
  // `RowReadsFor` below).
  const { cluster: memberCluster } = useItemActionZones(members?.itemActions, {
    hasPersistentSlot: false,
    hasPrimarySlot: false,
    editFields: NO_EDIT_FIELDS,
  });
  const memberRenderRow = members?.renderRow;
  const memberRenderLeading = members?.renderLeading;
  const memberLeadAlign = members?.leadAlign ?? "center";
  const memberBodyControls = members?.bodyControls === true;
  // The members' activation, sealed for a focus stop as the host seals the
  // rows' (`DataViewRenderProps.rowActivation`): a member is a stop of the
  // DataView's focus group, drawn through `useDataViewRowStop`.
  const memberRowActivation = members?.rowActivation;
  const memberActivation =
    memberRowActivation === undefined
      ? undefined
      : (member: unknown): StopActivation | undefined => {
          const activation = memberRowActivation(member);
          return activation === undefined
            ? undefined
            : stopActivation(activation);
        };
  const memberFieldsDeclared = members?.fields as
    readonly FieldDef<unknown>[] | undefined;
  const memberFieldById =
    memberFieldsDeclared === undefined
      ? NO_FIELDS
      : new Map(withRowReadCells(memberFieldsDeclared).map((f) => [f.id, f]));
  const memberConfig: ListRowConfig | null =
    memberRenderRow === undefined
      ? null
      : {
          leadingField: undefined,
          thumbnail: null,
          primary: null,
          titleField: undefined,
          afterTitleFields: [],
          subtitleFields: [],
          trailingFields: [],
          trailingSlots: [],
          trailingCellRef,
          titleIsChip: false,
          subtitleIsChip: [],
          resolveCell,
          resolveEditor,
          lines: 1,
          trailingColumn: false,
          rowSize,
          rowChrome: undefined,
          renderRow: memberRenderRow as ListRowConfig["renderRow"],
          fieldById: memberFieldById,
          bodyControls: memberBodyControls,
          renderLeading: memberRenderLeading,
          actionsAtRest: false,
          leadAlign: memberLeadAlign,
          labelClassName: undefined,
          detail: undefined,
          opens: false,
          detailOnActivate: false,
          openTint: false,
          openNextDetail,
          toggleDetail,
          frame: undefined,
          disclosure: null,
          disclosureVariant: undefined,
          rowActivation: memberActivation,
          rowTone: undefined,
          revealed: memberCluster.revealed,
          setExpanded,
          dnd: null,
          hover: null,
          selectable,
        };

  // The rank-reorder host's item list (id + rank + group); the provider keys
  // its sortable context on the ids and groups, not on this array's identity.
  const getRank = manualOrder?.getRank;
  const manualItems = useMemo(
    () => (getRank ? manualOrderItems(sections, getRank) : NO_ITEMS),
    [sections, getRank],
  );
  // The drop handlers only run at drop time; stable identities keep the
  // provider (and so every sortable row) from re-rendering on their account.
  const onMove = useEventCallback(
    (
      id: string,
      dest: { rank: Rank; targetId: string; zone: "before" | "after" },
    ) =>
      manualOrder?.onMove(id, {
        rank: dest.rank,
        targetId: dest.targetId,
        zone: dest.zone,
      }),
  );
  const onReseat = useEventCallback((id: string, dest: RankReseatDest) =>
    manualOrder?.onReseat?.(id, {
      groupKey: dest.group,
      ...(dest.targetId === undefined
        ? {}
        : { targetId: dest.targetId, zone: dest.zone }),
    }),
  );
  const reseatNew = manualOrder?.onReseatNew;
  const onReseatNew = useEventCallback((id: string) =>
    manualOrder?.onReseatNew?.onDrop(id),
  );
  // The editable sections, in display order: the blocks a header drag
  // reorders (the others stay put).
  const editableKeys = groupEdit
    ? sections.flatMap((section) =>
        section.key !== null && groupEdit.editable(section.key)
          ? [section.key]
          : [],
      )
    : [];
  const editableKeysKey = JSON.stringify(editableKeys);
  const onGroupMove = useEventCallback(
    (key: string, dest: { targetKey: string; zone: "before" | "after" }) =>
      groupEdit?.onMove(key, dest),
  );
  // Dragging a section writes the groups' own order: in another one
  // (alphabetical, by number) the drop would not show, so nothing drags.
  const groupsSorted = props.state.groupBy?.sort !== undefined;
  const hasGroupEdit = groupEdit != null && !groupsSorted;
  const sortableGroups = useMemo<RankSortableGroups | undefined>(
    () =>
      hasGroupEdit
        ? {
            keys: JSON.parse(editableKeysKey) as string[],
            onMove: onGroupMove,
          }
        : undefined,
    // `groupEdit` only for its presence: its handlers are read at drop time.
    [hasGroupEdit, editableKeysKey, onGroupMove],
  );

  // The host owns the loading→empty precedence: it renders the skeleton and
  // skips this view while loading, so an empty section set always means empty.
  const totalCount = sections.reduce((sum, s) => sum + s.count.n, 0);
  if (totalCount === 0) {
    return (
      <DropBackground dnd={dnd} group={null} firstKey={null} lastKey={null}>
        <Center axis="both" className="py-xl">
          <Text as="div" variant="body" className="text-muted-foreground">
            {props.emptyState}
          </Text>
        </Center>
      </DropBackground>
    );
  }

  // One entry's element, shared by both branches. Every prop is either the
  // shared `config` or a per-row value that keeps its identity while the row is
  // unchanged — never a closure minted here.
  // Whether an entry's attached rows are drawn (the expand map, the source's
  // default, the selected row).
  const rowKeyOf = props.rowKey;
  const childrenOpen = (entry: DataViewRowEntry<unknown>): boolean =>
    attach != null &&
    attachedChildrenOpen(entry, {
      attach,
      expanded: props.expanded,
      reveal,
      rowKey: (row) => rowKeyOf(row, 0),
    });
  // What is beneath an entry and whether it is open onto it, for its place
  // (`DrawnPlaces`): nothing for a fold row open onto the surface's own body.
  const drawnBeneath = (entry: DataViewRowEntry<unknown>) => {
    const { foldGroup } = entry;
    const entries =
      foldGroup &&
      foldOpen(entry) &&
      foldBy?.renderOpen?.(foldGroup)?.members === false
        ? NO_ENTRIES
        : (entryMembersOf(entry) ?? entry.children ?? NO_ENTRIES);
    const open = foldGroup
      ? foldOpen(entry)
      : openMembersOf !== undefined || childrenOpen(entry);
    return { entries, open };
  };
  // An entry at its one place (`DrawnPlaces`, around the body): a copy of it a
  // fold still holds from where it was draws nothing.
  const drawnAt = (
    entry: DataViewRowEntry<unknown>,
    group: string | null,
    under: string | null,
    node: ReactNode,
  ): ReactNode => (
    <DrawnAt key={entry.key} rowKey={entry.key} section={group} under={under}>
      {node}
    </DrawnAt>
  );
  const renderEntry = (
    entry: DataViewRowEntry<unknown>,
    group: string | null,
    attached = false,
  ): ReactNode => {
    const foldGroup = entry.foldGroup;
    if (foldGroup) {
      const open = foldOpen(entry);
      return (
        <FoldRow
          key={entry.key}
          entry={entry}
          group={foldGroup}
          open={open}
          onToggle={() => toggleFold(entry, open)}
          foldBy={foldBy}
          // The newest member's trailing fields, in the aligned slots: when
          // the value last had a row (a feed's time).
          trailing={
            config.trailingFields.length > 0
              ? renderTrailing(config, entry.row, undefined)
              : null
          }
          size={rowSize}
          // Its glyph where the rows draw theirs: in the `lead` cell when
          // their glyph shares it with a selection box, else the `icon`.
          leadForm={
            config.selectable &&
            config.renderLeading != null &&
            !config.disclosure
              ? "lead"
              : "icon"
          }
          leadAlign={config.leadAlign}
          framed={frame === "section"}
          query={foldQuery}
          listed={listed}
          renderMember={(member) =>
            drawnAt(member, group, entry.key, renderEntry(member, group, true))
          }
          membersRead={
            open && membersRead?.key === foldGroup.valueKey
              ? membersRead.read
              : null
          }
          rowKey={rowKeyOf}
        />
      );
    }
    if (members !== undefined && memberConfig !== null)
      return renderMembersEntry(entry, group, attached, memberConfig);
    const open = childrenOpen(entry);
    const node = (
      <ListEntry
        key={entry.key}
        config={config}
        row={entry.row}
        rowKey={entry.key}
        recordKey={entryRowKey(entry)}
        aggregateCount={entry.aggregateCount}
        selected={entryRowKey(entry) === props.selectedRowId}
        hasChildren={props.hasChildren?.(entryRowKey(entry)) ?? false}
        open={detail ? detailOpen(entry.key) : false}
        childCount={entry.children?.length ?? 0}
        childrenOpen={open}
        attached={attached}
        rank={manualOrder && !attached ? manualOrder.getRank(entry.row) : null}
        group={group}
      />
    );
    if (!entry.children) return node;
    // The attached rows are the entry's siblings, indented under it — outside
    // its drag wrapper, so dragging the parent never drags them, and outside
    // the section's rank order, so they are never drop targets.
    return (
      <Stack key={entry.key} gap="none">
        {node}
        <FoldMotion open={open}>
          <Inset l="lg">
            <Stack gap="none">
              {entry.children.map((child) =>
                drawnAt(
                  child,
                  group,
                  entry.key,
                  renderEntry(child, group, true),
                ),
              )}
            </Stack>
          </Inset>
        </FoldMotion>
      </Stack>
    );
  };

  // A row with members (`members`): the row, and — open — its body and its
  // members under it, each member a real entry of the list (selectable,
  // stepped to), drawn through the one members path a fold row draws its
  // own through (`EntryMembers`). The row pins while open, as a detail's.
  const renderMembersEntry = (
    entry: DataViewRowEntry<unknown>,
    group: string | null,
    attached: boolean,
    memberRow: ListRowConfig,
  ): ReactNode => {
    if (members === undefined) throw new Error("data-view list: no members");
    const open = detailOpen(entry.key);
    const drawnMembers = rowMembersOf(entry.key);
    const read = rowMembersRead?.key === entry.key ? rowMembersRead.read : null;
    return (
      <Stack
        key={entry.key}
        gap="none"
        className={
          openTint && open
            ? "rounded-md bg-primary/7 transition-colors"
            : undefined
        }
      >
        <PinnedFold
          open={open}
          pin={OPEN_ROW_PIN}
          head={
            <ListEntry
              config={config}
              row={entry.row}
              rowKey={entry.key}
              recordKey={entryRowKey(entry)}
              aggregateCount={entry.aggregateCount}
              selected={entryRowKey(entry) === props.selectedRowId}
              hasChildren={props.hasChildren?.(entryRowKey(entry)) ?? false}
              open={open}
              childCount={0}
              childrenOpen={false}
              attached={attached}
              rank={
                manualOrder && !attached ? manualOrder.getRank(entry.row) : null
              }
              group={group}
            />
          }
        >
          <RowReadsFor
            fields={memberFieldsDeclared ?? NO_EDIT_FIELDS}
            rows={drawnMembers ?? NO_ENTRIES}
            rowKey={members.rowKey}
          >
            <EntryMembers
              open={open}
              body={members.body?.(entry.row)}
              members={drawnMembers ?? NO_ENTRIES}
              loading={open && (read === null || read.status === "loading")}
              read={read}
              label="its members"
              size={rowSize}
              query={foldQuery}
              listed={listed}
              renderMember={(member) =>
                drawnAt(
                  member,
                  group,
                  entry.key,
                  <ListEntry
                    config={memberRow}
                    row={member.row}
                    rowKey={member.key}
                    recordKey={member.key}
                    aggregateCount={undefined}
                    selected={member.key === props.selectedRowId}
                    hasChildren={false}
                    open={false}
                    childCount={0}
                    childrenOpen={false}
                    attached
                    rank={null}
                    group={group}
                  />,
                )
              }
            />
          </RowReadsFor>
        </PinnedFold>
      </Stack>
    );
  };

  // Window the render once a section is long enough to matter; otherwise keep the
  // plain `.map`. VirtualRows discovers the scroll ancestor itself. Manual order
  // composes with windowing: `activeId` (from the RankReorderProvider render-prop)
  // pins the drag source so it stays mounted when it scrolls out of the window —
  // it renders at its true measured offset, so it is invisible and harmless —
  // and raises its wrapper so the dragged row paints over the rows it crosses.
  // Both dimensions of the row's height: its text density, and whether the
  // subtitle is a second line. `VirtualRows` measures every mounted row anyway,
  // so this only has to be close enough that the scrollbar doesn't jump — but a
  // single-line row is roughly a caption-line shorter than the stacked one it
  // replaced, and keeping the old estimate would size the sizer ~35% long.
  // A thumbnail row is as tall as its thumbnail (`--cover-thumb-h`, 34 px by
  // default) plus the row's padding, whatever its text density.
  const estimateSize =
    config.thumbnail !== null
      ? 46
      : lines === 2
        ? rowSize === "sm"
          ? 36
          : 44
        : rowSize === "sm"
          ? 28
          : 32;
  // `frame: "section"`: the section's rows read as one raised card, each
  // entry a piece of it (painted on the entry's own box, so a windowed
  // section — rows positioned one by one — draws the same): the first rounds
  // the card's top, the last its bottom, a hairline above every piece but the
  // first. An open fold row lifts out of the card (`fold-lift.ts`) and the
  // pieces either side of it round the corners it leaves. Each piece clips
  // to its corners (a row's hover and selection fill keep them).
  //
  // The place is read from the rows as DRAWN (`drawn`, `index`), never from
  // the section's entries: a row folding out of the list (Done on a bundle
  // and its members) is still drawn while it folds, and is in no entry list.
  const framedEntry = (
    entry: DataViewRowEntry<unknown>,
    group: string | null,
    index: number,
    drawn: readonly DataViewRowEntry<unknown>[],
  ): ReactNode => {
    if (frame !== "section") return renderEntry(entry, group);
    const place = sectionPiece(drawn, index);
    const lifted = place.open;
    const roundTop = place.first || place.afterOpen || lifted;
    const roundBottom = place.last || place.beforeOpen || lifted;
    // Always the same wrapper — only its paint follows its place — so a row
    // becoming the first (new mail on top) or a neighbour opening never
    // remounts it.
    return (
      <Surface
        key={entry.key}
        level="raised"
        style={foldLiftStyle(lifted)}
        className={cn(
          // Clipped without a scroll container of its own, so an open row
          // inside (a fold row, a detail's row) pins to the list's scroller.
          clipClasses({ axis: "both", fill: false, stickyThrough: true }),
          // The card's edge is the theme's (`sectionCardBorder`).
          "border-section-card-border",
          foldLiftClass(lifted),
          !roundTop && "rounded-t-none border-t-border/60",
          !roundBottom && "rounded-b-none border-b-0",
        )}
      >
        {renderEntry(entry, group)}
      </Surface>
    );
  };
  // The place of `drawn[index]` in its section's card, for `framedEntry`.
  const sectionPiece = (
    drawn: readonly DataViewRowEntry<unknown>[],
    index: number,
  ): SectionPiece => {
    const before = drawn[index - 1];
    const after = drawn[index + 1];
    return {
      first: index === 0,
      last: index === drawn.length - 1,
      open: foldOpen(drawn[index]!),
      afterOpen: before !== undefined && foldOpen(before),
      beforeOpen: after !== undefined && foldOpen(after),
    };
  };
  // The focus stops an entry draws, in the order drawn: the row (when it
  // activates — `entryActivates`, the rule its `useDataViewRowStop` follows),
  // then its open attached rows; a fold row, then — open onto its members —
  // each member as a row of its own; a row with `members`, then — open —
  // each of its members that activates (`memberConfig`). A section's
  // sequence lists them all, so the arrows reach a row its window has not
  // mounted, and its window reveals the entry that draws one
  // (`VirtualRows.focusKeys`).
  const focusKeysOf = (entry: DataViewRowEntry<unknown>): string[] => {
    const foldGroup = entry.foldGroup;
    if (foldGroup) {
      if (!foldOpen(entry)) return [entry.key];
      // Open onto the surface's own body alone: not the list's rows.
      if (foldBy?.renderOpen?.(foldGroup)?.members === false)
        return [entry.key];
      return [
        entry.key,
        ...(foldMembersOf(entry) ?? entry.children ?? NO_ENTRIES).flatMap(
          focusKeysOf,
        ),
      ];
    }
    const own = entryActivates(config, entry.row) ? [entry.key] : [];
    if (openMembersOf !== undefined) {
      if (memberConfig === null) return own;
      return [
        ...own,
        ...openMembersOf(entry).flatMap((m) =>
          entryActivates(memberConfig, m.row) ? [m.key] : [],
        ),
      ];
    }
    if (!entry.children || !childrenOpen(entry)) return own;
    return [...own, ...entry.children.flatMap(focusKeysOf)];
  };
  // Whether the surface windows: on every row it holds, across its sections.
  const surfaceWindowed = windowsSurface(sections, VIRTUALIZE_THRESHOLD);
  // One section's body: its rows — windowed past the threshold, else a plain
  // `.map` — inside the section's `SectionBody` band, which pays the owed inset and
  // ends in the fold line, so the line's caption sits on the rows' own column.
  const renderSection = (
    section: DataViewSection<unknown>,
    activeId: string | null,
    // What the body lists, across sections: a row moving to another
    // section is not leaving the view, and a held row draws nothing of it.
    listed: ListedEntries,
  ): ReactNode => {
    const { entries, key: group } = section;
    const windowed = surfaceWindowed;
    return (
      <DropBackground
        dnd={dnd}
        group={group}
        firstKey={entries[0]?.key ?? null}
        lastKey={entries.at(-1)?.key ?? null}
      >
        <SectionBody
          section={section}
          foldLines={props.foldLines}
          // Tree-chrome rows keep the tree view's rhythm: no band padding, the
          // rows sit flush under the header like a tree's do. The padding never
          // depends on `windowed`: a read growing past the threshold would drop
          // it, and every row on screen would jump by it (`VirtualRows` measures
          // its own offset inside the band, so it needs no special case).
          className={
            options.rowChrome === "tree"
              ? undefined
              : // The top gap is the theme's (density `sectionBodyPadTop`,
                // default the `sm` step of the bottom one) — except under a
                // group header, which reads as a caption over its rows: the
                // body starts right under it, the header row's own padding the
                // only gap.
                cn("pt-section-body pb-sm", group !== null && "pt-none")
          }
        >
          {/* The section's rows as one run of the DataView's focus walk. */}
          <SectionStops keys={entries.flatMap(focusKeysOf)} />
          {/* A section whose rows are all folded draws no rows — its header and
            fold line say everything. A section holding no row at all (an
            `alwaysGroup` option) draws an empty band: the place a row is
            dropped into it. */}
          {entries.length === 0 ? (
            group !== null &&
            section.count.n === 0 &&
            section.fold === undefined &&
            section.paging === undefined ? (
              <EmptySectionBand group={group} />
            ) : null
          ) : windowed ? (
            <VirtualRows<DataViewRowEntry<unknown>>
              items={entries}
              estimateSize={estimateSize}
              getKey={(entry) => entry.key}
              keepMounted={activeId ? [activeId] : undefined}
              raisedKey={activeId ?? undefined}
              // A j / k step onto a row the window has not mounted.
              revealKey={stepRevealKey ?? detailRevealKey}
              query={foldQuery}
              unlisted={listed.held}
              focusKeys={focusKeysOf}
            >
              {(entry, index, drawn) =>
                drawnAt(
                  entry,
                  group,
                  null,
                  framedEntry(entry, group, index, drawn),
                )
              }
            </VirtualRows>
          ) : (
            // A section's rows below the windowing threshold: a plain
            // column, folding as the windowed one does (`VirtualRows` runs
            // the same `useRowFold`) — a row that leaves the list under the
            // same `query` folds out and the rows below slide up.
            <RowFoldColumn
              items={entries}
              getKey={entryKey}
              openKeys={undefined}
              query={foldQuery}
              unlisted={listed.held}
              gap="none"
            >
              {(entry, { index, drawn }) =>
                drawnAt(
                  entry,
                  group,
                  null,
                  framedEntry(entry, group, index, drawn),
                )
              }
            </RowFoldColumn>
          )}
        </SectionBody>
      </DropBackground>
    );
  };

  const renderBody = (
    activeId: string | null,
    preview: RankDragPreview | null,
  ): ReactNode => {
    // A row dragged into another section is laid out there (the provider's
    // preview), so that section's rows slide around it.
    const shown =
      preview === null
        ? sections
        : applySectionMove(sections, {
            id: preview.id,
            dest: {
              groupKey: preview.group,
              ...(preview.targetId === undefined
                ? {}
                : { targetId: preview.targetId, zone: preview.zone }),
            },
          });
    // Ungrouped: the single implicit section renders headerless.
    const body =
      shown.length === 1 && shown[0]!.key === null ? (
        renderSection(shown[0]!, activeId, listed)
      ) : (
        // Grouped: the shared pinned/stacking group-header chrome. GroupedSections
        // pays the owed inset too, so header and body sit on one text edge.
        <GroupedSections
          sections={shown}
          collapsedSections={props.collapsedSections}
          selectedRowId={props.selectedRowId}
          setSectionCollapsed={props.setSectionCollapsed}
          headerActions={props.headerActions}
          sectionSummary={props.sectionSummary}
          groupEdit={groupEdit}
          // A section that only leaves (a day's Done all) folds out like a
          // leaving row — on the rows' own query. Not while a drag lays the
          // sections out: a preview reshaping them is no departure.
          query={activeId === null && preview === null ? foldQuery : undefined}
          // The section the dragged row is laid out in (after the preview):
          // its body is lifted over the pinned headers for the drag.
          draggedSection={
            activeId === null
              ? null
              : (shown.find((section) =>
                  section.entries.some((entry) => entry.key === activeId),
                )?.key ?? null)
          }
        >
          {(section) => renderSection(section, activeId, listed)}
        </GroupedSections>
      );
    return (
      <DrawnPlaces
        sections={shown}
        collapsed={props.collapsedSections}
        beneath={drawnBeneath}
      >
        {body}
      </DrawnPlaces>
    );
  };

  // Every row's cells present quiet and leave out the value most rows share
  // (`FieldPresentationProvider` — never the title or the leading visual); the
  // root carries the trailing slots' widths as CSS variables. `display:
  // contents`: the root draws no box, so the sticky group headers and the
  // bands sit exactly where they did.
  const firstRow = sections.find((s) => s.entries.length > 0)?.entries[0]?.row;
  const wrap = (body: ReactNode): ReactNode => (
    <FieldPresentationProvider
      rows={props.rows}
      fields={terms.elisionFields}
      rowsComplete={props.rowsComplete}
    >
      <div ref={rootRef} className="contents">
        {options.columnCaptions === true && options.rowChrome !== "tree" ? (
          <ListCaptions config={config} firstRow={firstRow} />
        ) : null}
        {selection ? (
          <ListSelection
            selection={selection}
            orderedIds={selectableKeys}
            root={listRoot}
          >
            {body}
          </ListSelection>
        ) : (
          body
        )}
        {reseatNew ? <NewGroupSlot label={reseatNew.label} /> : null}
        {foldMembersSource !== null && readValue !== null ? (
          <MembersReader
            read={{
              collection: foldMembersSource.collection,
              ...foldMembersSource.query(readValue),
            }}
            readKey={readValue}
            onRead={setMembersRead}
          />
        ) : null}
        {members !== undefined && openMembersEntry !== null ? (
          <MembersReader
            read={members.read(openMembersEntry.row)}
            readKey={openMembersEntry.key}
            onRead={setRowMembersRead}
          />
        ) : null}
      </div>
    </FieldPresentationProvider>
  );

  // Manual order: wrap the rendered sections in a single sortable rank-reorder
  // host covering every section. In-section drags reorder; a drop into ANOTHER
  // section is a group write plus a reorder, so it is offered only when the
  // config supplies `onReseat` — otherwise the primitive limits the drag to its
  // own section.
  //
  // A cross-section drag slides: the row is laid out in the section it is
  // dragged into (`renderBody`'s preview). Editable section headers
  // (`groupEdit`) drag whole sections under the same host.
  if (manualOrder || sortableGroups) {
    // Any windowed section ⇒ rows mount/unmount mid-drag as autoscroll runs, so
    // the shell must re-measure droppables every frame.
    const anyWindowed = surfaceWindowed;
    return (
      <RankReorderProvider
        items={manualItems}
        measuringAlways={anyWindowed}
        onMove={onMove}
        onReseat={hasReseat ? onReseat : undefined}
        reseatInto={manualOrder?.reseatInto}
        slideAcrossGroups
        onReseatNew={reseatNew ? onReseatNew : undefined}
        groups={sortableGroups}
      >
        {(activeId, preview) => wrap(renderBody(activeId, preview))}
      </RankReorderProvider>
    );
  }
  return wrap(renderBody(null, null));
}

/**
 * The band a section holding no row draws under its header: quiet text, and —
 * under a manual order that moves rows across sections — the "into this
 * section" drop target, lit while a row is over it.
 */
function EmptySectionBand({ group }: { group: string }): ReactNode {
  const { canReseat } = useRankDragState();
  return canReseat ? (
    <DroppableEmptyBand group={group} />
  ) : (
    <EmptyBandText over={false} />
  );
}

function DroppableEmptyBand({ group }: { group: string }): ReactNode {
  // The band stands where the section's rows would: a row dragged onto it is
  // laid out in the section (`preview`).
  const { ref, isOver } = useRankGroupDropTarget(group, { preview: true });
  return (
    <Ringed
      ref={ref}
      data-group-drop={group}
      className={cn("rounded-md", isOver && DROP_TARGET_WASH)}
      ring={isOver ? DROP_RING : null}
    >
      <EmptyBandText over={isOver} />
    </Ringed>
  );
}

function EmptyBandText({ over }: { over: boolean }): ReactNode {
  return (
    <Inset x="sm" y="xs">
      <Text
        as="div"
        variant="caption"
        className={over ? "text-foreground" : "text-faint-foreground"}
      >
        {over ? "Drop here" : "Empty"}
      </Text>
    </Inset>
  );
}

/** The new-section target's place: mounted only while a row drag is in
 *  flight under a provider taking `onReseatNew`. */
function NewGroupSlot({ label }: { label: string }): ReactNode {
  const { activeKind, canReseatNew } = useRankDragState();
  if (activeKind !== "row" || !canReseatNew) return null;
  return <NewGroupTarget label={label} />;
}

/**
 * "+ New section" floating over the bottom of the scroller while a row is
 * dragged: a zero-height anchor pinned to the scroll edge (`Sticky
 * edge="bottom"`) holding the card above it, so it takes no layout space — the
 * rows never move for it. Behind the card a fade of the scroller's own colour
 * (`--chrome-mask`) washes the rows out toward the bottom, so the card reads
 * as standing over the list rather than over a row. The card is a raised
 * surface with a dashed border at rest; with the row over it, a solid primary
 * border on a primary wash, slightly enlarged. It fades and slides in.
 */
function NewGroupTarget({ label }: { label: string }): ReactNode {
  const { ref, isOver } = useRankNewGroupTarget();
  return (
    // `float` (an in-pane floating widget): over the rows, the headers and
    // the toolbar, but under the dragged row (`drag`), which crosses it.
    <Sticky edge="bottom" layer="float" className="h-0">
      <Pin to="bottom" stretch decorative>
        <div className="h-16 animate-in bg-linear-to-b from-transparent to-chrome-mask to-70% fade-in-0" />
      </Pin>
      <Pin to="bottom" offset="sm" stretch spanOffset="sm">
        {/* Opaque ground under the wash: the card floats over rows, and a
            translucent fill alone would let them show through it. */}
        <div
          ref={ref}
          {...dataPart("dv.new-group")}
          data-over={isOver ? "" : undefined}
          className={cn(
            "animate-in rounded-lg bg-card shadow-md transition-transform fade-in-0 slide-in-from-bottom-2",
            isOver && "scale-102",
          )}
        >
          <div
            className={cn(
              "h-10 rounded-lg border transition-colors",
              isOver
                ? "border-primary bg-primary/20 text-foreground"
                : "border-dashed border-input text-muted-foreground",
            )}
          >
            <Stack
              direction="row"
              gap="xs"
              align="center"
              justify="center"
              className="h-full"
            >
              <Icon icon={NEW_GROUP_ICON} />
              <Text variant="label">{label}</Text>
            </Stack>
          </div>
        </div>
      </Pin>
    </Sticky>
  );
}

const NEW_GROUP_ICON = symbol("add");
const NO_EDIT_FIELDS: readonly FieldDef<unknown>[] = [];
const NO_FIELDS: ReadonlyMap<string, FieldDef<unknown>> = new Map();

/**
 * The list's caption row (`columnCaptions`): the title field's label where the
 * rows' titles start (behind an invisible copy of the first row's leading
 * visual, so it lands on their text column), and each trailing field's label
 * in that field's slot — the same measured slot, so a label wider than its
 * values widens the column, and every label sits over its values.
 */
function ListCaptions({
  config,
  firstRow,
}: {
  config: ListRowConfig;
  firstRow: unknown;
}): ReactNode {
  const leading = config.thumbnail ? (
    <CoverFrame size="thumb" content={null} className={rigidClass()} />
  ) : firstRow === undefined ? undefined : (
    leadingSlot({
      field: config.leadingField,
      row: firstRow,
      resolveCell: config.resolveCell,
      resolveEditor: config.resolveEditor,
      form: "glyph",
      own: undefined,
    })
  );
  return (
    <div className="part-at-text" data-list-captions="">
      <Row
        size={config.rowSize}
        icon={
          leading === undefined ? undefined : (
            <span aria-hidden inert className="invisible">
              {leading}
            </span>
          )
        }
      >
        <Text variant="caption" className="text-faint-foreground">
          {config.titleField?.label ?? ""}
        </Text>
        {/* A stacked row's trailing column is one column of lines, not
            slots: there is no column per field to caption. */}
        {config.trailingFields.length > 0 && !config.trailingColumn ? (
          <>
            <Fill />
            {/* The rows' trailing cell, spaced as theirs (`gap-list-slot`,
                not the row's own gap), so each caption sits over its slot. */}
            <Stack
              direction="row"
              gap="none"
              align="center"
              className={cn("gap-list-slot", rigidClass())}
            >
              <TrailingSlots config={config}>
                {(field) => (
                  <Text variant="caption" className="text-faint-foreground">
                    {field.label}
                  </Text>
                )}
              </TrailingSlots>
            </Stack>
          </>
        ) : null}
      </Row>
    </div>
  );
}

/**
 * The trailing fields, each in its aligned slot: `min-width` is the widest
 * that slot has been on any row (`useSlotWidths`, a CSS variable on the list
 * root), so the columns line up down the list though a list has no columns. A
 * chip starts its slot, any other value ends it; the edge field (the row's
 * far right, always last) and every time wear the `listTimeInk`
 * (`wearsTimeInk`). An elided value draws
 * nothing and its slot keeps its width.
 */
function TrailingSlots({
  config,
  children,
}: {
  config: ListRowConfig;
  children: (field: FieldDef<unknown>) => ReactNode;
}): ReactNode {
  return config.trailingFields.map((field, i) => {
    const slot = config.trailingSlots[i]!;
    if (!slot.shown) return null;
    return (
      <Stack
        key={field.id}
        as="span"
        ref={slot.ref}
        direction="row"
        gap="none"
        align="center"
        justify={slot.chip ? "start" : "end"}
        data-list-slot={field.id}
        className={cn(rigidClass(), slot.timeInk && "text-list-time-ink")}
        style={{ minWidth: `var(${slotWidthVar(i)})` }}
      >
        {children(field)}
      </Stack>
    );
  });
}

/**
 * What the leading slot holds, for every row of one schema — one answer per
 * surface, so every row has the same shape:
 *
 * 1. the field placed in the lead (an avatar, a state's glyph, a log's time);
 * 2. else the row's cover (`resolveCover`: the surface's `cover` accessor →
 *    `FieldDef.cover` → the first `media` field) as a thumbnail, when the
 *    surface is covered — a coverless row gets the blank frame, so the rows
 *    stay one height. The cover field it is drawn from leaves the body.
 *
 * The tree chrome has no thumbnail: its row matches a tree row of the same
 * records, whose icon box is a glyph.
 */
function resolveListLeading(
  placement: Placement<unknown>,
  cover: DataViewRenderProps<unknown>["cover"],
  rowChrome: ListViewOptions<unknown>["rowChrome"],
): {
  leadingField: FieldDef<unknown> | undefined;
  thumbnail: ((row: unknown) => CoverContent | null) | null;
  slots: Placement<unknown>["slots"];
} {
  const leadingField = placement.slots.lead[0];
  const { slots } = placement;
  if (leadingField || rowChrome === "tree") {
    return { leadingField, thumbnail: null, slots };
  }
  const resolved = resolveCover(drawnFields(placement), cover);
  if (!resolved.hasCovers) return { leadingField, thumbnail: null, slots };
  const without = (list: readonly FieldDef<unknown>[]) =>
    list.filter((f) => f !== resolved.field);
  return {
    leadingField,
    thumbnail: resolved.coverOf,
    slots: {
      ...slots,
      title: without(slots.title),
      afterTitle: without(slots.afterTitle),
      line2: without(slots.line2),
      trail: without(slots.trail),
      edge: without(slots.edge),
    },
  };
}

/** Which of the trailing slots a trailing field was placed in. */
function trailingSlotOf(
  slots: Placement<unknown>["slots"],
  field: FieldDef<unknown>,
): "trail" | "edge" {
  return slots.edge.includes(field) ? "edge" : "trail";
}

// The trailing cell — the trail and edge fields plus the aggregate `×N` badge —
// is identical in both row shapes, so it is written once. It is a rigid leaf:
// it never shrinks into the title; instead its fields give way whole, lowest
// priority first, once the title would fall below its floor (`useSlotWidths`
// measures the room through the cell's ref — so the cell stays mounted, empty,
// while every field has given way, to tell when they fit again). Only
// its flush-right MECHANIC differs, which is why the class comes in from the
// caller: the single-line shape puts an empty `<Fill>` ahead of it, the
// stacked one keeps the `ml-auto` it has always used.
function hasTrailing(
  config: ListRowConfig,
  aggregateCount: number | undefined,
): boolean {
  return (
    config.trailingFields.length > 0 ||
    (aggregateCount != null && aggregateCount > 1)
  );
}

function renderTrailing(
  config: ListRowConfig,
  row: unknown,
  aggregateCount: number | undefined,
  className?: string,
): ReactNode {
  return (
    <Stack
      ref={config.trailingCellRef}
      direction="row"
      gap="none"
      align="center"
      className={cn(className, "gap-list-slot", rigidClass())}
    >
      <TrailingSlots config={config}>
        {(field) => (
          <FieldCell
            field={field}
            row={row}
            resolveCell={config.resolveCell}
            resolveEditor={config.resolveEditor}
            display="block"
          />
        )}
      </TrailingSlots>
      {aggregateCount && aggregateCount > 1 ? (
        <Badge variant="muted">{`×${aggregateCount}`}</Badge>
      ) : null}
    </Stack>
  );
}

/**
 * A list title's words dressed by the row (`rowTone`, the surface's
 * `labelClassName`): an inline box INSIDE the title's `<Text pick>`. The
 * title's type is the theme's pick (`listTitle`), applied in the role-pick
 * layer above the utilities, so a row's class on the `<Text>` itself (a
 * per-row weight, the full rung in a compact list) would lose to it; on the
 * words inside, it wins, as it did when the title was `variant="label"`.
 * Nothing to dress → no box.
 */
function RowDressed({
  className,
  children,
}: {
  className: string | undefined;
  children: ReactNode;
}): ReactNode {
  return className ? <span className={className}>{children}</span> : children;
}

/**
 * The trailing fields of a STACKED row: one right-aligned column, a field per
 * line, beside the stacked title and subtitle lines — so a two-line row reads
 * as two columns (what it is, what state it is in) rather than as a line of
 * text with a run of side-by-side slots that each start at their own x. No
 * aligned slot widths: every row's column ends at the row's edge, which is
 * the alignment a right-aligned column needs. An elided value is no line.
 */
function renderStackedTrailing(
  config: ListRowConfig,
  row: unknown,
  aggregateCount: number | undefined,
  presentation: FieldPresentation,
): ReactNode {
  return (
    <Stack
      ref={config.trailingCellRef}
      gap="2xs"
      align="end"
      className={cn("ml-auto text-right", rigidClass())}
    >
      {config.trailingFields.map((field, i) =>
        !config.trailingSlots[i]!.shown ||
        isElidedRead(presentation, field, row) ? null : (
          <span
            key={field.id}
            ref={config.trailingSlots[i]!.ref}
            data-list-slot={field.id}
            className={cn(
              config.trailingSlots[i]!.timeInk && "text-list-time-ink",
            )}
          >
            <FieldCell
              field={field}
              row={row}
              resolveCell={config.resolveCell}
              resolveEditor={config.resolveEditor}
              display="inline"
            />
          </span>
        ),
      )}
      {aggregateCount && aggregateCount > 1 ? (
        <Badge variant="muted">{`×${aggregateCount}`}</Badge>
      ) : null}
    </Stack>
  );
}

/**
 * The stacked row's subtitle, as lines: adjacent text terms share a line,
 * joined by ` · ` (a metadata run — `Basilica · Paris`), and a chip term takes
 * a line of its own — a chip group after a run of text would be pushed out of
 * the truncating line by any long value before it. Indices into the row's
 * subtitle fields, in drawing order.
 */
export function subtitleLines(
  terms: readonly number[],
  isChip: readonly boolean[],
): number[][] {
  const lines: number[][] = [];
  for (const term of terms) {
    const last = lines.at(-1);
    const prev = last?.at(-1);
    if (last && prev !== undefined && !isChip[prev] && !isChip[term]) {
      last.push(term);
    } else {
      lines.push([term]);
    }
  }
  return lines;
}

function renderMarks(
  config: ListRowConfig,
  row: unknown,
  presentation: FieldPresentation,
): ReactNode {
  const drawn = config.afterTitleFields.filter(
    (f) => !isElidedRead(presentation, f, row),
  );
  if (drawn.length === 0) return null;
  return drawn.map((field) => (
    <span key={field.id} className={rigidClass()} data-list-mark={field.id}>
      <FieldCell
        field={field}
        row={row}
        resolveCell={config.resolveCell}
        resolveEditor={config.resolveEditor}
        display="inline"
      />
    </span>
  ));
}

// The title's READ rendering, on the precedence `FieldCell` and the tree
// view's primary label both apply (field `cell` → contributed cell →
// `readFallback`). Never the click-to-edit `EditableCell`: a tree row's
// label is a navigation target (its click activates the row) and one label
// line tall, and the inline editor's hover affordance would make the row
// taller than the tree row it must match.
function titleRead(config: ListRowConfig, row: unknown): ReactNode {
  const { titleField } = config;
  if (!titleField) return null;
  if (titleField.cell) return titleField.cell(row);
  const value = titleField.value?.(row);
  return (
    config.resolveCell(titleField, value, row, titleField.values?.(row)) ??
    readFallback(titleField, value)
  );
}

// The `rowChrome: "tree"` row: the tree primitive's own row chrome at depth
// 0, so the row matches a tree row of the same records by construction. One
// label line — the title truncates; every other body field is a rigid inline
// cell after it, the way the tree view draws its secondary fields. An
// activating row is a stop of the DataView's focus group (`rowStop`).
function TreeChromeRow({
  props,
  rowStop,
  labelClass,
  presentation,
}: {
  props: ListEntryProps;
  rowStop: DataViewRowStop | null;
  labelClass: string;
  presentation: FieldPresentation;
}): ReactNode {
  const { config, row, rowKey: key, aggregateCount } = props;
  const { childCount, childrenOpen } = props;
  // An elided value is no cell at all here (no gap left for it).
  const cellFields = [
    ...config.afterTitleFields,
    ...config.subtitleFields,
    ...config.trailingFields,
  ].filter((f) => !isElidedRead(presentation, f, row));
  const hasCells =
    cellFields.length > 0 || (aggregateCount != null && aggregateCount > 1);
  const activation = entryActivation(config, key, props.open, row);
  // A non-activating row is no button, and no stop.
  const interaction =
    activation === undefined || rowStop === null
      ? {}
      : {
          stop: rowStop.stop,
          onSelect: (gesture: Gesture) =>
            runStopActivation(activation, gesture),
          selectHref: stopActivationHref(activation),
        };
  return (
    <TreeRowChrome
      {...interaction}
      rowKey={key}
      depth={0}
      // Its attached rows (`attach`) fold through the tree row's own
      // disclosure, exactly as a nested row's children do.
      hasChildren={childCount > 0}
      isOpen={childrenOpen}
      onToggle={() =>
        config.setExpanded([
          { id: attachExpandKey(key), expanded: !childrenOpen },
        ])
      }
      selected={props.selected}
      icon={leadingSlot({
        field: config.leadingField,
        row,
        resolveCell: config.resolveCell,
        resolveEditor: config.resolveEditor,
        form: "glyph",
        own: undefined,
      })}
      actions={config.revealed?.({ row, hasChildren: props.hasChildren })}
    >
      {/* The label and its cells as one box: in an app sidebar's icon rail
          (`rail:`) it leaves the layout (`sr-only`, so it still names the
          row) and the row is its leading glyph — as a `nav` `Row`'s body;
          else no box at all (`contents`). */}
      <div className="contents rail:block rail:sr-only">
        {/* eslint-disable-next-line layout/no-adhoc-layout -- flexible truncating label, a row-level flex child of TreeRowChrome's flex row (it owns the row layout), as in the tree view */}
        <span className={cn("min-w-0 flex-1 truncate", labelClass)}>
          {config.titleField ? titleRead(config, row) : props.recordKey}
        </span>
        {hasCells ? (
          // eslint-disable-next-line layout/no-adhoc-layout -- shrink-0 rigid trailing cluster beside the flexible label, the tree row owns its flex row
          <Inline gap="xs" className="shrink-0">
            {cellFields.map((field) => (
              <span key={field.id}>
                <FieldCell
                  field={field}
                  row={row}
                  resolveCell={config.resolveCell}
                  resolveEditor={config.resolveEditor}
                  display="inline"
                />
              </span>
            ))}
            {aggregateCount && aggregateCount > 1 ? (
              <Badge variant="muted">{`×${aggregateCount}`}</Badge>
            ) : null}
          </Inline>
        ) : null}
      </div>
    </TreeRowChrome>
  );
}

/**
 * A one-line row's title while the row's detail is open: the row is then the
 * heading of what it shows, so its title is read whole — a flow box (a column
 * `Stack` resets the row's single-line context) lets it wrap instead of
 * ellipsizing. Folded, it is one line again.
 */
function wrapWhileOpen(open: boolean, title: ReactNode): ReactNode {
  return open ? <Stack gap="none">{title}</Stack> : title;
}

const entryKey = (entry: DataViewRowEntry<unknown>): string => entry.key;

/** A section's focus stops as one run of the walk (`useDataViewSectionStops`). */
function SectionStops({ keys }: { keys: readonly string[] }): null {
  useDataViewSectionStops(keys);
  return null;
}

// Single source of row markup — shared verbatim by the plain and virtualized
// branches so the two render identically.
/**
 * `renderRow`'s `cell` for `row`: a field's cell drawn from the DataView's
 * own copy of it (a `rowRead` field's cell reads what the DataView reads
 * for the rows on screen).
 */
function rowCellOf(
  config: ListRowConfig,
  row: unknown,
): (field: FieldDef<unknown>) => ReactNode {
  return (declared) => {
    const field = config.fieldById.get(declared.id);
    if (field === undefined) {
      throw new Error(
        `data-view list: renderRow draws field "${declared.id}", which its DataView does not hold — hand it in \`fields\` or \`extraFields\``,
      );
    }
    if (field.cell === undefined) {
      throw new Error(
        `data-view list: renderRow draws field "${declared.id}", which has no cell of its own (no \`cell\` or \`rowRead\`)`,
      );
    }
    return field.cell(row);
  };
}

function listRowNode(
  props: ListEntryProps & { hovered: boolean },
  presentation: FieldPresentation,
  rowStop: DataViewRowStop | null,
): ReactNode {
  const { config, row, rowKey: key, recordKey, aggregateCount, open } = props;
  const { titleField, detail, thumbnail } = config;
  const { childCount, childrenOpen } = props;
  const trailing = hasTrailing(config, aggregateCount);
  // The title's marks (the `afterTitle` slot): rigid cells right after it.
  const marks = renderMarks(config, row, presentation);
  // A term whose value is the view's common one is left out of the run,
  // separator and all — as an empty one is.
  const terms = drawnSubtitleTerms(config.subtitleFields, row).filter(
    (i) => !isElidedRead(presentation, config.subtitleFields[i]!, row),
  );
  // Per-row emphasis: composed ON TOP of the title's own `text-foreground`, so
  // a switched-off / archived / finished row reads inactive. The subtitle and
  // the trailing cell are already muted, so the title is the whole difference.
  // The consumer's own per-row class comes last: it is the escape hatch.
  const toneClass = cn(
    rowToneClass(config.rowTone?.(row)),
    config.labelClassName?.(row),
  );
  if (config.rowChrome === "tree") {
    return (
      <LiveRowScope rowKey={recordKey}>
        <TreeChromeRow
          props={props}
          rowStop={rowStop}
          labelClass={toneClass}
          presentation={presentation}
        />
      </LiveRowScope>
    );
  }
  if (config.rowChrome === "none") {
    // Checked at the view (`assertBareRows`): a body of its own, nothing the
    // chrome would have drawn around it.
    const body = config.renderRow!;
    return (
      <LiveRowScope rowKey={recordKey}>
        <div data-row-key={key}>
          {body(row, { open, cell: rowCellOf(config, row) })}
        </div>
      </LiveRowScope>
    );
  }
  const itemActionNodes = config.revealed?.({
    row,
    hasChildren: props.hasChildren,
  });
  const glyph = config.renderLeading ? (
    config.renderLeading(row)
  ) : thumbnail ? (
    // A rigid leaf: the frame keeps its size however tight the line is.
    <CoverFrame
      size="thumb"
      content={thumbnail(row)}
      className={rigidClass()}
    />
  ) : (
    leadingSlot({
      field: config.leadingField,
      row,
      resolveCell: config.resolveCell,
      resolveEditor: config.resolveEditor,
      form: "glyph",
      own: undefined,
    })
  );
  // The row's disclosure is the tree's: `TreeLeading` draws the theme's
  // `Tree.Disclosure` variant around the glyph (merged: the chevron in the
  // glyph's place on hover; column: a faint chevron box ahead of it), in
  // `Row`'s `lead` — outside the row's own control, so the toggle is no
  // nested button, and click-through, so a press on the glyph at rest still
  // opens the row. It sits in no action cluster, so the cluster keeps its
  // hover reveal.
  const disclosure = config.disclosure;
  const folds =
    disclosure === "attach" ? childCount > 0 : disclosure === "detail";
  const isOpen = disclosure === "attach" ? childrenOpen : open;
  const toggle = (): void =>
    disclosure === "attach"
      ? config.setExpanded([
          { id: attachExpandKey(key), expanded: !childrenOpen },
        ])
      : config.toggleDetail(key, open);
  // A list with both `attach` and `detail` leads with the attached rows; the
  // detail's toggle then stays a cluster action.
  const detailInCluster =
    config.opens && disclosure !== "detail" && !config.detailOnActivate;
  const disclosureNode = disclosure ? (
    <TreeLeading
      depth={0}
      hasChildren={folds}
      isOpen={isOpen}
      onToggle={toggle}
      icon={glyph}
      disclosure={config.disclosureVariant}
    />
  ) : undefined;
  // Multi-select: the row's box goes in `Row`'s `lead` — outside the row's
  // own control, so the box is no nested button. Over a `renderLeading`
  // glyph (an avatar) it shares the glyph's box, swapping with it; else it
  // takes a slot of its own ahead of the glyph (or the disclosure).
  const overGlyph =
    config.selectable && config.renderLeading != null && !disclosure;
  // `Row` moves only its `lead` by `leadAlign` (its `icon` is drawn in the
  // row's control and stays centred), so a glyph that must sit at the top
  // of a taller row goes in the lead.
  const glyphInLead = !disclosure && !overGlyph && config.leadAlign === "start";
  const leadNode = !config.selectable ? (
    glyphInLead ? (
      glyph
    ) : (
      disclosureNode
    )
  ) : overGlyph ? (
    <SelectLead rowKey={recordKey} glyph={glyph} />
  ) : (
    <>
      <SelectLead rowKey={recordKey} glyph={null} />
      {disclosureNode}
      {glyphInLead ? glyph : null}
    </>
  );
  const plainRow = (
    <Row
      // The row's identity on the DOM: what the DataView measures the rows
      // it has on screen by.
      data-row-key={key}
      selected={props.selected}
      // The surface's hovered row reads as hovered even when the pointer is
      // elsewhere (on its map pin): Row's own hover paint, held. A selected
      // row keeps its selection tier. A row drawing a disclosure is the named
      // group its reveal reads.
      className={cn(
        props.hovered && !props.selected ? ROW_HOVERED_CLASS : undefined,
        disclosure && TREE_ROW_GROUP,
      )}
      {...hoverProps(config.hover, recordKey)}
      size={config.rowSize}
      // The row's stop and click (`useDataViewRowStop`), `null` for a row
      // that does not activate — NEVER a closure standing for one: `Row`
      // infers its element from `onClick`, so every row would become a
      // `<button>` nesting whatever `renderRow` put inside it. A
      // non-activating row is a plain container, which is what lets its body
      // hold a real control. A link row also gets its middle- / ⌘-click
      // (`Row` forwards the gesture handlers).
      {...rowStop}
      // A body holding controls (`RowIsland`s) is drawn beside the row's
      // control, never inside it.
      bodyControls={config.bodyControls ? true : undefined}
      aria-expanded={config.detailOnActivate ? open : undefined}
      icon={disclosure || overGlyph || glyphInLead ? undefined : glyph}
      lead={leadNode}
      leadAlign={config.leadAlign}
      actions={
        detailInCluster ? (
          <>
            <IconButton
              icon={open ? collapseIcon : expandIcon}
              label={open ? "Hide details" : "Show details"}
              aria-expanded={open}
              onClick={() => config.toggleDetail(key, open)}
            />
            {itemActionNodes}
          </>
        ) : (
          itemActionNodes
        )
      }
      // Painted at rest only for a list whose actions are its point
      // (`actionsAtRest`) — the disclosure lives in the lead, so it is
      // findable without dragging the whole cluster out of its hover reveal.
      actionsAlwaysVisible={config.actionsAtRest ? true : undefined}
    >
      {config.renderRow ? (
        config.renderRow(row, { open, cell: rowCellOf(config, row) })
      ) : config.lines === 2 ? (
        // STACKED — the title over its subtitle lines (`subtitleLines`: a
        // text run per line, a chip group on its own), the trailing fields one
        // right-aligned column beside them (`renderStackedTrailing`).
        // `Stack` is a flow container, so it RESETS the row's single-line
        // context: each `<Text>` must ask for its own `truncate`, exactly as
        // it did when this was the only shape.
        <>
          {/* Clipping already floors this flex item's automatic minimum size at
              0, so the cell needs no min-w-0 of its own. */}
          <Stack
            gap="none"
            className={clipClasses({ axis: "both", fill: false })}
            data-list-body=""
          >
            {titleField || marks ? (
              <Line className="gap-xs">
                {titleField ? (
                  <Text
                    pick={DATA_VIEW_PICKS.listTitle}
                    className="text-foreground"
                  >
                    <RowDressed className={toneClass}>
                      <FieldCell
                        field={titleField}
                        row={row}
                        resolveCell={config.resolveCell}
                        resolveEditor={config.resolveEditor}
                        display="inline"
                      />
                    </RowDressed>
                  </Text>
                ) : null}
                {marks}
              </Line>
            ) : null}
            {subtitleLines(terms, config.subtitleIsChip).map((line) => (
              <Text
                key={line[0]}
                as="div"
                pick={DATA_VIEW_PICKS.listSubtitle}
                className="truncate text-muted-foreground"
              >
                <SubtitleRun
                  fields={config.subtitleFields}
                  isChip={config.subtitleIsChip}
                  terms={line}
                  seam={null}
                  row={row}
                  resolveCell={config.resolveCell}
                  resolveEditor={config.resolveEditor}
                />
              </Text>
            ))}
          </Stack>
          {!trailing ? null : config.trailingColumn ? (
            renderStackedTrailing(config, row, aggregateCount, presentation)
          ) : (
            // `stackedTrailing: "slots"` — the one-line row's aligned slots,
            // centred on the row's line beside the stacked cell, so the row
            // keeps its lead's height (the dense media row).
            <>
              <Fill />
              {renderTrailing(config, row, aggregateCount)}
            </>
          )}
        </>
      ) : (
        // ONE LINE (the default) — title and subtitle are sibling truncating
        // leaves of the row itself. `Row` composes `Line`, so this is already
        // a `region-line` + `SingleLineProvider` context: every `<Text>` here
        // ellipsizes on one line without asking, and nothing wraps.
        //
        // What gives first: both leaves shrink (CSS's default factor of 1,
        // weighted by content width), so the longer of the two yields more —
        // and the subtitle, being the muted `·`-joined metadata run, is
        // normally the longer one. That is the intent (the title identifies
        // the row) without inventing a shrink-priority primitive for it.
        <>
          {titleField
            ? wrapWhileOpen(
                open && config.opens,
                <Text
                  pick={DATA_VIEW_PICKS.listTitle}
                  className="text-foreground"
                  data-list-body=""
                >
                  {/* `display="inline"` here, not `"block"`: a block cell asks for
                  `w-full`, which in a flex line means the whole row rather
                  than the cell it means in the stacked shape. */}
                  <RowDressed className={toneClass}>
                    <FieldCell
                      field={titleField}
                      row={row}
                      resolveCell={config.resolveCell}
                      resolveEditor={config.resolveEditor}
                      display="inline"
                    />
                  </RowDressed>
                </Text>,
              )
            : null}
          {marks}
          {terms.length > 0 ? (
            <Text
              pick={DATA_VIEW_PICKS.listSubtitle}
              className="text-muted-foreground"
            >
              <SubtitleRun
                fields={config.subtitleFields}
                isChip={config.subtitleIsChip}
                terms={terms}
                // On one line the title is the run's first term.
                seam={
                  titleField == null
                    ? null
                    : config.titleIsChip
                      ? "chip"
                      : "text"
                }
                row={row}
                resolveCell={config.resolveCell}
                resolveEditor={config.resolveEditor}
              />
            </Text>
          ) : null}
          {trailing ? (
            <>
              {/* The slack lives in its own cell, so the trailing group sits
                  flush right in a real track (the structural replacement for
                  `ml-auto`) and the identity leaves keep their natural width. */}
              <Fill />
              {renderTrailing(config, row, aggregateCount)}
            </>
          ) : null}
        </>
      )}
    </Row>
  );
  // A checked row wears the checked tint behind it — its own subscriber, so
  // checking a box re-renders the tint, never the row it holds.
  const rowNode = config.selectable ? (
    <CheckedTint rowKey={recordKey}>{plainRow}</CheckedTint>
  ) : (
    plainRow
  );
  // Everything the row draws — its body (`renderRow` or the placed fields),
  // its glyph, its actions — reads while the row is on screen, its rows by id
  // in the list's one read per collection (`LiveRowScope`). Its open detail
  // is not the row's: it is drawn below it, on screen while the row may not be.
  const withPrimary = (
    <LiveRowScope rowKey={recordKey}>
      {thumbnail && config.primary ? (
        <PrimaryOverThumbnail
          primary={config.primary}
          row={row}
          hasChildren={props.hasChildren}
        >
          {rowNode}
        </PrimaryOverThumbnail>
      ) : (
        rowNode
      )}
    </LiveRowScope>
  );
  if (config.frame !== undefined)
    return (
      <CardFrame
        ghostAtRest={config.frame === "fold"}
        open={open}
        row={withPrimary}
        detail={
          detail ? (
            <OutsideFocusGroup>
              {detail(row, detailControls(config, key))}
            </OutsideFocusGroup>
          ) : null
        }
      />
    );
  if (!detail) return withPrimary;
  // The detail is the row's SIBLING, so it may hold controls of its own
  // whatever the row's activation is. It folds in and out under the row.
  // While open the row stays pinned — under its section's header (the
  // section body's `--dv-section-offset`), else under the toolbar — until its
  // detail scrolls past: the entry's own box is the row's containing block.
  // `active` keeps the element (and the row under it) across open / close.
  return (
    <Stack
      gap="none"
      className={
        config.openTint && open
          ? "rounded-md bg-primary/7 transition-colors"
          : undefined
      }
    >
      <PinnedFold open={open} pin={OPEN_ROW_PIN} head={withPrimary}>
        {/* The detail's inset is the theme's (`detailPad*`, unset `0 sm sm`). */}
        <div className="p-list-detail">
          {/* Not the list's items: what a detail holds (a nested DataView,
              its controls) keeps its own keys and Tab stops. */}
          <OutsideFocusGroup>
            {detail(row, detailControls(config, key))}
          </OutsideFocusGroup>
        </div>
      </PinnedFold>
    </Stack>
  );
}

/**
 * The row's one activation: the surface's, or — `detailOnActivate` — the
 * toggle of its own detail (the two never both: it would be two answers to
 * one click). A bare row (`rowChrome: "none"`) has none: its body is the
 * surface's own, with no control drawn around it.
 */
function entryActivation(
  config: ListRowConfig,
  key: string,
  open: boolean,
  row: unknown,
): StopActivation | Activation | undefined {
  if (config.rowChrome === "none") return undefined;
  const surfaceActivation = config.rowActivation?.(row);
  if (config.detailOnActivate && surfaceActivation !== undefined) {
    throw new Error(
      "data-view list: `detailOnActivate` makes the row's activation its detail's toggle — the surface activates it too",
    );
  }
  return config.detailOnActivate
    ? () => config.toggleDetail(key, open)
    : surfaceActivation;
}

/** Whether a row is a stop — exactly when {@link entryActivation} gives it
 *  an activation (its section's walk must list no key it never mounts). */
function entryActivates(config: ListRowConfig, row: unknown): boolean {
  if (config.rowChrome === "none") return false;
  return config.detailOnActivate || config.rowActivation?.(row) !== undefined;
}

/** What a row's detail is handed: its own "next", bound to its key. */
function detailControls(
  config: ListRowConfig,
  key: string,
): ListDetailControls {
  return { openNext: (rank) => config.openNextDetail(key, rank) };
}

/**
 * One entry as a card (`ListViewOptions.frame: "card"` / `"fold"`): the row
 * and its open detail in one raised surface, clipped to its radius so the
 * row's hover fill keeps the card's corners. The spacing to the next card is
 * padding INSIDE the entry's own box (never a margin, never the band's gap),
 * so a windowed list — whose rows are positioned one by one — spaces its
 * cards the same. `ghostAtRest` (`"fold"`): closed, the card paints nothing
 * and takes no spacing — a bare row among bare rows — and opening it raises
 * the card around the row and its detail.
 */
function CardFrame({
  ghostAtRest,
  open,
  row,
  detail,
}: {
  ghostAtRest: boolean;
  open: boolean;
  row: ReactNode;
  detail: ReactNode;
}): ReactNode {
  const ghost = ghostAtRest && !open;
  return (
    <Inset
      x={ghostAtRest ? "xs" : undefined}
      b={ghost ? undefined : ghostAtRest ? "xs" : "sm"}
    >
      <Surface
        level="raised"
        className={cn(
          clipClasses({ axis: "both", fill: false }),
          "transition-[background-color,border-color,box-shadow]",
          ghost && "border-transparent bg-transparent shadow-none",
          open && "border-primary/55",
        )}
      >
        {row}
        {detail !== null ? (
          <FoldMotion open={open}>
            <div className="p-card-detail border-t border-border/60 bg-background">
              {detail}
            </div>
          </FoldMotion>
        ) : null}
      </Surface>
    </Inset>
  );
}

/** The open fold row's anchor: which fold row (its entry key), its value, and
 *  the copy of its row it is laid out by. */
interface FoldAnchor {
  key: string;
  value: string;
  row: unknown;
}

/** A copy of a row to lay out as an anchor: the same fields, its own
 *  identity, so the fold step tells it from the row itself (still loaded
 *  while its member is). */
function anchorRowOf(row: unknown): unknown {
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    throw new Error("data-view list: a fold row's row is not a record");
  }
  return { ...row };
}

/** The fold row drawn open in `sections`, or null. */
function openFoldEntryOf(
  sections: readonly DataViewSection<unknown>[],
  foldOpen: (entry: DataViewRowEntry<unknown>) => boolean,
): DataViewRowEntry<unknown> | null {
  for (const section of sections) {
    for (const entry of section.entries) {
      if (entry.foldGroup && foldOpen(entry)) return entry;
    }
  }
  return null;
}

/** Flatten the sections into the rank-reorder item list (id + rank + group).
 *  Null-rank entries are non-orderable, so they are neither reorder-scope
 *  members nor drop targets — filter them out before mapping. */
function manualOrderItems(
  sections: DataViewSection<unknown>[],
  getRank: (row: unknown) => Rank | null,
): RankReorderItem[] {
  return sections.flatMap((section) =>
    section.entries.flatMap((entry) => {
      // A fold row has no rank of its own (its row is a member's).
      if (entry.foldGroup) return [];
      const rank = getRank(entry.row);
      return rank != null ? [{ id: entry.key, rank, group: section.key }] : [];
    }),
  );
}

/** Each painted row's neighbour above it in its section, and its row. */
function paintedSequence(
  sections: readonly DataViewSection<unknown>[],
): RowDndSequence<unknown> {
  const above = new Map<string, string | null>();
  const rows = new Map<string, unknown>();
  for (const section of sections) {
    let prev: string | null = null;
    for (const entry of section.entries) {
      if (entry.foldGroup) continue;
      above.set(entry.key, prev);
      rows.set(entry.key, entry.row);
      prev = entry.key;
    }
  }
  return {
    above: (key) => above.get(key) ?? null,
    rowOf: (key) => rows.get(key),
  };
}

/** Every painted key, in drawing order: each section's entries, an entry's
 *  attached rows right after it. An entry standing for members
 *  (`membersOf` not `null`: a fold row, a row with `members`) is no row to
 *  select: its members are painted in its place. */
function paintedKeys(
  sections: readonly DataViewSection<unknown>[],
  membersOf: (
    entry: DataViewRowEntry<unknown>,
  ) => readonly DataViewRowEntry<unknown>[] | null,
): string[] {
  const keys: string[] = [];
  const walk = (entries: readonly DataViewRowEntry<unknown>[]): void => {
    for (const entry of entries) {
      const members = membersOf(entry);
      if (members !== null) {
        keys.push(...memberKeys(members));
        continue;
      }
      keys.push(entry.key);
      if (entry.children) walk(entry.children);
    }
  };
  for (const section of sections) walk(section.entries);
  return keys;
}

/**
 * The list's checkbox multi-select (`DataViewRenderProps.selection`): the
 * provider over the rows as painted (a row leaving them leaves the
 * selection), kept under the host's `keep`; Escape clears it while the key
 * is the list's; the bar — `bar: "top"` before the rows, `"bottom"` after
 * them (a bottom sticky sticks within the box it ends). The bulk actions
 * render inside the provider, so they read `useMultiSelect()`.
 */
function ListSelection({
  selection,
  orderedIds,
  root,
  children,
}: {
  selection: ViewSelection;
  orderedIds: readonly string[];
  root: RefObject<HTMLElement | null>;
  children: ReactNode;
}): ReactNode {
  return (
    <MultiSelectWithBar
      keep={selection.keep}
      orderedIds={orderedIds}
      actions={selection.bulkActions}
      bar={selection.bar}
    >
      <ClearOnEscape root={root} />
      {children}
    </MultiSelectWithBar>
  );
}

function ClearOnEscape({
  root,
}: {
  root: RefObject<HTMLElement | null>;
}): ReactNode {
  useClearOnEscape(root);
  return null;
}

/** The box's reveal: hidden (and click-through) at rest, shown while its row
 *  is hovered or holds focus — the row box's `row-actions` group. */
const BOX_REVEAL =
  // The mouse path only: on touch no box is drawn (`useSelectionBoxShown`).
  "opacity-0 pointer-events-none group-hover/row-actions:opacity-100 group-hover/row-actions:pointer-events-auto group-focus-within/row-actions:opacity-100 group-focus-within/row-actions:pointer-events-auto";
/** The glyph under the box: shown at rest, hidden whenever the box shows. */
const GLYPH_UNDER_BOX =
  "transition-opacity group-hover/row-actions:opacity-0 group-focus-within/row-actions:opacity-0";

/**
 * A row's selection box in `Row`'s `lead` (outside the row's control, so the
 * box is no nested button; the lead is click-through, so the box opts back in
 * while shown). Revealed by the row's hover or focus, and on EVERY row while
 * anything is selected. Over `glyph` (a `renderLeading` avatar) the two share
 * one box and swap; without, the box takes a slot of its own whose width is
 * always reserved, so revealing it never shifts the row.
 */
function SelectLead({
  rowKey,
  glyph,
}: {
  rowKey: string;
  glyph: ReactNode;
}): ReactNode {
  const { isActive } = useMultiSelectItem(rowKey);
  const boxShown = useSelectionBoxShown();
  // On touch, no box at all (a long-press selects, the row's tint says it):
  // the glyph alone, and an icon-less row reserves nothing.
  if (!boxShown) {
    return glyph == null ? null : <Center as="span">{glyph}</Center>;
  }
  const box = (
    <SelectionBox
      id={rowKey}
      label="Select row"
      className={isActive ? "pointer-events-auto" : BOX_REVEAL}
    />
  );
  if (glyph == null) return <Center as="span">{box}</Center>;
  return (
    <Center as="span" className="relative">
      <Center
        as="span"
        aria-hidden={isActive ? true : undefined}
        className={isActive ? "opacity-0" : GLYPH_UNDER_BOX}
      >
        {glyph}
      </Center>
      <Center as="span" className={layerClasses()}>
        {box}
      </Center>
    </Center>
  );
}

/** The checked row's tint behind it: the accent mixed thin into the row's
 *  ground, under the row's own hover and selected fills — stronger on touch,
 *  where it is the only mark of a selected row (Android's highlight; no box
 *  is drawn). While it is the one row selected on touch, its actions are the
 *  selection bar's (`SelectionActionsRelay`). */
function CheckedTint({
  rowKey,
  children,
}: {
  rowKey: string;
  children: ReactNode;
}): ReactNode {
  const { isSelected } = useMultiSelectItem(rowKey);
  // Selection mode on touch: a long-press on the row selects it, then taps
  // toggle — on this wrapper, so it sees the whole row's press and tap first.
  const touchSelect = useTouchSelection(rowKey);
  return (
    <div
      {...touchSelect}
      data-checked={isSelected ? "" : undefined}
      className={cn(
        "rounded-md transition-colors",
        isSelected && "bg-primary/8 data-[touch-selected]:bg-primary/15",
      )}
    >
      <SelectionActionsRelay id={rowKey}>{children}</SelectionActionsRelay>
    </div>
  );
}

/**
 * The rows the fold rows of `sections` stand for (`DataViewFoldedRows`):
 * `held`, an open fold row's members; `away`, every loaded row (`loaded`) not
 * drawn at its own place in the read — a fold row's members (closed: all but
 * the first, whose key it wears; open: all, drawn in its group), and any row
 * no section places (its fold row in a released page above, a collapsed
 * section's, a filtered one).
 */
function foldedRowsOf(
  sections: readonly DataViewSection<unknown>[],
  foldOpen: (entry: DataViewRowEntry<unknown>) => boolean,
  loaded: readonly string[],
): DataViewFoldedRows {
  const held: string[] = [];
  const placed = new Set<string>();
  const place = (entries: readonly DataViewRowEntry<unknown>[]) => {
    for (const entry of entries) {
      placed.add(entry.key);
      place(entry.children ?? []);
    }
  };
  for (const section of sections) {
    for (const entry of section.entries) {
      if (!entry.foldGroup) {
        place([entry]);
        continue;
      }
      const members = memberKeys(entry.children ?? []);
      if (foldOpen(entry)) held.push(...members);
      // Closed, the fold row wears its first member's key.
      else if (members[0] !== undefined) placed.add(members[0]);
    }
  }
  return { held, away: loaded.filter((k) => !placed.has(k)) };
}

const NO_ENTRIES: readonly DataViewRowEntry<unknown>[] = [];

/** The entry of `key` in `sections` (attached rows included), or null. */
function findEntry(
  sections: readonly DataViewSection<unknown>[],
  key: string,
): DataViewRowEntry<unknown> | null {
  const find = (
    entries: readonly DataViewRowEntry<unknown>[],
  ): DataViewRowEntry<unknown> | null => {
    for (const entry of entries) {
      if (entry.key === key && !entry.foldGroup) return entry;
      const inner = find(entry.children ?? []);
      if (inner !== null) return inner;
    }
    return null;
  };
  for (const section of sections) {
    const found = find(section.entries);
    if (found !== null) return found;
  }
  return null;
}

/** `members` opens each row onto its members in the default row chrome:
 *  refuse what would draw them elsewhere. */
function assertMembersChrome(
  hasDetail: boolean,
  rowChrome: ListViewOptions<unknown>["rowChrome"],
  frame: ListViewOptions<unknown>["frame"],
): void {
  const refused = [
    hasDetail && "`detail` (a row opens onto one thing)",
    rowChrome !== undefined &&
      rowChrome !== "row" &&
      `\`rowChrome: "${rowChrome}"\``,
    (frame === "card" || frame === "fold") && `\`frame: "${frame}"\``,
  ].filter((r): r is string => typeof r === "string");
  if (refused.length > 0)
    throw new Error(
      `data-view list: \`members\` opens each row onto its members in the default row chrome, so it refuses ${refused.join(", ")}`,
    );
}
