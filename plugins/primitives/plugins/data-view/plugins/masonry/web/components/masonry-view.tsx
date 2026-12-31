import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { LiveRowScope } from "@plugins/network/plugins/live/web";
import { pageStylesApplied } from "@plugins/primitives/plugins/dom/plugins/page-styles/web";
import {
  FocusGroup,
  useFocusReveal,
  useTabStopKey,
} from "@plugins/primitives/plugins/dom/plugins/focus-group/web";
import type {
  Movement,
  Rect,
} from "@plugins/primitives/plugins/dom/plugins/focus-group/core";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Clip } from "@plugins/primitives/plugins/css/plugins/clip/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Inline } from "@plugins/primitives/plugins/css/plugins/inline/web";
import {
  actOn,
  findScrollParent,
  watchScrollOwner,
  type ScrollOwner,
} from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import { usePageStylesApplied } from "@plugins/primitives/plugins/dom/plugins/page-styles/web";
import {
  clientWidthPx,
  useResizeObserver,
} from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import {
  useEventCallback,
  useLatestRef,
} from "@plugins/primitives/plugins/latest-ref/web";
import {
  CardMeta,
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
  useDataViewSectionStops,
  useIsHovered,
  useItemActionZones,
  usePlacement,
  useResolveCell,
  useResolveCellEditor,
  useResolveOperatorSet,
  type CardFields,
  type CreateOption,
  type DataViewAggregateConfig,
  type DataViewRenderProps,
  type DataViewSection,
  type ItemActionsDescriptor,
  type ItemActionZones,
} from "@plugins/primitives/plugins/data-view/web";
import {
  windowsSurface,
  type CoverContent,
  type DataViewPagePlaceholders,
  type FieldDef,
  type ViewSlots,
  entryRowKey,
  placedEntryKey,
} from "@plugins/primitives/plugins/data-view/core";
import {
  MASONRY_ZOOM_DEFAULT,
  clampZoom,
  masonryGeometry,
  radiusOf,
  tileSpan,
  type MasonryStage,
  type MasonryViewOptions,
} from "../../core";
import {
  flushLiveZoom,
  liveZoomOf,
  setLiveZoom,
  subscribeLiveZoom,
  useLiveZoom,
} from "../internal/zoom-store";
import { useMasonryLayout } from "../internal/use-masonry-layout";
import { useMasonryWindow } from "../internal/use-masonry-window";
import {
  createGestureMark,
  useZoomGestures,
} from "../internal/use-zoom-gestures";
import { MasonryTile } from "./masonry-tile";

/** Above this many tiles — the surface's, every section's — the bands window
 *  (the gallery's threshold). Below it every tile is drawn. */
const WINDOW_ABOVE = 60;

/**
 * The slots a tile draws: its lead (a visual is the picture of a coverless
 * row, anything else a corner glyph), and the caption written on the picture
 * on hover — the title with its marks, then the subtitle.
 */
export const MASONRY_SLOTS: ViewSlots = {
  lead: { capacity: 1, form: "glyph" },
  title: { capacity: 1 },
  afterTitle: {},
  line2: {},
};

/** One tile: a data row and its precomputed key. */
interface MasonryCell {
  row: unknown;
  /** The tile's own key (a placement's, under a multi-valued group-by). */
  key: string;
  /** The record's key (`entryRowKey`): selection, `hasChildren`, its reads. */
  rowKey: string;
  aggregateCount?: number;
}

/**
 * What every tile of the view draws with: read once per view render, so a
 * scroll (which re-renders a band, never the view) hands each tile the same
 * object and a tile that stays mounted does not render again.
 */
interface TileContext {
  rowActivation: DataViewRenderProps<unknown>["rowActivation"];
  rowTone: DataViewRenderProps<unknown>["rowTone"];
  hasChildren: DataViewRenderProps<unknown>["hasChildren"];
  rowHover: DataViewRenderProps<unknown>["rowHover"];
  resolveCell: ReturnType<typeof useResolveCell>;
  resolveEditor: ReturnType<typeof useResolveCellEditor>;
  placement: ReturnType<typeof usePlacement<unknown>>;
  cardFields: CardFields<unknown>;
  covers: ReturnType<typeof resolveCover<unknown>>;
  visualLead: boolean;
  zones: ItemActionZones<unknown>;
  renderTile: MasonryViewOptions["renderTile"];
  zoom: number;
  radius: number;
}

/**
 * The masonry view: every row a tile in shortest-column placement, its
 * height from its picture's aspect ratio (`options.size`), the columns as
 * wide as the zoom asks. The zoom (70–480 px, the view's own config option)
 * is set by the Thumbnail size setting, ⌘-scroll or a pinch; zoomed out it
 * turns dense (square crops), then a contact sheet (hairline gaps, no
 * chrome). Grouped, each section is its own band under the shared group
 * headers; above {@link WINDOW_ABOVE} tiles each band draws only the tiles
 * near the screen. A paged read's released head moves no tile
 * (`useMasonryLayout`).
 *
 * `rows`/`fields`/`options` arrive type-erased as `unknown`; this is the
 * documented re-cast boundary for the view child.
 */
export function MasonryView(props: DataViewRenderProps<unknown>): ReactNode {
  const resolveCell = useResolveCell();
  const resolveEditor = useResolveCellEditor();
  const resolveOperatorSet = useResolveOperatorSet();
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
  const itemActions = props.itemActions as
    ItemActionsDescriptor<unknown> | undefined;
  const placement = usePlacement(
    props.fields,
    props.state.properties,
    props.placement,
    MASONRY_SLOTS,
  );
  const drawn = useMemo(() => drawnFields(placement), [placement]);
  const zones = useItemActionZones(itemActions, {
    hasPersistentSlot: true,
    hasPrimarySlot: true,
    editFields: drawn,
  });
  // Documented cast boundary: `options` is `viewOptions.masonry` under the
  // instance's own config options, opaque to the host.
  const options = props.options as MasonryViewOptions | undefined;

  // The zoom: a gesture's live value, else the saved one.
  const keep = props.keep;
  const live = useLiveZoom(keep);
  const zoom = clampZoom(live ?? options?.zoom ?? MASONRY_ZOOM_DEFAULT);
  // `updateViewOptions` is bound to this view: a save landing after the
  // surface switched views (the debounce, the flush on leaving) writes here.
  const updateViewOptions = props.updateViewOptions;
  const setZoom = useEventCallback((z: number) =>
    setLiveZoom(keep, z, (saved) => updateViewOptions({ zoom: saved })),
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const [gesture] = useState(createGestureMark);
  useZoomGestures(rootRef, zoom, setZoom, gesture);
  // A zoom set from elsewhere (the Thumbnail size slider) keeps the tile at
  // the top of the screen where it is; a gesture has set its own anchor.
  useEffect(
    () =>
      subscribeLiveZoom(keep, () => {
        // A save hands the value back to the config: nothing moved.
        if (liveZoomOf(keep) === undefined || gesture.recent()) return;
        const top = topTileOf(rootRef.current);
        if (top) actOn(top);
      }),
    [keep, gesture],
  );
  // A view leaving mid-gesture still saves where it was.
  useEffect(() => () => flushLiveZoom(keep), [keep]);

  const aspectOf = useMemo(
    () => aspectReader(props.fields, options?.size),
    [props.fields, options?.size],
  );

  const covers = useMemo(
    () => resolveCover(drawn, props.cover),
    [drawn, props.cover],
  );
  const cardFields: CardFields<unknown> = useMemo(
    () => cardFieldsOf(placement),
    [placement],
  );
  const visualLead =
    cardFields.lead !== undefined &&
    placement.kinds.get(cardFields.lead.id) === "visual";
  const radius = radiusOf(zoom);
  const ctx = useMemo<TileContext>(
    () => ({
      rowActivation: props.rowActivation,
      rowTone: props.rowTone,
      hasChildren: props.hasChildren,
      rowHover: props.rowHover,
      resolveCell,
      resolveEditor,
      placement,
      cardFields,
      covers,
      visualLead,
      zones,
      renderTile: options?.renderTile,
      zoom,
      radius,
    }),
    // The selection is not in it (read per band): a selection moving
    // re-renders two tiles, not every one.
    [
      props.rowActivation,
      props.rowTone,
      props.hasChildren,
      props.rowHover,
      resolveCell,
      resolveEditor,
      placement,
      cardFields,
      covers,
      visualLead,
      zones,
      options?.renderTile,
      zoom,
      radius,
    ],
  );

  const creators = props.creators as CreateOption[] | undefined;
  const totalCount = sections.reduce((sum, s) => sum + s.count.n, 0);
  if (totalCount === 0) {
    return (
      // The root stays the same element: the zoom gestures listen on it.
      <div ref={rootRef}>
        <Stack align="center" justify="center" gap="md" className="py-xl">
          <Text as="div" variant="body" className="text-muted-foreground">
            {props.emptyState}
          </Text>
          <EmptyStateCreators creators={creators} />
        </Stack>
      </div>
    );
  }

  const windowed = windowsSurface(sections, WINDOW_ABOVE);
  // The question the rows answer (search, filter, sort, grouping, fold): a
  // new one is a new set of rows, laid out from scratch.
  const { sort, query: search, filter, groupBy, fold } = props.state;
  const query = JSON.stringify([sort, search, filter, groupBy, fold]);
  const cellsOf = (section: DataViewSection<unknown>): MasonryCell[] =>
    section.entries.map((e) => ({
      row: e.row,
      key: e.key,
      rowKey: entryRowKey(e),
      aggregateCount: e.aggregateCount,
    }));
  const renderSection = (section: DataViewSection<unknown>): ReactNode => {
    const cells = cellsOf(section);
    return (
      <SectionBody
        section={section}
        foldLines={props.foldLines}
        className="py-gallery-body"
      >
        {cells.length === 0 ? null : (
          <MasonryBand
            section={section}
            placeholders={props.placeholders}
            cells={cells}
            ctx={ctx}
            selectedRowId={props.selectedRowId}
            windowed={windowed}
            aspectOf={aspectOf}
            query={query}
          />
        )}
      </SectionBody>
    );
  };

  // One focus group for the tiles, joining the DataView's: one Tab stop (the
  // selected tile, else the one focused last), the arrows by each band's
  // layout, Home / End to the ends — tiles its window has not drawn too.
  return (
    <FocusGroup
      preferred={
        props.selectedRowId === undefined
          ? undefined
          : placedEntryKey(sections, props.selectedRowId)
      }
    >
      <div ref={rootRef}>
        <DrawnPlaces sections={sections} collapsed={props.collapsedSections}>
          {sections.length === 1 && sections[0]!.key === null ? (
            renderSection(sections[0]!)
          ) : (
            <GroupedSections
              sections={sections}
              collapsedSections={props.collapsedSections}
              selectedRowId={props.selectedRowId}
              setSectionCollapsed={props.setSectionCollapsed}
              sectionSummary={props.sectionSummary}
            >
              {(section) => renderSection(section)}
            </GroupedSections>
          )}
        </DrawnPlaces>
      </div>
    </FocusGroup>
  );
}

/**
 * One section's tiles: its own width, layout, window and paged phase. The
 * band is exactly as tall as its tallest column; each tile is placed by the
 * layout's numbers, so nothing is measured but the band's width.
 */
function MasonryBand({
  section,
  placeholders,
  cells,
  ctx,
  selectedRowId,
  windowed,
  aspectOf,
  query,
}: {
  section: DataViewSection<unknown>;
  placeholders: DataViewPagePlaceholders | undefined;
  cells: MasonryCell[];
  ctx: TileContext;
  selectedRowId: string | null | undefined;
  windowed: boolean;
  aspectOf: (row: unknown) => number;
  /** The question the rows answer: a new one lays the band out afresh. */
  query: string;
}): ReactNode {
  const zoom = ctx.zoom;
  const bandRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useResizeObserver(
    bandRef,
    () => {
      const el = bandRef.current;
      if (el) setWidth(clientWidthPx(el));
    },
    { beforePaint: true },
  );
  const geometry = masonryGeometry(width, zoom);
  const keys = useMemo(() => cells.map((c) => c.key), [cells]);
  const aspects = useMemo(
    () => cells.map((c) => aspectOf(c.row)),
    [cells, aspectOf],
  );
  const placement = useMasonryLayout(
    section,
    placeholders,
    keys,
    aspects,
    geometry,
    query,
    () => readerLineOf(bandRef.current),
  );
  const layout = placement.layout;

  // On a scroller the scroll owner owns, the owner keeps the reader's tile
  // by its key — drawn or not: the band is its region, placing every tile
  // from the layout's numbers (`at`) — and the band writes nothing itself.
  // Heard as the owner comes and goes: it attaches in a layout effect that
  // may run after the band's first one.
  const styled = usePageStylesApplied();
  const [owner, setOwner] = useState<ScrollOwner | null>(null);
  useLayoutEffect(() => {
    const band = bandRef.current;
    if (!band || !styled) return;
    return watchScrollOwner(findScrollParent(band), setOwner);
  }, [styled]);

  const { range, redraw } = useMasonryWindow(bandRef, layout, windowed);

  // Each tile's index by its key: the owner's region places tiles by it, and
  // the band's tiles that activate are its run of the focus walk, in data
  // order; the arrows read where each tile is from the layout's numbers (the
  // DOM is in order of top, and most tiles are not drawn).
  const indexOf = useMemo(
    () => new Map(keys.map((key, i) => [key, i])),
    [keys],
  );

  // The band as the owner's region: a tile is placed by the layout's own
  // numbers (never its rect, which a hover lift transforms), drawn or not,
  // and the window is cut again for each of the owner's writes before paint.
  const latestAt = useLatestRef((key: string): number | null => {
    const i = indexOf.get(key);
    return i === undefined ? null : layout.top[i]!;
  });
  useLayoutEffect(() => {
    const band = bandRef.current;
    if (owner === null || band === null) return;
    const located = owner.locate(band, {
      attr: "data-row-key",
      at: (key) => latestAt.current(key),
      wrote: redraw,
    });
    return () => located.release();
  }, [owner, latestAt, redraw]);

  const rowActivation = ctx.rowActivation;
  const stopKeys = useMemo(
    () =>
      cells.flatMap((c) =>
        rowActivation?.(c.row) === undefined ? [] : [c.key],
      ),
    [cells, rowActivation],
  );
  const movement = useMemo<Movement>(
    () => ({
      kind: "grid",
      rect: (key): Rect | undefined => {
        const i = indexOf.get(key);
        if (i === undefined) return undefined;
        const span = tileSpan(layout, i);
        return {
          x: span.left,
          y: layout.top[i]!,
          w: span.width,
          h: layout.height[i]!,
        };
      },
    }),
    [indexOf, layout],
  );
  useDataViewSectionStops(stopKeys, movement);
  // A key moving to a tile the window does not draw draws it (its stop then
  // takes focus and scrolls it in — the window follows the scroll); so does
  // the group's tab stop landing on one (a selection far down). The tab stop
  // is drawn wherever the reader scrolls, so focus never falls off the page.
  const [pinned, setPinned] = useState<string | null>(null);
  useFocusReveal({
    has: (key) => indexOf.has(key),
    reveal: setPinned,
    keep: setPinned,
    element: () => bandRef.current,
  });
  const tabStop = useTabStopKey();

  const tiles: ReactNode[] = [];
  if (width > 0) {
    const { stage } = layout.geometry;
    const draw = (i: number) => {
      const cell = cells[i]!;
      const span = tileSpan(layout, i);
      tiles.push(
        <DrawnAt key={cell.key} rowKey={cell.key} section={section.key}>
          <MasonryCellView
            ctx={ctx}
            cell={cell}
            left={span.left}
            top={layout.top[i]!}
            width={span.width}
            height={layout.height[i]!}
            stage={stage}
            selected={cell.rowKey === selectedRowId}
          />
        </DrawnAt>,
      );
    };
    const drawn = new Set<number>();
    for (let k = range.start; k < range.end; k++) {
      const i = layout.byTop[k]!;
      drawn.add(i);
      draw(i);
    }
    for (const key of new Set([pinned, tabStop.get()])) {
      const i = key === null ? undefined : indexOf.get(key);
      if (i !== undefined && !drawn.has(i)) draw(i);
    }
  }
  return (
    <div
      ref={bandRef}
      // The paged test harness lays a placed view out by this mark
      // (`data-view/web/testing`, PagedLayout `placed`).
      data-placed-region=""
      className="relative"
      style={{ height: width > 0 ? layout.totalHeight : undefined }}
    >
      {tiles}
    </div>
  );
}

/**
 * One tile, memoized: its inputs are the view's {@link TileContext}, its cell
 * and plain numbers, so a band re-cutting its window renders only the tiles
 * that come into it.
 */
const MasonryCellView = memo(function MasonryCellView({
  ctx,
  cell,
  left,
  top,
  width,
  height,
  stage,
  selected,
}: {
  ctx: TileContext;
  cell: MasonryCell;
  left: number;
  top: number;
  width: number;
  height: number;
  stage: MasonryStage;
  selected: boolean;
}): ReactNode {
  const { cardFields, resolveCell, resolveEditor, visualLead, zones } = ctx;
  const { row, key, rowKey, aggregateCount } = cell;
  const hover = ctx.rowHover;
  const hovered = useIsHovered(hover, rowKey);
  const target = { row, hasChildren: ctx.hasChildren?.(rowKey) ?? false };
  const tone = ctx.rowTone?.(row);
  const lead =
    cardFields.lead === undefined
      ? undefined
      : leadingSlot({
          field: cardFields.lead,
          row,
          resolveCell,
          resolveEditor,
          form: visualLead ? "cell" : ctx.placement.formOf("lead"),
          own: undefined,
        });
  const picture = ctx.renderTile ? (
    <Clip className="size-full rounded-inherit">
      {ctx.renderTile(row, { zoom: ctx.zoom, stage, width, height })}
    </Clip>
  ) : (
    <CoverFrame
      size={stage === "sheet" ? "sheet" : "fill"}
      content={coverOf(ctx.covers.coverOf(row), visualLead ? lead : undefined)}
    />
  );
  return (
    <LiveRowScope rowKey={rowKey}>
      <MasonryTile
        rowKey={key}
        left={left}
        top={top}
        width={width}
        height={height}
        radius={ctx.radius}
        stage={stage}
        onActivate={ctx.rowActivation?.(row)}
        selected={selected}
        hovered={hovered}
        {...(hover === undefined
          ? {}
          : {
              onHoverChange: (inside: boolean) => hover.report(rowKey, inside),
            })}
        dimmed={tone === "muted"}
        picture={picture}
        caption={
          cardFields.title !== undefined || cardFields.line2.length > 0 ? (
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
        badge={cornerBadge(visualLead ? undefined : lead, aggregateCount)}
        actions={{
          atRest: zones.cluster.atRest?.(target),
          revealed: zones.cluster.revealed?.(target),
          primaryAtRest: zones.primary?.atRest?.(target),
          primaryRevealed: zones.primary?.revealed?.(target),
        }}
      />
    </LiveRowScope>
  );
});

/**
 * How a row's aspect ratio (height over width) is read: from the two size
 * fields the view names, else every tile is square. A field the schema lacks
 * throws — a misspelt id must not silently square every picture.
 */
function aspectReader(
  fields: readonly FieldDef<unknown>[],
  size: MasonryViewOptions["size"],
): (row: unknown) => number {
  if (size === undefined) return () => 1;
  const field = (id: string): FieldDef<unknown> => {
    const f = fields.find((x) => x.id === id);
    if (!f)
      throw new Error(
        `masonry: options.size names field "${id}", which the schema does not have`,
      );
    return f;
  };
  const w = field(size.width);
  const h = field(size.height);
  return (row) => {
    const wv = Number(w.value?.(row));
    const hv = Number(h.value?.(row));
    return wv > 0 && hv > 0 ? hv / wv : 1;
  };
}

/**
 * The reader's line over a band: its scroller's top edge, in px from the
 * band's top as drawn (negative while the band's top is below it). `null`
 * when nothing is drawn to read it from: before the band is mounted, or
 * while the page's stylesheet is pending (the page is not laid out, and its
 * scroller not known).
 */
function readerLineOf(band: HTMLElement | null): number | null {
  if (!band || !pageStylesApplied()) return null;
  const scroller = findScrollParent(band);
  const edge =
    scroller === document.scrollingElement ||
    scroller === document.documentElement
      ? 0
      : scroller.getBoundingClientRect().top + scroller.clientTop;
  return edge - band.getBoundingClientRect().top;
}

/**
 * The tile at the top of the screen, as a zoom's anchor: the first tile
 * whose bottom is below the scroller's top edge.
 */
function topTileOf(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  const scroller = findScrollParent(root);
  const edge =
    scroller === document.scrollingElement ||
    scroller === document.documentElement
      ? 0
      : scroller.getBoundingClientRect().top;
  let best: { el: HTMLElement; top: number } | null = null;
  // Tiles only: a page placeholder carries a row key too, and is in no band.
  for (const el of root.querySelectorAll<HTMLElement>(
    "[data-row-key]:not([data-page-placeholder])",
  )) {
    const rect = el.getBoundingClientRect();
    if (rect.bottom <= edge) continue;
    if (best === null || rect.top < best.top) best = { el, top: rect.top };
  }
  return best?.el ?? null;
}

/** What a tile's frame shows: the row's cover, else its visual lead (the
 *  avatar) centred on the tint, else the tint alone. */
function coverOf(
  cover: CoverContent | null,
  lead: ReactNode | undefined,
): CoverContent | null {
  if (cover !== null) return cover;
  if (lead === undefined) return null;
  return { kind: "node", node: <Center className="size-full">{lead}</Center> };
}

/** The tile's top-left corner marks: the lead's glyph, then `×N`. */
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
