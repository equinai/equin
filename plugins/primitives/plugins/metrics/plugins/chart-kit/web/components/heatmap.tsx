import { useState, type ReactNode } from "react";
import {
  ControlSizeProvider,
  WithTooltip,
  cn,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { heatLegendSteps, heatShade } from "../../core";
import "./heatmap.css";

/** A column of the map: its key, its head and an optional tooltip on it. */
export interface HeatmapColumn {
  key: string;
  label: string;
  hint?: string;
}

/** A row of the map: its key and its head (text, or a link to the row). */
export interface HeatmapRow {
  key: string;
  head: ReactNode;
}

/** What one cell holds and does. */
export interface HeatmapCell {
  /** What is counted there (0: the empty fill). */
  count: number;
  /** The cell in words: its tooltip and, with `action`, its spoken name. */
  label: string;
  /**
   * What a press does; absent, the cell is no button (nothing to do). A run
   * that returns a promise holds the cell pending (`aria-busy`, no second
   * press) until it settles, as a `Button` does; a rejection is not caught.
   */
  action?: { label: string; run: () => void | Promise<void> };
}

export interface HeatmapProps<R extends HeatmapRow = HeatmapRow> {
  /** The map's accessible name. */
  label: string;
  columns: readonly HeatmapColumn[];
  /** The rows, each carrying whatever its cells are read from. */
  rows: readonly R[];
  /** Each cell, read once per row and column. */
  cell: (row: R, column: HeatmapColumn) => HeatmapCell;
  /** The legend's two ends ("fewer", "more"); absent, no legend. */
  legend?: { fewer: string; more: string };
}

/**
 * A heatmap: rows × columns of counts, each cell between the fewest's fill and
 * the one-series chart colour, in proportion (`heatShade`). Its cells are the
 * map's own part — their height, corners, gap, empty and fewest fills, the
 * space above the legend and the row heads' width are the heatmap token
 * group's (`ui/tokens/heatmap`), never a control's — so a theme matching a mock's map sets them there. A row's head
 * is the caller's (a link to the row); a cell with an `action` is a button.
 * The map scrolls sideways once narrower than its floor.
 */
export function Heatmap<R extends HeatmapRow>({
  label,
  columns,
  rows,
  cell,
  legend,
}: HeatmapProps<R>): ReactNode {
  const cells = rows.map((row) => columns.map((col) => cell(row, col)));
  const max = Math.max(0, ...cells.flat().map((c) => c.count));
  return (
    <Scroll axis="x">
      {/* xs: a row head reads at a compact control's type. */}
      <ControlSizeProvider size="xs">
        <div role="group" aria-label={label} className="heat-map min-w-160">
          <div className="heat-lines">
            <HeatLine>
              {columns.map((col) => (
                <Fill key={col.key}>
                  <WithTooltip content={col.hint}>
                    <Text
                      as="div"
                      variant="caption"
                      tone="faint"
                      className="text-center tabular-nums"
                    >
                      {col.label}
                    </Text>
                  </WithTooltip>
                </Fill>
              ))}
            </HeatLine>
            {rows.map((row, r) => (
              <HeatLine key={row.key} head={row.head}>
                {columns.map((col, c) => {
                  const it = cells[r]![c]!;
                  return (
                    <Fill key={col.key}>
                      <HeatCellBox cell={it} max={max} />
                    </Fill>
                  );
                })}
              </HeatLine>
            ))}
          </div>
          {legend !== undefined && (
            <HeatLegend max={max} fewer={legend.fewer} more={legend.more} />
          )}
        </div>
      </ControlSizeProvider>
    </Scroll>
  );
}

/** One line of the map: the head column, then the cells. */
function HeatLine({
  head,
  children,
}: {
  head?: ReactNode;
  children: ReactNode;
}): ReactNode {
  return (
    <div className="heat-line">
      <span className={cn("heat-head", rigidClass())}>{head}</span>
      {children}
    </div>
  );
}

function HeatCellBox({
  cell,
  max,
}: {
  cell: HeatmapCell;
  max: number;
}): ReactNode {
  const fill = { background: heatShade(cell.count, max) };
  const [pending, setPending] = useState(false);
  const { action } = cell;
  const press = (run: () => void | Promise<void>) => {
    const result = run();
    if (result === undefined) return;
    setPending(true);
    void result.finally(() => setPending(false));
  };
  return (
    <WithTooltip content={cell.label}>
      {action === undefined ? (
        <span
          role="img"
          aria-label={cell.label}
          className="heat-cell"
          style={fill}
        />
      ) : (
        <button
          type="button"
          data-acts=""
          aria-label={`${cell.label}: ${action.label}`}
          className="heat-cell hover:state-ring-thin hover:outline-foreground"
          style={fill}
          aria-busy={pending || undefined}
          disabled={pending}
          onClick={() => press(action.run)}
        />
      )}
    </WithTooltip>
  );
}

function HeatLegend({
  max,
  fewer,
  more,
}: {
  max: number;
  fewer: string;
  more: string;
}): ReactNode {
  return (
    <Stack direction="row" gap="xs" align="center">
      <Text variant="caption" tone="faint">
        {fewer}
      </Text>
      {heatLegendSteps(max).map((v, i) => (
        <span
          key={i}
          aria-hidden
          className={cn("heat-swatch rounded-xs", rigidClass())}
          style={{ background: heatShade(v, max) }}
        />
      ))}
      <Text variant="caption" tone="faint">
        {more}
      </Text>
    </Stack>
  );
}
