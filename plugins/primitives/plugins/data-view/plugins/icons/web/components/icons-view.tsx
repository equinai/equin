import { LiveRowScope } from "@plugins/network/plugins/live/web";
import { useMemo, useRef, type ReactNode, type Ref } from "react";
import type { Hook } from "@plugins/framework/plugins/hook-value/core";
import type { Activation } from "@plugins/primitives/plugins/link-gesture/core";
import type { StopActivation } from "@plugins/primitives/plugins/dom/plugins/focus-group/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import type { IconRef } from "@plugins/ui/plugins/icons/core";
import {
  ControlSizeProvider,
  cn,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { useFlowMotion } from "@plugins/primitives/plugins/css/plugins/motion/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import type { SpaceStep } from "@plugins/primitives/plugins/css/plugins/space-ramp/core";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import {
  RowActions,
  rowActionsAnchor,
} from "@plugins/primitives/plugins/row-actions/web";
import {
  Avatar,
  AvatarPresentationProvider,
} from "@plugins/primitives/plugins/avatar/web";
import { VirtualRows } from "@plugins/primitives/plugins/virtual-rows/web";
import {
  RankReorderProvider,
  useRankSortableItem,
} from "@plugins/primitives/plugins/rank-reorder/web";
import type { Rank } from "@plugins/primitives/plugins/rank/core";
import {
  FieldCell,
  DrawnAt,
  DrawnPlaces,
  GroupedSections,
  SectionBody,
  leadingSlot,
  usePlacement,
  useDataViewSections,
  useResolveCell,
  useResolveCellEditor,
  useResolveOperatorSet,
  useGridPhase,
  useDataViewRowStop,
  useDataViewSectionStops,
  rowStopElementProps,
  useItemActionZones,
  type DataViewRenderProps,
  type DataViewRowEntry,
  type DataViewDensity,
  type DataViewSection,
  type FieldDef,
  type GridLine,
  type ItemActionsDescriptor,
  type ManualOrderConfig,
} from "@plugins/primitives/plugins/data-view/web";
import {
  windowsSurface,
  type DataViewPagePlaceholders,
  type ViewSlots,
  entryRowKey,
  placedEntryKey,
} from "@plugins/primitives/plugins/data-view/core";
import type { IconsViewOptions } from "../../core";
import { useIconColumns } from "./use-icon-columns";
import {
  FocusGroup,
  useJoinedRef,
} from "@plugins/primitives/plugins/dom/plugins/focus-group/web";
import type { Movement } from "@plugins/primitives/plugins/dom/plugins/focus-group/core";

/** Above this tile count a section windows its grid, one measured lane per
 *  windowed row. Smaller launchers keep the plain grid. */
const VIRTUALIZE_THRESHOLD = 120;

/** A tile is its face — a visual lead, filling the squircle — and its name. */
export const ICONS_SLOTS: ViewSlots = {
  lead: { capacity: 1, kinds: ["visual"] },
  title: { capacity: 1 },
};

/**
 * The grid's geometry per density, on every grid (and the probe) rather than
 * the view root: a container query styles the container's DESCENDANTS, never
 * the container. The view starts flush: space above the first row belongs to
 * whatever sits there (a toolbar arrangement's `spaceBelow`).
 *
 * - comfortable (a page): 116px columns, 72px tiles, `lg` column gap; under
 *   760px of view width 92px columns, 60px tiles, `sm` column gap. Rows `2xl`
 *   apart.
 * - compact (a popover): 72px columns, 36px tiles, `2xs` column gap, rows `xs`
 *   apart, at any width — four columns fit a `picker` popover.
 *
 * `gap` is the grid's own (row) gap; `gap-x-*` in `classes` refines only the
 * column axis. `tileGap` / `tilePad` space the tile and its caption.
 */
const GEOMETRY = {
  comfortable: {
    classes: cn(
      "gap-x-lg [--icons-cell:116px] [--icons-tile:72px]",
      "@max-[760px]/icons:gap-x-sm @max-[760px]/icons:[--icons-cell:92px] @max-[760px]/icons:[--icons-tile:60px]",
    ),
    gap: "2xl",
    tileGap: "md",
    tilePad: "rounded-xl px-xs pt-md pb-sm",
    laneEstimate: 152,
    lanePad: "pb-2xl",
  },
  compact: {
    classes: "gap-x-2xs [--icons-cell:72px] [--icons-tile:36px]",
    gap: "xs",
    tileGap: "xs",
    tilePad: "rounded-lg px-2xs py-sm",
    laneEstimate: 84,
    lanePad: "pb-xs",
  },
} as const satisfies Record<DataViewDensity, Geometry>;

/**
 * A menu's grid (`IconsViewOptions.menu`): its columns share the view's width
 * (`Grid cols`), 40px tiles, `2xs` gaps both ways, each cell a rounded target
 * `sm` tall above and below its tile.
 */
const MENU_GEOMETRY = {
  classes: "[--icons-tile:2.5rem]",
  gap: "2xs",
  tileGap: "xs",
  tilePad: "rounded-lg py-sm",
  laneEstimate: 72,
  lanePad: "pb-2xs",
} as const satisfies Geometry;

interface Geometry {
  classes: string;
  gap: SpaceStep;
  tileGap: SpaceStep;
  tilePad: string;
  laneEstimate: number;
  /** A windowed lane's bottom padding — the row gap between lanes. */
  lanePad: string;
}

/** How a grid lays its columns: a menu's fixed count, else fixed-width cells —
 *  centred, or held at the start edge (grouped). */
type GridColumns =
  { cols: number } | { cellWidth: string; justify: "center" | "start" };

const CELL_WIDTH = "var(--icons-cell)";

/** How the arrows move between tiles: ←/→ along the tiles, ↑/↓ to the tile
 *  above / below, measured from the laid-out boxes (any column count, across
 *  sections). */
const GRID_MOVEMENT: Movement = { kind: "grid" };

/** The add tile's key in the focus walk: no row's (a row key never starts
 *  with `::`, the grid's spacers' prefix). */
const ADD_TILE_KEY = "::add-tile";

/** A windowed lane's focus stops: its tiles (spacers are none). */
const laneFocusKeys = (
  lane: GridLine<DataViewRowEntry<unknown>>,
): readonly string[] => lane.cells.flatMap((e) => (e === null ? [] : [e.key]));

/**
 * Wraps one tile with its sortable drag wiring: the tile follows the pointer
 * while dragged and the others of its section reflow around it (the grid
 * strategy moves each tile to the slot it will take). Only mounted in
 * manual-order mode.
 */
function ManualOrderTile({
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
  // (react-hooks/refs), mirroring the list view.
  const { ref, listeners, style } = useRankSortableItem(id, rank, group);
  return (
    <div ref={ref} style={style} {...listeners}>
      {children}
    </div>
  );
}

/** The props a tile's element takes: its stop and click (none for a tile
 *  that does not activate) and its ref. */
type TileProps = Omit<ReturnType<typeof rowStopElementProps>, "ref"> & {
  ref: Ref<HTMLElement>;
};

/**
 * One tile's element props: its stop of the view's focus group and its
 * click (`useDataViewRowStop` — none for a tile that does not activate),
 * its ref joined with the host's (`useTileRef`). A component, so the hooks
 * run once per drawn tile.
 */
function TileStop({
  rowKey,
  activation,
  tileRef,
  children,
}: {
  rowKey: string;
  activation: StopActivation | undefined;
  tileRef: Ref<HTMLElement> | undefined;
  children: (props: TileProps) => ReactNode;
}): ReactNode {
  const rowStop = useDataViewRowStop(rowKey, activation);
  const { ref: stopRef, ...props } = rowStopElementProps(rowStop);
  const ref = useJoinedRef(tileRef, stopRef);
  return children({ ...props, ref });
}

/**
 * Runs the host's `useTileRef` for one tile (a hook, so once per rendered
 * tile, as a component) and hands the ref to the tile it draws.
 */
function TileRef({
  row,
  useTileRef,
  children,
}: {
  row: unknown;
  useTileRef: Hook<(row: unknown) => Ref<HTMLElement>>;
  children: (ref: Ref<HTMLElement>) => ReactNode;
}): ReactNode {
  return children(useTileRef(row));
}

/**
 * Icons view: a launcher grid — fixed-width cells centred in the view (each
 * grouped section's grid starts under its header instead), each a
 * coloured tile with the row's name underneath (a phone home screen).
 *
 * The tile is the schema's leading field (`FieldDef.leading`) drawn inside
 * `<AvatarPresentationProvider value="tile">`, so an avatar cell fills it
 * flat; a schema with no leading field gets a derived-colour letter tile, so
 * switching any DataView to icons still draws something. The name is the
 * primary field. Item actions sit on the tile's top-right corner, in float
 * chips like a gallery card's: the resting ones at rest, the rest on hover or
 * keyboard focus. Selection and aggregation are not rendered — a launcher has
 * none.
 *
 * `rows`/`fields` arrive type-erased as `unknown`; this is the documented
 * re-cast boundary for the view child.
 */
export function IconsView(props: DataViewRenderProps<unknown>): ReactNode {
  const resolveCell = useResolveCell();
  const resolveEditor = useResolveCellEditor();
  const resolveOperatorSet = useResolveOperatorSet();
  // Manual order arrives type-erased; present only when the host activated it.
  const manualOrder = props.manualOrder as
    ManualOrderConfig<unknown> | undefined;
  const onReseat = manualOrder?.onReseat;
  const sections = useDataViewSections(
    props.rows,
    props.fields,
    props.state,
    resolveOperatorSet,
    props.searchAccessor,
    {
      rowKey: props.rowKey,
      manualRank: manualOrder?.getRank,
      now: props.now,
      groupOrder: props.groupOrder,
      rowsComplete: props.rowsComplete,
      sectioning: props.sectioning,
      openFolds: props.foldLines?.open,
      selectedRowId: props.selectedRowId,
    },
  );
  // A tile draws its face (the lead) and its name (the title) — nothing else.
  const placement = usePlacement(
    props.fields,
    props.state.properties,
    props.placement,
    ICONS_SLOTS,
  );
  // Documented cast boundary: `options` is `viewOptions.icons`, opaque to the host.
  const { useTileRef, menu, addTile } = (props.options ??
    {}) as IconsViewOptions<unknown>;
  const geometry: Geometry = menu
    ? MENU_GEOMETRY
    : GEOMETRY[props.density ?? "comfortable"];
  // Ungrouped, the one grid is a launcher centred in the view. Grouped, each
  // section's grid hangs under its header and starts on its edge: a nested
  // section's band is narrower by its indent, so centred grids would each pick
  // their own column count and split their own leftover — tiles landing
  // anywhere from half an indent to more than a column off their header.
  const grouped = !(sections.length === 1 && sections[0]!.key === null);
  const gridColumns: GridColumns = menu
    ? { cols: menu.columns }
    : { cellWidth: CELL_WIDTH, justify: grouped ? "start" : "center" };
  // Documented cast boundary: itemActions arrives type-erased. A tile has an
  // at-rest corner (the same float chip the hover arm uses) but no primary
  // slot — its click IS the row's main verb. Resolved unconditionally (hooks
  // rules) BEFORE the early empty-state return.
  const itemActions = props.itemActions as
    ItemActionsDescriptor<unknown> | undefined;
  // A tile draws its lead and its name, and only those can be edited from it.
  const editFields = useMemo(
    () => [...placement.slots.lead, ...placement.slots.title],
    [placement],
  );
  const { cluster } = useItemActionZones(itemActions, {
    hasPersistentSlot: true,
    hasPrimarySlot: false,
    editFields,
  });

  const totalCount = sections.reduce((sum, s) => sum + s.count.n, 0);
  if (totalCount === 0) {
    return (
      <Center axis="both" className="py-xl">
        <Text as="div" variant="body" className="text-muted-foreground">
          {props.emptyState}
        </Text>
      </Center>
    );
  }

  const leadingField = placement.slots.lead[0];
  const titleField = placement.slots.title[0];

  const renderName = (row: unknown): ReactNode =>
    titleField ? (
      <FieldCell
        field={titleField}
        row={row}
        resolveCell={resolveCell}
        resolveEditor={resolveEditor}
        display="inline"
      />
    ) : null;

  const drawTile = (
    row: unknown,
    key: string,
    recordKey: string,
    tileProps: TileProps,
  ): ReactNode => {
    const activate = tileProps.role !== undefined;
    const selected = recordKey === props.selectedRowId;
    return (
      <Stack
        // The tile's stop of the view's focus group (one Tab stop, the
        // arrows by the grid's geometry, Enter / Space) and its click — none
        // for a tile that does not activate: a plain container.
        {...tileProps}
        gap={geometry.tileGap}
        align="center"
        aria-current={selected ? "true" : undefined}
        data-row-key={key}
        className={cn(
          "group/icon relative",
          // The item actions' hover group: the whole tile, square and name.
          (cluster.atRest || cluster.revealed) && rowActionsAnchor,
          geometry.tilePad,
          activate && "cursor-pointer",
          menu && activate && "hover:bg-accent",
        )}
      >
        <Center
          className={cn(
            "size-[var(--icons-tile)]",
            // The menu's actions pin to the icon itself.
            menu && "relative",
            // A launcher's press/lift: lift on hover or keyboard focus, sink on
            // press, on a slightly overshooting curve. A menu's cell
            // highlights instead (below), as a menu row does.
            !menu &&
              "transition-transform duration-200 ease-[cubic-bezier(.3,.7,.4,1.3)]",
            !menu &&
              "group-hover/icon:-translate-y-0.5 group-focus-visible/icon:-translate-y-0.5",
            !menu &&
              "group-active/icon:translate-y-0 group-active/icon:scale-[.96]",
          )}
        >
          <AvatarPresentationProvider value="tile">
            {leadingSlot({
              field: leadingField,
              row,
              resolveCell,
              resolveEditor,
              form: placement.formOf("lead"),
              own: undefined,
            }) ?? (
              <Avatar
                shape="squircle"
                fallbackKey={recordKey}
                fallbackGlyph={initialOf(titleField, row, recordKey)}
              />
            )}
          </AvatarPresentationProvider>
          {menu && (cluster.atRest || cluster.revealed) ? (
            // A menu's actions overhang the icon's own bottom-right corner,
            // `[revealed][at rest]`, with no chip: each action draws its own
            // round button.
            <Pin to="bottom-right" offset="sm" outset>
              <Stack direction="row" gap="2xs" align="center">
                {cluster.revealed ? (
                  <RowActions pin={null}>
                    {cluster.revealed({ row, hasChildren: false })}
                  </RowActions>
                ) : null}
                {cluster.atRest ? (
                  <RowActions pin={null} alwaysVisible>
                    {cluster.atRest({ row, hasChildren: false })}
                  </RowActions>
                ) : null}
              </Stack>
            </Pin>
          ) : null}
        </Center>
        {menu ? (
          // A menu names its cells in the text colour, a rung down: the
          // caption at the compact density.
          <ControlSizeProvider size="xs">
            <Text
              as="div"
              variant="caption"
              className="max-w-full truncate text-center text-foreground"
            >
              {renderName(row)}
            </Text>
          </ControlSizeProvider>
        ) : (
          <Text
            as="div"
            variant="caption"
            className={cn(
              "max-w-full truncate text-center transition-colors group-hover/icon:text-foreground group-focus-visible/icon:text-foreground",
              selected ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {renderName(row)}
          </Text>
        )}
        {!menu && (cluster.atRest || cluster.revealed) ? (
          // The tile's corner: `[revealed][at rest]`, each its own float chip,
          // so a resting action never moves when hover adds the others to its
          // left. `RowActions` keeps a press on an action from activating or
          // dragging the tile.
          <Pin to="top-right">
            <Stack direction="row" gap="2xs" align="center">
              {cluster.revealed ? (
                <RowActions pin={null} chrome="float">
                  {cluster.revealed({ row, hasChildren: false })}
                </RowActions>
              ) : null}
              {cluster.atRest ? (
                <RowActions pin={null} alwaysVisible chrome="float">
                  {cluster.atRest({ row, hasChildren: false })}
                </RowActions>
              ) : null}
            </Stack>
          </Pin>
        ) : null}
        {/* The selected row (a launcher's current app): a dot under its name. */}
        {selected && (
          <Pin to="bottom" offset="2xs" decorative>
            <span className="block size-1 rounded-full bg-foreground" />
          </Pin>
        )}
      </Stack>
    );
  };

  // A tile's element props come from `TileStop` (its focus stop and click);
  // a host's `useTileRef` runs per tile, so a tile that has one is drawn
  // through `TileRef` (a component) to call it.
  // `key` is the tile's own (a placement's, under a multi-valued group-by),
  // `recordKey` its record's (`entryRowKey`).
  const stopped = (
    row: unknown,
    key: string,
    recordKey: string,
    tileRef: Ref<HTMLElement> | undefined,
  ): ReactNode => (
    <TileStop
      rowKey={key}
      activation={props.rowActivation?.(row)}
      tileRef={tileRef}
    >
      {(tileProps) => drawTile(row, key, recordKey, tileProps)}
    </TileStop>
  );
  const renderTile = (
    row: unknown,
    key: string,
    recordKey: string,
  ): ReactNode =>
    useTileRef ? (
      <TileRef row={row} useTileRef={useTileRef}>
        {(ref) => stopped(row, key, recordKey, ref)}
      </TileRef>
    ) : (
      stopped(row, key, recordKey, undefined)
    );

  // One entry's node: in manual-order mode wrapped in its drag affordances,
  // except a null-rank (non-orderable) entry, which renders plain.
  const renderEntry = (
    entry: DataViewRowEntry<unknown>,
    group: string | null,
  ): ReactNode => {
    // The tile's reads follow it onto and off the screen (`LiveRowScope`).
    const tile = (
      <LiveRowScope rowKey={entryRowKey(entry)}>
        {renderTile(entry.row, entry.key, entryRowKey(entry))}
      </LiveRowScope>
    );
    const rank = manualOrder?.getRank(entry.row);
    return (
      <DrawnAt key={entry.key} rowKey={entry.key} section={group}>
        {rank == null ? (
          <div>{tile}</div>
        ) : (
          <ManualOrderTile id={entry.key} rank={rank} group={group}>
            {tile}
          </ManualOrderTile>
        )}
      </DrawnAt>
    );
  };

  // One section's body: its grid inside the section's `SectionBody` band, which
  // pays the owed inset and ends in the fold line.
  const lastSection = sections.at(-1);
  // Whether the surface windows: on every tile it holds, across its sections.
  const surfaceWindowed = windowsSurface(sections, VIRTUALIZE_THRESHOLD);
  const renderSection = (
    section: DataViewSection<unknown>,
    activeId: string | null,
  ): ReactNode => (
    <SectionBody
      section={section}
      foldLines={props.foldLines}
      className="pb-sm"
    >
      {/* A section whose tiles are all folded draws no grid — its header and
          fold line say everything. */}
      {section.entries.length === 0 ? null : (
        <IconsGrid
          section={section}
          stopKeys={section.entries.flatMap((e) =>
            props.rowActivation?.(e.row) === undefined ? [] : [e.key],
          )}
          windowed={surfaceWindowed}
          placeholders={props.placeholders}
          geometry={geometry}
          gridColumns={gridColumns}
          activeId={activeId}
          // A drag moves the tiles itself (the sortable grid strategy, then
          // its drop); a second motion of the same tiles would fight it. The
          // drop re-attaches it at rest. (Manual order is every view's
          // default, so it is the drag, not the mode, that turns it off.)
          flowMotion={activeId === null}
          renderEntry={renderEntry}
          trailing={
            addTile && section === lastSection ? (
              <AddTile {...addTile} geometry={geometry} />
            ) : null
          }
        />
      )}
    </SectionBody>
  );

  const renderBody = (activeId: string | null): ReactNode =>
    sections.length === 1 && sections[0]!.key === null ? (
      renderSection(sections[0]!, activeId)
    ) : (
      <GroupedSections
        sections={sections}
        collapsedSections={props.collapsedSections}
        selectedRowId={props.selectedRowId}
        setSectionCollapsed={props.setSectionCollapsed}
        sectionSummary={props.sectionSummary}
      >
        {(section) => renderSection(section, activeId)}
      </GroupedSections>
    );

  // The container the grid geometry's queries read: the view's own width, not
  // the viewport's, so a narrow pane gets the compact tiles too. Its tiles
  // are one focus group joining the DataView's: one Tab stop (the selected
  // tile, else the one focused last), the arrows by the grid's geometry,
  // Home / End to the ends — tiles a window has not mounted too.
  const root = (activeId: string | null): ReactNode => (
    <FocusGroup
      movement={GRID_MOVEMENT}
      preferred={
        props.selectedRowId === undefined
          ? undefined
          : placedEntryKey(sections, props.selectedRowId)
      }
    >
      <div className="@container/icons">
        <DrawnPlaces sections={sections} collapsed={props.collapsedSections}>
          {renderBody(activeId)}
        </DrawnPlaces>
      </div>
    </FocusGroup>
  );

  if (!manualOrder) return root(null);
  return (
    <RankReorderProvider
      items={manualOrderItems(sections, manualOrder)}
      layout="grid"
      measuringAlways={surfaceWindowed}
      onMove={(id, dest) =>
        manualOrder.onMove(id, {
          rank: dest.rank,
          targetId: dest.targetId,
          zone: dest.zone,
        })
      }
      onReseat={
        onReseat
          ? (id, dest) =>
              onReseat(id, {
                groupKey: dest.group,
                targetId: dest.targetId,
                zone: dest.zone,
              })
          : undefined
      }
    >
      {(activeId) => root(activeId)}
    </RankReorderProvider>
  );
}

/**
 * One section's tile grid: the plain grid up to the threshold, one measured
 * lane per windowed row above it. Its own component, so each band measures its
 * own column count and records its own phase (`useGridPhase`): while the
 * read's pages above it are placeholders, the band starts with as many empty
 * spacer cells as keep every tile in the column it was drawn in — a release or
 * a landing never reflows the tiles below it. The spacers carry no
 * `data-row-key` (nor a role), so the viewport, anchoring, the arrow keys and
 * drag never see them.
 */
function IconsGrid({
  section,
  stopKeys,
  windowed,
  placeholders,
  geometry,
  gridColumns,
  activeId,
  flowMotion,
  renderEntry,
  trailing,
}: {
  section: DataViewSection<unknown>;
  /** The tiles that are focus stops, in order: the section's run of the walk. */
  stopKeys: readonly string[];
  /** Whether the SURFACE windows (its whole tile count against the threshold). */
  windowed: boolean;
  placeholders: DataViewPagePlaceholders | undefined;
  geometry: Geometry;
  gridColumns: GridColumns;
  activeId: string | null;
  /** Whether a tile that appears fades in and the tiles it displaces glide
   *  (`useFlowMotion`) — in the plain grid only. */
  flowMotion: boolean;
  renderEntry: (
    entry: DataViewRowEntry<unknown>,
    group: string | null,
  ) => ReactNode;
  /** A cell after the last tile (the add tile): in the last lane when windowed, or on a line after it. */
  trailing: ReactNode;
}): ReactNode {
  const entries = section.entries;
  useDataViewSectionStops(stopKeys);
  const phase = useGridPhase(
    section,
    placeholders,
    entries.map((e) => e.key),
  );
  // Live column count — in both branches when the band pages, so the pad is
  // right in the render a release happens in.
  const { probeRef, columns: measured } = useIconColumns();
  // A menu's column count is declared; fixed-width cells' is measured.
  const columns = "cols" in gridColumns ? gridColumns.cols : measured;
  // A new tile (an app just added) fades in and its neighbours — the add tile
  // included — glide to their new cells instead of jumping a column.
  const gridRef = useRef<HTMLElement>(null);
  useFlowMotion(gridRef, flowMotion && !windowed);
  const probe =
    windowed || phase.paged ? (
      <Grid
        ref={probeRef}
        aria-hidden
        {...gridColumns}
        gap={geometry.gap}
        className={cn(geometry.classes, "h-0")}
      />
    ) : null;
  const spacer = (i: number) => (
    <div key={`::pad:${i}`} aria-hidden data-grid-pad="" />
  );
  if (!windowed) {
    return (
      <>
        {probe}
        <Grid
          ref={gridRef}
          {...gridColumns}
          gap={geometry.gap}
          className={geometry.classes}
        >
          {Array.from({ length: phase.pad(columns) }, (_, i) => spacer(i))}
          {entries.map((entry) => renderEntry(entry, section.key))}
          {trailing}
        </Grid>
      </>
    );
  }
  const lanes = phase.lines(entries, columns);
  // Pin the lane holding the drag source, so scrolling it out of the window
  // does not unmount its draggable and cancel the drop — and raise it, so the
  // dragged tile paints over the lanes it crosses. Keyed like every lane, by
  // its absolute line.
  const activeLane = activeId
    ? lanes.find((lane) => lane.cells.some((e) => e?.key === activeId))
    : undefined;
  // The trailing cell (the add tile) after the last tile, windowed too: in
  // the last lane while it has a free cell, else on a line of its own after
  // the window — never dropped because the surface windows.
  const lastLane = lanes.at(-1);
  const trailingInLastLane =
    trailing != null &&
    lastLane !== undefined &&
    lastLane.cells.length < columns;
  return (
    <>
      {probe}
      {columns > 0 ? (
        <VirtualRows<GridLine<DataViewRowEntry<unknown>>>
          items={lanes}
          estimateSize={geometry.laneEstimate}
          getKey={(lane) => lane.key}
          // A lane draws its tiles: the reveal and the focused tile's pin
          // find the lane by any of them.
          focusKeys={laneFocusKeys}
          keepMounted={activeLane ? [activeLane.key] : undefined}
          raisedKey={activeLane?.key}
        >
          {(lane) => (
            <Grid
              {...gridColumns}
              gap={geometry.gap}
              className={cn(geometry.classes, geometry.lanePad)}
            >
              {lane.cells.map((entry, i) =>
                entry === null ? spacer(i) : renderEntry(entry, section.key),
              )}
              {trailingInLastLane && lane.key === lastLane?.key
                ? trailing
                : null}
            </Grid>
          )}
        </VirtualRows>
      ) : null}
      {columns > 0 && trailing != null && !trailingInLastLane ? (
        <Grid
          {...gridColumns}
          gap={geometry.gap}
          className={cn(geometry.classes, geometry.lanePad)}
        >
          {trailing}
        </Grid>
      ) : null}
    </>
  );
}

/**
 * The add tile: the tiles' own cell and caption around an empty dashed
 * outline holding `icon` — a place for one more, not a row. Faint until
 * hovered or keyboard-focused, then full strength, lifting like a tile.
 */
function AddTile({
  label,
  icon,
  activation,
  geometry,
}: {
  label: string;
  icon: IconRef;
  activation: Activation;
  geometry: Geometry;
}): ReactNode {
  // A stop of the view's focus group in no section's run: the walk places it
  // by its place on the page, after the last tile.
  const rowStop = useDataViewRowStop(ADD_TILE_KEY, activation);
  return (
    <Stack
      gap={geometry.tileGap}
      align="center"
      {...rowStopElementProps(rowStop)}
      className={cn("group/icon relative", geometry.tilePad)}
    >
      <Center
        className={cn(
          "size-[var(--icons-tile)] rounded-squircle border-[1.5px] border-dashed border-input text-faint-foreground",
          "transition-[transform,color,border-color,background-color] duration-200 ease-[cubic-bezier(.3,.7,.4,1.3)]",
          "group-hover/icon:-translate-y-0.5 group-hover/icon:border-foreground/35 group-hover/icon:bg-foreground/[.03] group-hover/icon:text-foreground",
          "group-focus-visible/icon:-translate-y-0.5 group-focus-visible/icon:text-foreground",
          "group-active/icon:translate-y-0 group-active/icon:scale-[.96]",
          "[&_svg]:size-[calc(var(--icons-tile)*0.46)]",
        )}
      >
        <Icon icon={icon} />
      </Center>
      <Text
        as="div"
        variant="caption"
        className="max-w-full truncate text-center text-faint-foreground transition-colors group-hover/icon:text-foreground group-focus-visible/icon:text-foreground"
      >
        {label}
      </Text>
    </Stack>
  );
}

/** The fallback tile's letter: the name's first character, else the row key's. */
function initialOf(
  titleField: FieldDef<unknown> | undefined,
  row: unknown,
  key: string,
): string {
  const raw = titleField?.value?.(row);
  const text = typeof raw === "string" && raw.length > 0 ? raw : key;
  return text.charAt(0);
}

/** Flatten the sections into the rank-reorder item list. Null-rank entries are
 *  non-orderable, so they are neither scope members nor drop targets. */
function manualOrderItems(
  sections: DataViewSection<unknown>[],
  manualOrder: ManualOrderConfig<unknown>,
) {
  return sections.flatMap((section) =>
    section.entries.flatMap((entry) => {
      const rank = manualOrder.getRank(entry.row);
      return rank != null ? [{ id: entry.key, rank, group: section.key }] : [];
    }),
  );
}
