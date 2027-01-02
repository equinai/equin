import { useMemo, type ReactNode } from "react";
import { LiveRowScope } from "@plugins/network/plugins/live/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  RowActions,
  rowActionsAnchor,
} from "@plugins/primitives/plugins/row-actions/web";
import {
  GroupedSections,
  SectionBody,
  useDataViewSections,
  useItemActionZones,
  useResolveOperatorSet,
  type DataViewAggregateConfig,
  type ItemActionsDescriptor,
  type ItemActionZones,
  type DataViewRenderProps,
  type DataViewSection,
} from "@plugins/primitives/plugins/data-view/web";
import type { FieldDef } from "@plugins/primitives/plugins/data-view/core";
import { batchesOf, type FeedBatch } from "../internal/batches";
import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";
import "./feed-view.css";

/** A Feed tile's aspect (width / height), read by the tile's own flex and box. */
const feedAspectVar = defineScriptVar({
  name: "--studio-feed-ar",
  reach: "self",
});

/** The Feed edits no field in place: its tiles draw a picture, no cells. */
const NO_EDIT_FIELDS: readonly FieldDef<unknown>[] = [];

/** The Feed view's type id. */
export const IMAGE_FEED_TYPE = "image-feed";

/**
 * What a host hands the Feed (`viewOptions["image-feed"]`): which batch a row
 * is in, its picture's aspect, how a picture and a batch's header are drawn.
 * Absent (a surface that never configured the Feed): every row is its own
 * batch, drawn as its primary field's text — the view degrades to a list
 * rather than failing.
 */
export interface ImageFeedOptions {
  /** The batch a row belongs to — consecutive rows of one batch are drawn together. */
  batchOf: (row: unknown) => string;
  /** Width over height of the row's picture. */
  aspectOf: (row: unknown) => number;
  /** The picture itself, filling its tile. */
  renderTile: (row: unknown) => ReactNode;
  /** Over each batch: the request's prompt and facts. `rows` are in the view's order. */
  renderHeader: (rows: readonly unknown[]) => ReactNode;
  /** The order of the tiles within a batch (the request's own image order). */
  compareInBatch?: (a: unknown, b: unknown) => number;
  /**
   * The lane a row is in within its batch, `null` for a batch of one lane: a
   * batch whose rows have lanes (a comparison — one lane per variant) is drawn
   * as one card, its lanes side by side, each its header over its tiles.
   */
  laneOf?: (row: unknown) => string | null;
  /** Over each lane: the variant's name and facts. `rows` are the lane's, in order. */
  renderLaneHeader?: (rows: readonly unknown[]) => ReactNode;
}

/**
 * The Feed view: the rows in the view's order, as batches — each a header
 * (the request's prompt, who made it, how long it took) over its pictures in
 * one justified row, each tile as wide as its aspect asks. Grouped, each
 * section holds its batches. Every tile carries `data-row-key` under
 * `LiveRowScope`, so a paged read is measured and released like any view's.
 *
 * `rows` / `options` arrive type-erased; this is the view's documented
 * re-cast boundary.
 */
export function ImageFeedView(props: DataViewRenderProps<unknown>): ReactNode {
  const resolveOperatorSet = useResolveOperatorSet();
  const sections = useDataViewSections(
    props.rows,
    props.fields,
    props.state,
    resolveOperatorSet,
    props.searchAccessor,
    {
      rowKey: props.rowKey,
      aggregate: props.aggregate as
        DataViewAggregateConfig<unknown> | undefined,
      now: props.now,
      groupOrder: props.groupOrder,
      rowsComplete: props.rowsComplete,
      sectioning: props.sectioning,
      openFolds: props.foldLines?.open,
      selectedRowId: props.selectedRowId,
    },
  );
  const zones = useItemActionZones(
    props.itemActions as ItemActionsDescriptor<unknown> | undefined,
    {
      hasPersistentSlot: true,
      hasPrimarySlot: true,
      editFields: NO_EDIT_FIELDS,
    },
  );
  const options = feedOptionsOf(props.options);
  const primary = useMemo(() => primaryField(props.fields), [props.fields]);
  const total = sections.reduce((sum, s) => sum + s.count.n, 0);
  if (total === 0) {
    return (
      <Stack
        gap="sm"
        align="center"
        justify="center"
        className="studio-feed-empty"
      >
        <Text as="div" variant="body" className="text-muted-foreground">
          {props.emptyState}
        </Text>
      </Stack>
    );
  }
  const renderSection = (section: DataViewSection<unknown>): ReactNode => (
    <SectionBody section={section} foldLines={props.foldLines}>
      <div className="studio-feed">
        {batchesOf(
          section.entries,
          options?.batchOf ?? ((row) => props.rowKey(row, 0)),
          options?.compareInBatch,
        ).map((batch) => (
          <Batch
            key={batch.key}
            batch={batch}
            options={options}
            primary={primary}
            zones={zones}
          />
        ))}
      </div>
    </SectionBody>
  );
  return sections.length === 1 && sections[0]!.key === null ? (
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
  );
}

function Batch({
  batch,
  options,
  primary,
  zones,
}: {
  batch: FeedBatch;
  options: ImageFeedOptions | undefined;
  primary: FieldDef<unknown> | undefined;
  zones: ItemActionZones<unknown>;
}): ReactNode {
  if (options === undefined) {
    // Unconfigured: one row, its primary field's text, its actions after it.
    return (
      <>
        {batch.entries.map((e) => (
          <LiveRowScope key={e.key} rowKey={e.key}>
            <Line
              data-row-key={e.key}
              className={cn(rowActionsAnchor, "gap-xs")}
            >
              <Text variant="body">
                {String(primary?.value?.(e.row) ?? e.key)}
              </Text>
              <TileActions row={e.row} zones={zones} />
            </Line>
          </LiveRowScope>
        ))}
      </>
    );
  }
  const tile = (e: FeedBatch["entries"][number]) => (
    <LiveRowScope key={e.key} rowKey={e.key}>
      <div
        data-row-key={e.key}
        className={cn("studio-feed-tile", rowActionsAnchor)}
        style={feedAspectVar.style(options.aspectOf(e.row))}
      >
        {options.renderTile(e.row)}
        <TileActions row={e.row} zones={zones} />
      </div>
    </LiveRowScope>
  );
  const lanes = lanesOf(batch, options);
  if (lanes !== null) {
    return (
      <section className="studio-feed-batch studio-feed-card">
        {options.renderHeader(batch.entries.map((e) => e.row))}
        <Grid minCellWidth="170px" mode="fit" gap="smd">
          {lanes.map((lane) => (
            <div key={lane.key} className="studio-feed-lane">
              {options.renderLaneHeader?.(lane.entries.map((e) => e.row))}
              <div className="studio-feed-row">{lane.entries.map(tile)}</div>
            </div>
          ))}
        </Grid>
      </section>
    );
  }
  return (
    <section className="studio-feed-batch">
      {options.renderHeader(batch.entries.map((e) => e.row))}
      <div className="studio-feed-row">{batch.entries.map(tile)}</div>
    </section>
  );
}

/**
 * A batch's lanes, in the batch's order (each lane's rows consecutive once
 * `compareInBatch` sorted them), or `null` for a batch without lanes.
 */
function lanesOf(
  batch: FeedBatch,
  options: ImageFeedOptions,
): { key: string; entries: FeedBatch["entries"] }[] | null {
  const laneOf = options.laneOf;
  const first = batch.entries[0];
  if (laneOf === undefined || first === undefined || laneOf(first.row) === null)
    return null;
  const lanes: { key: string; entries: FeedBatch["entries"] }[] = [];
  for (const e of batch.entries) {
    const key = laneOf(e.row) ?? "";
    const last = lanes.at(-1);
    if (last !== undefined && last.key === key) last.entries.push(e);
    else lanes.push({ key, entries: [e] });
  }
  return lanes;
}

/**
 * A tile's item actions, split by the zone rule like every view's: the
 * cluster top-right (resting ones always, the rest on hover / focus), the
 * primary bottom-right.
 */
function TileActions({
  row,
  zones,
}: {
  row: unknown;
  zones: ItemActionZones<unknown>;
}): ReactNode {
  const target = { row, hasChildren: false };
  const atRest = zones.cluster.atRest?.(target);
  const revealed = zones.cluster.revealed?.(target);
  const primaryAtRest = zones.primary?.atRest?.(target);
  const primaryRevealed = zones.primary?.revealed?.(target);
  return (
    <>
      {atRest != null || revealed != null ? (
        <Pin to="top-right" offset="xs">
          <Stack direction="row" gap="2xs" align="center">
            {revealed != null ? (
              <RowActions pin={null} chrome="float">
                {revealed}
              </RowActions>
            ) : null}
            {atRest != null ? (
              <RowActions pin={null} alwaysVisible chrome="float">
                {atRest}
              </RowActions>
            ) : null}
          </Stack>
        </Pin>
      ) : null}
      {primaryAtRest != null || primaryRevealed != null ? (
        <Pin to="bottom-right" offset="sm">
          {primaryAtRest != null ? (
            <RowActions pin={null} alwaysVisible>
              {primaryAtRest}
            </RowActions>
          ) : null}
          {primaryRevealed != null ? (
            <RowActions pin={null} onTouch="show">
              {primaryRevealed}
            </RowActions>
          ) : null}
        </Pin>
      ) : null}
    </>
  );
}

const FEED_FUNCTIONS = [
  "batchOf",
  "aspectOf",
  "renderTile",
  "renderHeader",
] as const;

/**
 * The host's Feed options, or `undefined` when it gave none. The view's
 * instance options always arrive (its config row's, merged over the host's
 * code-only ones), so "unconfigured" is "none of the Feed's functions given";
 * a Feed given some of them is a host bug, refused.
 */
function feedOptionsOf(options: unknown): ImageFeedOptions | undefined {
  const given = (options ?? {}) as Partial<Record<string, unknown>>;
  const present = FEED_FUNCTIONS.filter((k) => typeof given[k] === "function");
  if (present.length === 0) return undefined;
  if (present.length < FEED_FUNCTIONS.length) {
    const missing = FEED_FUNCTIONS.filter((k) => !present.includes(k));
    throw new Error(
      `The image Feed was given ${present.join(", ")} but not ${missing.join(", ")}`,
    );
  }
  return given as unknown as ImageFeedOptions;
}

function primaryField(
  fields: readonly FieldDef<unknown>[],
): FieldDef<unknown> | undefined {
  return fields.find((f) => f.primary) ?? fields[0];
}
