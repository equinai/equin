import { LiveRowScope } from "@plugins/network/plugins/live/web";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import {
  defineKept,
  useKept,
} from "@plugins/primitives/plugins/kept-state/web";
import { useEventCallback } from "@plugins/primitives/plugins/latest-ref/web";
import { revealElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import type { Activation } from "@plugins/primitives/plugins/link-gesture/core";
import type { StopActivation } from "@plugins/primitives/plugins/dom/plugins/focus-group/core";
import {
  cn,
  ControlSizeProvider,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Avatar } from "@plugins/primitives/plugins/avatar/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Inline } from "@plugins/primitives/plugins/css/plugins/inline/web";
import { VirtualRows } from "@plugins/primitives/plugins/virtual-rows/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import {
  useDataViewSectionStops,
  useIsHovered,
} from "@plugins/primitives/plugins/data-view/web";
import { FocusGroup } from "@plugins/primitives/plugins/dom/plugins/focus-group/web";
import type { Movement } from "@plugins/primitives/plugins/dom/plugins/focus-group/core";
import {
  entryRowKey,
  placedEntryKey,
  type LinkedHover,
} from "@plugins/primitives/plugins/data-view/core";
import {
  CardMeta,
  CardTokens,
  CoverFrame,
  DrawnAt,
  DrawnPlaces,
  GroupedSections,
  SectionBody,
  cardFieldsOf,
  drawnFields,
  leadingSlot,
  resolveCover,
  rowToneClass,
  useDataViewSections,
  EmptyStateCreators,
  useItemActionZones,
  usePlacement,
  useResolveCell,
  useResolveCellEditor,
  useResolveOperatorSet,
  useGridPhase,
  type CardFields,
  type CreateOption,
  type DataViewAggregateConfig,
  type DataViewRenderProps,
  type DataViewSection,
  type GridLine,
  type ItemActionsDescriptor,
} from "@plugins/primitives/plugins/data-view/web";
import {
  nextDetailEntry,
  visibleSections,
  windowsSurface,
  type CoverContent,
  type RowDetailControls,
  type DataViewPagePlaceholders,
  type ViewSlots,
} from "@plugins/primitives/plugins/data-view/core";
import { DataCard } from "./data-card";
import { PanelCard } from "./panel-card";
import { OpenCard } from "./open-card";
import type { GalleryViewOptions } from "../internal/options";
import { useGridColumns } from "./use-grid-columns";

/** Above this card count — the surface's, every section's cards — the gallery windows its grid (lane-aware: each windowed
 *  row holds one measured row of `columns` cards). Smaller galleries keep the
 *  plain auto-fill `.map`. */
const VIRTUALIZE_THRESHOLD = 60;

/** A windowed line's first guess, before `VirtualRows` measures a real one: a
 *  card at the default minimum width (13.75rem ≈ 220px → a 16/10 cover of
 *  ≈138px) over its three fixed text lines (≈60px), plus the row gap. The
 *  probe's measurement replaces it (exactly, unless a theme lets titles wrap). */
const LINE_ESTIMATE_PX = 230;

/** The grid's cell minimum, per surface density — one card size everywhere,
 *  a narrower rung for a compact surface. */
const CARD_MIN = {
  comfortable: "var(--gallery-card-min)",
  compact: "var(--gallery-card-min-compact)",
} as const;

/**
 * The slots a card draws: its lead (a visual is the picture of a coverless
 * card, anything else a glyph on the cover), the title line with its marks,
 * the subtitle line, three tokens and the token line's far end.
 */
export const GALLERY_SLOTS: ViewSlots = {
  lead: { capacity: 1, form: "glyph" },
  title: { capacity: 1 },
  afterTitle: {},
  line2: {},
  excerpt: {},
  trail: { capacity: 3, form: "token" },
  edge: { capacity: 1, form: "token" },
};

/** A panel card's cell minimum: the theme's card minimum, but never narrower
 *  than its head needs — a mark, a title and its marks on one line. */
const PANEL_MIN = "max(var(--gallery-card-min), 20rem)";

/** The gallery's own gaps (density `galleryGapX/Y`), over the Grid's ramp gap. */
const GRID_GAP = "gap-x-gallery gap-y-gallery";

/** How the arrows move between cards: ←/→ along the cards, ↑/↓ to the card
 *  above / below, measured from the laid-out boxes (any column count, across
 *  sections). */
const GRID_MOVEMENT: Movement = { kind: "grid" };

/** A windowed line's focus stops: its cards (spacers are none). */
const lineFocusKeys = (line: GridLine<GalleryCell>): readonly string[] =>
  line.cells.flatMap((c) => (c === null ? [] : [c.key]));

/** One grid cell: a data row, carrying its precomputed key. */
interface GalleryCell {
  row: unknown;
  /** The card's own key (a placement's, under a multi-valued group-by). */
  key: string;
  /** The section it is drawn in. */
  section: string | null;
  /** The record's key (`entryRowKey`): selection, `hasChildren`, its reads. */
  rowKey: string;
  aggregateCount?: number;
  /** The card is opened in place (`GalleryViewOptions.detail`): drawn as
   *  one tile across the grid's full width. */
  open: boolean;
}

/** The ONE card open under `detailExclusive` — where the user was looking,
 *  kept per view instance (`props.keep`): a reload or a remount gives it
 *  back, closing the place drops it. */
const galleryOpened = defineKept({
  owner: "data-view.gallery.opened",
  tier: "view",
  schema: z.object({ detail: z.string().nullable() }),
});
const NOTHING_OPENED = { detail: null } as const;

/** A full-width line's cell breaks the flow (`GridPhase.lines`' `breaks`). */
const isOpenCell = (cell: GalleryCell): boolean => cell.open;

/**
 * Gallery view: a responsive grid of cover cards. Renders against
 * `useDataViewSections`: ungrouped → one grid; grouped → one collapsible grid
 * per section. Windowing applies WITHIN a section's cells.
 *
 * Every card is the one shape `DataCard` draws: the cover
 * (`resolveCover` — the surface's accessor, else the cover field), then the
 * card's three text lines (`cardFieldsOf` over the view's placement, drawn
 * by `CardMeta`). A row with no cover of its own shows its visual lead (the
 * avatar) in the frame, else a monogram of its title (`coverMonogram`), else a
 * blank tint — every card stays the same size. A lead that is no visual (a
 * state) is a glyph on the cover's corner.
 *
 * `rows`/`fields` arrive type-erased as `unknown`; this is the documented
 * re-cast boundary for the view child.
 */
export function GalleryView(props: DataViewRenderProps<unknown>): ReactNode {
  const resolveCell = useResolveCell();
  const resolveEditor = useResolveCellEditor();
  const resolveOperatorSet = useResolveOperatorSet();
  // Aggregate arrives type-erased; present only when the consumer supplied it.
  const aggregate = props.aggregate as
    DataViewAggregateConfig<unknown> | undefined;
  const sections = useDataViewSections(
    props.rows,
    props.fields,
    props.state,
    resolveOperatorSet,
    props.searchAccessor,
    {
      rowKey: props.rowKey,
      aggregate,
      now: props.now,
      groupOrder: props.groupOrder,
      rowsComplete: props.rowsComplete,
      sectioning: props.sectioning,
      openFolds: props.foldLines?.open,
      selectedRowId: props.selectedRowId,
    },
  );
  // Documented cast boundary: itemActions arrives type-erased.
  const itemActions = props.itemActions as
    ItemActionsDescriptor<unknown> | undefined;
  // Where every field goes (the surface's recipe and pins, the user's
  // Properties); sort / filter / search above keep using the full fields.
  const placement = usePlacement(
    props.fields,
    props.state.properties,
    props.placement,
    GALLERY_SLOTS,
  );
  const drawn = useMemo(() => drawnFields(placement), [placement]);

  // Documented cast boundary: creators arrives type-erased via render props.
  const creators = props.creators as CreateOption[] | undefined;
  const hover = props.rowHover;
  // Documented cast boundary: `options` is `viewOptions.gallery`, opaque to
  // the host.
  const options = props.options as GalleryViewOptions | undefined;
  // A card with no picture (`panel`, `tile`) draws its actions in one cluster.
  const pictureless = options?.card === "panel" || options?.card === "tile";
  // Every card has an at-rest chip (the resting actions); a cover card also
  // has the cover's primary button — a picture-less card has no cover to hold
  // it, so its primary joins the cluster and rests (`useItemActionZones`),
  // never dropped. Resolved unconditionally (hooks rules) BEFORE the early
  // empty-state return.
  const zones = useItemActionZones(itemActions, {
    hasPersistentSlot: true,
    hasPrimarySlot: !pictureless,
    editFields: drawn,
  });

  // Opening a card in place (`detail`, the list's shared `RowDetailOptions`).
  const detail = options?.detail;
  assertDetailOptions(options);
  const detailExclusive = options?.detailExclusive === true;
  // Under `detailExclusive` the ONE open card is kept view state of this
  // place; else each card's open state is its entry of the view's expand map
  // (the list's `detail` reads the same two homes).
  const [opened, setOpened] = useKept(galleryOpened, NOTHING_OPENED, {
    key: props.keep,
  });
  const expanded = props.expanded;
  const detailOpen = (key: string): boolean =>
    detail !== undefined &&
    (detailExclusive ? opened.detail === key : expanded?.[key] === true);
  const setExpanded = props.setExpanded;
  const toggleDetail = useEventCallback((key: string, open: boolean) => {
    if (detailExclusive) setOpened({ detail: open ? null : key });
    else setExpanded([{ id: key, expanded: !open }]);
  });
  // The card a move asked to show (`openNext`, `openRowId`): revealed — a
  // windowed section through `VirtualRows.revealKey`, a mounted card once
  // laid out.
  const root = useRef<HTMLDivElement | null>(null);
  const [revealKey, setRevealKey] = useState<string | null>(null);
  const showCard = useEventCallback((key: string, also?: string) => {
    if (detailExclusive) setOpened({ detail: key });
    else
      setExpanded([
        ...(also === undefined ? [] : [{ id: also, expanded: false }]),
        { id: key, expanded: true },
      ]);
    setRevealKey(key);
    requestAnimationFrame(() => {
      revealElement(
        root.current?.querySelector(`[data-row-key="${CSS.escape(key)}"]`),
        { block: "nearest", scope: "nearest" },
      );
    });
  });
  const collapsedSections = props.collapsedSections;
  const openNextDetail = useEventCallback(
    (
      key: string,
      rank: ((row: unknown) => number | null) | undefined,
    ): string | null => {
      const order = visibleSections(sections, collapsedSections).flatMap((s) =>
        s.key !== null && collapsedSections?.has(s.key) === true
          ? []
          : s.entries,
      );
      const next = nextDetailEntry(order, key, rank);
      if (next === undefined) return null;
      showCard(next.key, key);
      return next.key;
    },
  );
  // `openRowId`: opened and revealed once drawn, again each time the id
  // changes (never twice for one id, so closing it keeps it closed).
  const openRowId = options?.openRowId;
  const openRowDrawn =
    openRowId !== undefined &&
    sections.some((s) => s.entries.some((e) => entryRowKey(e) === openRowId));
  // A placed record opens at its first placement.
  const openRowAt =
    openRowId === undefined ? undefined : placedEntryKey(sections, openRowId);
  const openRowShown = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (openRowId === undefined) {
      openRowShown.current = undefined;
      return;
    }
    if (!openRowDrawn || openRowShown.current === openRowId) return;
    openRowShown.current = openRowId;
    if (openRowAt !== undefined) showCard(openRowAt);
  }, [openRowId, openRowAt, openRowDrawn, showCard]);

  const totalCount = sections.reduce((sum, s) => sum + s.count.n, 0);
  if (totalCount === 0) {
    return (
      <Stack align="center" justify="center" gap="md" className="py-xl">
        <Text as="div" variant="body" className="text-muted-foreground">
          {props.emptyState}
        </Text>
        <EmptyStateCreators creators={creators} />
      </Stack>
    );
  }

  // Hiding the cover field hides the covers; hiding a text field drops its
  // line.
  const covers = resolveCover(drawn, props.cover);
  const cardFields: CardFields<unknown> = cardFieldsOf(placement);
  const visualLead =
    cardFields.lead !== undefined &&
    placement.kinds.get(cardFields.lead.id) === "visual";
  const cardMin = CARD_MIN[props.density ?? "comfortable"];
  const panel = options?.card === "panel";
  const tile = options?.card === "tile";
  const poster = options?.card === "poster";
  const strip = options?.layout === "strip";
  const gridMin = panel ? PANEL_MIN : cardMin;

  // Single source of cell markup — shared by the plain and windowed branches.
  // Each card reads whether IT is hovered (`HoveredCell`): a hover re-renders
  // the card it enters and the one it leaves, never the grid.
  const renderCell = (cell: GalleryCell): ReactNode => (
    <DrawnAt rowKey={cell.key} section={cell.section}>
      <HoveredCell hover={hover} id={cell.rowKey}>
        {(hovered) => (
          // The card's reads follow it onto and off the screen (`LiveRowScope`).
          <LiveRowScope rowKey={cell.rowKey}>
            {renderCard(cell, hovered)}
          </LiveRowScope>
        )}
      </HoveredCell>
    </DrawnAt>
  );
  const renderCard = (
    { row, key, rowKey, aggregateCount, open }: GalleryCell,
    hovered: boolean,
  ): ReactNode => {
    const target = { row, hasChildren: props.hasChildren?.(rowKey) ?? false };
    const tone = props.rowTone?.(row);
    const hoverChange =
      hover === undefined
        ? {}
        : {
            onHoverChange: (inside: boolean) => hover.report(rowKey, inside),
          };
    const activation = cardActivation(
      detail !== undefined,
      props.rowActivation?.(row),
      () => toggleDetail(key, open),
    );
    if (open && detail !== undefined) {
      // The card opened in place: ONE full-width tile — the record's summary
      // (its mark, the card's text and tokens, every item action) over the
      // surface's detail.
      const controls: RowDetailControls<unknown> = {
        openNext: (rank) => openNextDetail(key, rank),
      };
      const thumb = covers.coverOf(row);
      return (
        <OpenCard
          rowKey={key}
          onClose={() => toggleDetail(key, true)}
          selected={rowKey === props.selectedRowId}
          dimmed={tone === "muted"}
          hovered={hovered}
          {...hoverChange}
          leading={
            cardFields.lead !== undefined ? (
              leadingSlot({
                field: cardFields.lead,
                row,
                resolveCell,
                resolveEditor,
                form: "cell",
                own: undefined,
              })
            ) : thumb !== null && !pictureless ? (
              <CoverFrame size="thumb" content={thumb} />
            ) : undefined
          }
          head={
            <CardMeta
              fields={cardFields}
              row={row}
              resolveCell={resolveCell}
              resolveEditor={resolveEditor}
              titleClassName={cn(rowToneClass(tone))}
              omitTokens
            />
          }
          tokens={
            cardFields.trail.length > 0 || cardFields.edge ? (
              <CardTokens
                fields={cardFields}
                row={row}
                resolveCell={resolveCell}
                resolveEditor={resolveEditor}
                spaced={false}
              />
            ) : undefined
          }
          actions={{
            atRest: zones.cluster.atRest?.(target),
            revealed: zones.cluster.revealed?.(target),
            primaryAtRest: zones.primary?.atRest?.(target),
            primaryRevealed: zones.primary?.revealed?.(target),
          }}
          detail={detail(row, controls)}
        />
      );
    }
    if (pictureless) {
      // The mark is the lead slot drawn as its cell (a visual or a state's
      // own cell) — beside the title on a panel, large above it on a tile —
      // never a cover.
      return (
        <PanelCard
          form={tile ? "tile" : "panel"}
          rowKey={key}
          selected={rowKey === props.selectedRowId}
          dimmed={tone === "muted"}
          hovered={hovered}
          {...hoverChange}
          onActivate={activation}
          expanded={detail !== undefined ? false : undefined}
          leading={leadingSlot({
            field: cardFields.lead,
            row,
            resolveCell,
            resolveEditor,
            form: "cell",
            own: undefined,
          })}
          head={
            <CardMeta
              fields={cardFields}
              row={row}
              resolveCell={resolveCell}
              resolveEditor={resolveEditor}
              titleClassName={cn(rowToneClass(tone))}
              omitTokens
              align={tile ? "center" : "start"}
            />
          }
          footer={
            cardFields.trail.length > 0 || cardFields.edge ? (
              <CardTokens
                fields={cardFields}
                row={row}
                resolveCell={resolveCell}
                resolveEditor={resolveEditor}
                spaced={false}
                align={tile ? "center" : "start"}
              />
            ) : undefined
          }
          actions={{
            atRest: zones.cluster.atRest?.(target),
            revealed: zones.cluster.revealed?.(target),
          }}
        />
      );
    }
    return (
      <DataCard
        rowKey={key}
        selected={rowKey === props.selectedRowId}
        dimmed={tone === "muted"}
        hovered={hovered}
        {...hoverChange}
        onActivate={activation}
        expanded={detail !== undefined ? false : undefined}
        cover={coverOf(
          covers.coverOf(row),
          visualLead
            ? leadingSlot({
                field: cardFields.lead,
                row,
                resolveCell,
                resolveEditor,
                form: "cell",
                own: undefined,
              })
            : undefined,
          // A poster's caption sits where the monogram would: its frame
          // stays the blank tint instead.
          poster ? null : titleText(cardFields, row),
        )}
        caption={
          poster ? (
            <CardMeta
              fields={cardFields}
              row={row}
              resolveCell={resolveCell}
              resolveEditor={resolveEditor}
              titleClassName={cn(rowToneClass(tone))}
              part="caption"
            />
          ) : undefined
        }
        // A non-visual lead (a state's glyph) and an aggregate representative's
        // `×N`: corner marks, top-left, clear of the action chip at top-right.
        badge={cornerBadge(
          visualLead
            ? undefined
            : leadingSlot({
                field: cardFields.lead,
                row,
                resolveCell,
                resolveEditor,
                form: placement.formOf("lead"),
                own: undefined,
              }),
          aggregateCount,
        )}
        actions={{
          atRest: zones.cluster.atRest?.(target),
          revealed: zones.cluster.revealed?.(target),
          primaryAtRest: zones.primary?.atRest?.(target),
          primaryRevealed: zones.primary?.revealed?.(target),
        }}
      >
        <CardMeta
          fields={cardFields}
          row={row}
          resolveCell={resolveCell}
          resolveEditor={resolveEditor}
          titleClassName={cn(rowToneClass(tone))}
          part={poster ? "body" : "all"}
        />
      </DataCard>
    );
  };

  // Whether the surface windows: on every card it holds, across its sections.
  const windowed = windowsSurface(sections, VIRTUALIZE_THRESHOLD);

  // Render one section's cells: plain auto-fill grid below the threshold, else
  // the lane-aware windowed grid — inside the section's `SectionBody` band, which
  // pays the owed inset and ends in the fold line.
  const renderSection = (
    section: DataViewSection<unknown>,
    cells: GalleryCell[],
  ): ReactNode => {
    // The cards that activate are the section's run of the focus walk.
    const stopKeys = cells.flatMap((c) =>
      detail === undefined && props.rowActivation?.(c.row) === undefined
        ? []
        : [c.key],
    );
    return (
      <SectionBody
        section={section}
        foldLines={props.foldLines}
        // `galleryBodyPadY` (default the `sm` rhythm). A grid's cards sit in the
        // band itself, so its top is at least the cover's hover lift: a lifted
        // cover never slides under the sticky header above. A strip pays the
        // lift inside its own scroller.
        className={strip ? "py-gallery-body" : "py-gallery-grid-body"}
      >
        {/* A section whose cards are all folded draws no grid — its header and
          fold line say everything. */}
        {cells.length === 0 ? null : strip ? (
          <GalleryStrip
            cells={cells}
            stopKeys={stopKeys}
            renderCell={renderCell}
          />
        ) : (
          <GalleryGrid
            section={section}
            stopKeys={stopKeys}
            placeholders={props.placeholders}
            cells={cells}
            cardMin={gridMin}
            renderCell={renderCell}
            windowed={windowed}
            revealKey={revealKey}
          />
        )}
      </SectionBody>
    );
  };

  const cellsOf = (section: DataViewSection<unknown>): GalleryCell[] =>
    section.entries.map((e) => ({
      row: e.row,
      key: e.key,
      section: section.key,
      rowKey: entryRowKey(e),
      aggregateCount: e.aggregateCount,
      open: detailOpen(e.key),
    }));

  // One focus group for the cards, joining the DataView's: one Tab stop (the
  // selected card, else the one focused last), the arrows by the grid's
  // geometry, Home / End to the ends — cards a window has not mounted too.
  // The root a move's reveal finds an opened card under (`display:
  // contents`: no box of its own).
  const focusGroup = (node: ReactNode): ReactNode => (
    <FocusGroup
      movement={GRID_MOVEMENT}
      preferred={
        props.selectedRowId === undefined
          ? undefined
          : placedEntryKey(sections, props.selectedRowId)
      }
    >
      <div ref={root} className="contents">
        <DrawnPlaces sections={sections} collapsed={props.collapsedSections}>
          {node}
        </DrawnPlaces>
      </div>
    </FocusGroup>
  );

  // Ungrouped: the single implicit section renders as one grid.
  if (sections.length === 1 && sections[0]!.key === null) {
    return focusGroup(renderSection(sections[0]!, cellsOf(sections[0]!)));
  }

  // Grouped: the shared pinned/stacking group-header chrome (identical to the
  // list's — the header is the same navigational aid whether the group holds rows
  // or cards). GroupedSections pays the owed inset too, so each header
  // sits on the same text edge as the grid body (which also reads `part-at-text`).
  return focusGroup(
    <GroupedSections
      sections={sections}
      collapsedSections={props.collapsedSections}
      selectedRowId={props.selectedRowId}
      setSectionCollapsed={props.setSectionCollapsed}
      sectionSummary={props.sectionSummary}
    >
      {(section) => renderSection(section, cellsOf(section))}
    </GroupedSections>,
  );
}

/**
 * `coverMonogram: hide` drops the monogram, leaving the blank tinted frame
 * (`show` by default).
 */
const MONOGRAM_HIDE_CLASS = "[@container_style(--cover-monogram:hide)]:hidden";

/** The row's title as text — what its monogram is made of — or `null` when
 *  the title field projects no non-blank string. */
function titleText(
  cardFields: CardFields<unknown>,
  row: unknown,
): string | null {
  const value = cardFields.title?.value?.(row);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** The cover's top-left corner marks: the lead's glyph, then `×N`. */
function cornerBadge(
  lead: ReactNode | undefined,
  aggregateCount: number | undefined,
): ReactNode | undefined {
  const count =
    aggregateCount && aggregateCount > 1 ? (
      <Badge variant="muted">{`×${aggregateCount}`}</Badge>
    ) : undefined;
  if (lead === undefined) return count;
  return (
    <Inline gap="xs" align="center">
      {lead}
      {count}
    </Inline>
  );
}

/**
 * What a card's frame shows: the row's cover, else — when the lead is a
 * visual (the avatar) — its cell centred on the tint, else a monogram of the
 * row's title (its first letter on a tile tinted by the title's own colour,
 * the `Avatar` auto-colour, at the frame's bottom-left), else nothing (the
 * blank tinted frame).
 */
function coverOf(
  cover: CoverContent | null,
  lead: ReactNode | undefined,
  title: string | null,
): CoverContent | null {
  if (cover !== null) return cover;
  if (lead !== undefined) {
    return {
      kind: "node",
      node: <Center className="size-full">{lead}</Center>,
    };
  }
  if (title === null) return null;
  return {
    kind: "node",
    node: (
      <Stack
        gap="none"
        justify="end"
        align="start"
        data-cover-monogram=""
        className={cn("size-full p-md", MONOGRAM_HIDE_CLASS)}
      >
        <ControlSizeProvider size="lg">
          <Avatar shape="squircle" fallbackGlyph={title} fallbackKey={title} />
        </ControlSizeProvider>
      </Stack>
    ),
  };
}

/**
 * One section's card grid: the plain auto-fill grid up to the threshold, the
 * lane-aware windowed grid above it. Its own component, so each band measures
 * its own column count and records its own phase (`useGridPhase`): while the
 * read's pages above it are placeholders, the band starts with as many empty
 * spacer cells as keep every card in the column it was drawn in — a release
 * or a landing never reflows the cards below it. The spacers carry no
 * `data-row-key`, so the viewport, anchoring and selection never see them.
 */
function GalleryGrid({
  section,
  stopKeys,
  placeholders,
  cells,
  cardMin,
  renderCell,
  windowed,
  revealKey,
}: {
  section: DataViewSection<unknown>;
  /** The cards that are focus stops, in order: the section's run of the walk. */
  stopKeys: readonly string[];
  placeholders: DataViewPagePlaceholders | undefined;
  cells: GalleryCell[];
  cardMin: string;
  renderCell: (cell: GalleryCell) => ReactNode;
  /** Whether the SURFACE windows (its whole card count against the threshold). */
  windowed: boolean;
  /** The card a move opened (`openNext`, `openRowId`), scrolled into view
   *  when its line is not mounted. */
  revealKey: string | null;
}): ReactNode {
  useDataViewSectionStops(stopKeys);
  const phase = useGridPhase(
    section,
    placeholders,
    cells.map((c) => c.key),
  );
  // Live column count (read off the probe grid's resolved tracks) — in both
  // branches when the band pages, so the pad is right in the render a release
  // happens in.
  const { probeRef, columns } = useGridColumns();
  const probe =
    windowed || phase.paged ? (
      <Grid
        ref={probeRef}
        aria-hidden
        minCellWidth={cardMin}
        gap="none"
        className={cn("h-0", GRID_GAP)}
      />
    ) : null;
  // An open card is a line of its own across the full width, the cards
  // after it restarting at column 0 — as the plain grid's spanning cell does.
  const lines = windowed ? phase.lines(cells, columns, isOpenCell) : [];
  if (!windowed) {
    const pad = phase.pad(columns);
    return (
      <>
        {probe}
        <Grid minCellWidth={cardMin} gap="none" className={GRID_GAP}>
          {Array.from({ length: pad }, (_, i) => (
            <div key={`::pad:${i}`} aria-hidden data-grid-pad="" />
          ))}
          {cells.map((cell) => (
            <div key={cell.key} className="contents">
              {renderCell(cell)}
            </div>
          ))}
        </Grid>
      </>
    );
  }
  return (
    <>
      {probe}
      {columns > 0 ? (
        <VirtualRows<GridLine<GalleryCell>>
          items={lines}
          // The window's items are lines: a card to reveal is its line's.
          revealKey={
            revealKey === null
              ? null
              : (lines.find((l) => l.cells.some((c) => c?.key === revealKey))
                  ?.key ?? null)
          }
          estimateSize={LINE_ESTIMATE_PX}
          getKey={(line) => line.key}
          // A line draws its cards: the reveal and the focused card's pin find
          // the line by any of them.
          focusKeys={lineFocusKeys}
        >
          {(line) =>
            line.full === true ? (
              // The open card's line: the tile alone, the same row gap under it.
              <div className="pb-gallery">
                {line.cells.map((cell) =>
                  cell === null ? null : (
                    <div key={cell.key} className="contents">
                      {renderCell(cell)}
                    </div>
                  ),
                )}
              </div>
            ) : (
              // Each windowed line is its own one-row grid, so the row gap is
              // the line's bottom padding (`pb-gallery`, the same token).
              <Grid
                cols={columns}
                gap="none"
                className="gap-x-gallery pb-gallery"
              >
                {line.cells.map((cell, i) =>
                  cell === null ? (
                    <div key={`::pad:${i}`} aria-hidden data-grid-pad="" />
                  ) : (
                    <div key={cell.key} className="contents">
                      {renderCell(cell)}
                    </div>
                  ),
                )}
              </Grid>
            )
          }
        </VirtualRows>
      ) : null}
    </>
  );
}

/**
 * One section's cards as a single row scrolling sideways (`layout: "strip"`):
 * each card at the strip's fixed width (`w-gallery-strip-card`), the strip's
 * own gap between them. Never windowed — a strip is a short set's filmstrip.
 * The scroller clips both axes once it scrolls one, so the room a cover's
 * hover lift needs is paid inside it (`pt-cover-lift`, the `coverLift` token —
 * derived, so a theme's lift always fits).
 */
function GalleryStrip({
  cells,
  stopKeys,
  renderCell,
}: {
  cells: GalleryCell[];
  stopKeys: readonly string[];
  renderCell: (cell: GalleryCell) => ReactNode;
}): ReactNode {
  useDataViewSectionStops(stopKeys);
  return (
    <Scroll axis="x" className="pt-cover-lift pb-2xs">
      <Stack
        direction="row"
        gap="none"
        align="start"
        className="w-max gap-x-gallery-strip px-2xs"
      >
        {cells.map((cell) => (
          <div
            key={cell.key}
            className={cn("w-gallery-strip-card", rigidClass())}
          >
            {renderCell(cell)}
          </div>
        ))}
      </Stack>
    </Scroll>
  );
}

/** One card's hovered state, read where the card is drawn. */
function HoveredCell({
  hover,
  id,
  children,
}: {
  hover: LinkedHover | undefined;
  id: string;
  children: (hovered: boolean) => ReactNode;
}): ReactNode {
  return children(useIsHovered(hover, id));
}

/**
 * The options' own consistency, checked where they are read: `detail` opens on
 * activation in a gallery (a card has no glyph place for a disclosure), and
 * only in the grid layout (a strip has no full width to open into).
 */
function assertDetailOptions(options: GalleryViewOptions | undefined): void {
  if (options === undefined) return;
  const opens = options.detail !== undefined;
  for (const key of [
    "detailOnActivate",
    "detailExclusive",
    "openRowId",
  ] as const) {
    if (options[key] !== undefined && options[key] !== false && !opens)
      throw new Error(
        `data-view gallery: \`${key}\` needs a \`detail\` to open`,
      );
  }
  if (!opens) return;
  if (options.detailOnActivate !== true)
    throw new Error(
      "data-view gallery: `detail` needs `detailOnActivate` — a card has no glyph place for a disclosure, so activating it is what opens it",
    );
  if (options.layout === "strip")
    throw new Error(
      "data-view gallery: `detail` needs the grid layout — a strip has no full width to open a card into",
    );
}

/**
 * The card's one activation: the surface's, or — with `detail` — the toggle
 * of its own detail (never both: two answers to one click, as in the list).
 */
function cardActivation(
  opens: boolean,
  surface: StopActivation | undefined,
  toggle: Activation,
): StopActivation | Activation | undefined {
  if (!opens) return surface;
  if (surface !== undefined)
    throw new Error(
      "data-view gallery: `detailOnActivate` makes the card's activation its detail's toggle — the surface activates it too",
    );
  return toggle;
}
