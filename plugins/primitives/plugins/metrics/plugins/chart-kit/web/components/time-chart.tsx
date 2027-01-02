import { useMemo, useState, type ReactNode } from "react";
import { useElementSize } from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import {
  areaPath,
  assertChartShape,
  colorSeries,
  foldSeries,
  formatAxis,
  formatSigned,
  formatExact,
  linePaths,
  linearScale,
  niceTicks,
  offsetBarPath,
  stackSegments,
  stackTotal,
  valueDomain,
  type ChartBucket,
  type ChartCompare,
  type ChartSeries,
  type ChartUnit,
  type ColoredSeries,
  type PlotPoint,
  type TimeChartKind,
} from "../../core";
import { CHART, MARK, TICK_CLASS, labelEvery } from "../internal/tokens";
import { useBucketCursor } from "../internal/use-bucket-cursor";
import { ChartState } from "./chart-state";
import { ChartTooltip, type TooltipRow } from "./chart-tooltip";
import { Legend } from "./legend";

export interface TimeChartProps {
  /** The chart's accessible name (what it plots). */
  label: string;
  buckets: readonly ChartBucket[];
  /**
   * One series draws in the theme's one-series chart colour (`--chart-1`); up
   * to 10 draw on their own categorical slot, the tail folding into "Other".
   */
  series: readonly ChartSeries[];
  /**
   * The series are the members of a split (one per key of an open set): each
   * keeps its categorical slot even when it is the only one, so its hue does
   * not change when a sibling appears. Default false.
   */
  split?: boolean;
  kind: TimeChartKind;
  /** The previous period, as a dashed neutral line. */
  compare?: ChartCompare | null;
  /** Formats the axis and the tooltip. Default `count`. */
  unit?: ChartUnit;
  /** The whole chart's height in px, x labels included. Default 240. */
  height?: number;
  /** Click / Enter on a bucket. */
  onPick?: (index: number) => void;
  /** The tooltip's footer when `onPick` is set. */
  pickHint?: string;
  /** Default true; the legend still only shows for ≥ 2 series, a `split` or a compare line. */
  showLegend?: boolean;
  /**
   * Each legend entry hides or shows its series; the scale refits to what is
   * left and every series keeps its colour. Default false.
   */
  hideable?: boolean;
}

const MARGIN = { l: 46, r: 10, t: 8, b: 24 } as const;
/** Below this the plot has no room; the svg keeps this width and clips. */
const MIN_WIDTH = 120;

const BAR_KINDS: ReadonlySet<TimeChartKind> = new Set([
  "stack",
  "mirror",
  "net",
]);

/**
 * One chart for every time series: `area` / `line` (a 2px line per series, area
 * adds a 10% wash), `stack` (stacked columns, a 2px surface gap between
 * segments, only the top rounded), `mirror` (the first series up, the second
 * down) and `net` (one signed series, green up / red down). A `compare` line
 * overlays the previous period, dashed. A `null` value is a gap, never 0; a
 * `partial` bucket is drawn lighter (bars) or dashed (lines).
 *
 * Interactive by default: a hover band (bars) or crosshair (lines) with a
 * tooltip listing every series at that bucket, the same readout on keyboard
 * focus (←/→, Home/End), and `onPick` on click / Enter.
 */
export function TimeChart({
  label,
  buckets,
  series: rawSeries,
  split = false,
  kind,
  compare = null,
  unit = "count",
  height = 240,
  onPick,
  pickHint = "Click for details",
  showLegend = true,
  hideable = false,
}: TimeChartProps): ReactNode {
  const n = buckets.length;
  assertChartShape(kind, n, rawSeries, compare);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const allSeries = useMemo(
    () => colorSeries(foldSeries(rawSeries), split),
    [rawSeries, split],
  );
  // A hidden series keeps its place (a mirror needs both) and draws nothing.
  const series = useMemo(
    () =>
      allSeries.map((s) =>
        hidden.has(s.key) ? { ...s, values: s.values.map(() => null) } : s,
      ),
    [allSeries, hidden],
  );

  const [ref, width] = useElementSize((s) => s.width);
  const W = Math.max(width, MIN_WIDTH);
  const iw = W - MARGIN.l - MARGIN.r;
  const ih = height - MARGIN.t - MARGIN.b;
  const band = n > 0 ? iw / n : 0;
  const cursor = useBucketCursor(n, band, onPick);

  const isBars = BAR_KINDS.has(kind);
  const { ticks, Y } = useMemo(
    () => yScale(kind, buckets.length, series, compare, unit, ih),
    [kind, buckets, series, compare, unit, ih],
  );
  // Kept across hovers: a dense chart has thousands of bars, and moving the
  // cursor must not draw them again.
  const bars = useMemo(
    () => (isBars ? drawBars(kind, buckets, series, band, Y) : []),
    [isBars, kind, buckets, series, band, Y],
  );
  const barLayer = useMemo(() => <g>{bars.map((b) => b.mark)}</g>, [bars]);

  if (n === 0) return <ChartState state="empty" height={height} />;

  const X = bucketX(band);
  const zeroY = Y(0);
  const every = labelEvery(n, iw);
  const hover = cursor.active;
  const partial = (i: number) => buckets[i]?.partial === true;

  const marks: ReactNode[] = [];
  if (isBars) {
    // Every bar dims under the cursor, and the hovered bucket's draw again on top.
    marks.push(
      <g key="bars" opacity={hover === null ? 1 : MARK.dimOpacity}>
        {barLayer}
      </g>,
    );
    if (hover !== null)
      marks.push(
        <g key="hovered" data-hovered="">
          {bars.filter((b) => b.bucket === hover).map((b) => b.mark)}
        </g>,
      );
  } else {
    for (const s of series) {
      const points = plot(s.values, X, Y);
      const lp = linePaths(points, partial);
      if (kind === "area") {
        lp.runs.forEach((run, k) => {
          const d = areaPath(points, run, zeroY);
          if (d) {
            marks.push(
              <path
                key={`${s.key}-a${k}`}
                d={d}
                fill={s.color}
                opacity={MARK.areaOpacity}
                data-mark="area"
              />,
            );
          }
        });
      }
      if (lp.solid) {
        marks.push(
          <path
            key={`${s.key}-l`}
            d={lp.solid}
            {...lineProps(s.color)}
            data-mark="line"
          />,
        );
      }
      if (lp.dashed) {
        marks.push(
          <path
            key={`${s.key}-p`}
            d={lp.dashed}
            {...lineProps(s.color)}
            strokeDasharray={MARK.partialDash}
            data-mark="line"
            data-partial="true"
          />,
        );
      }
      for (const i of lp.isolated) {
        const p = points[i]!;
        marks.push(
          <Marker key={`${s.key}-i${i}`} x={p.x} y={p.y} color={s.color} />,
        );
      }
    }
  }

  let comparePath: ReactNode = null;
  if (compare) {
    const points = plot(compare.values, X, Y);
    const lp = linePaths(points, () => false);
    comparePath = (
      <g data-mark="compare">
        {lp.solid && (
          <path
            d={lp.solid}
            fill="none"
            stroke={CHART.compare}
            strokeWidth={MARK.compareWidth}
            strokeDasharray={MARK.compareDash}
          />
        )}
        {lp.isolated.map((i) => (
          <circle
            key={i}
            cx={points[i]!.x}
            cy={points[i]!.y}
            r={2}
            fill={CHART.compare}
          />
        ))}
      </g>
    );
  }

  const tip =
    hover === null ? null : (
      <ChartTooltip
        x={X(hover)}
        width={W}
        title={buckets[hover]!.label + (partial(hover) ? " (so far)" : "")}
        rows={tooltipRows(
          kind,
          series.filter((s) => !hidden.has(s.key)),
          compare,
          hover,
          unit,
        )}
        footer={onPick ? pickHint : undefined}
      />
    );

  return (
    <Stack gap="sm">
      {showLegend && (
        <Legend
          series={allSeries}
          kind={kind}
          compareLabel={compare?.label ?? null}
          split={split}
          hidden={hidden}
          onToggle={
            hideable
              ? (key) =>
                  setHidden((h) => {
                    const next = new Set(h);
                    if (!next.delete(key)) next.add(key);
                    return next;
                  })
              : undefined
          }
        />
      )}
      {/* The positioned host the tooltip's <Placed> resolves against. */}
      <div ref={ref} className="relative w-full" style={{ height }}>
        {width > 0 && (
          <svg
            width={W}
            height={height}
            role="img"
            aria-label={label}
            className="block rounded-md"
            {...cursor.keyboard}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line
                  x1={MARGIN.l}
                  x2={W - MARGIN.r}
                  y1={Y(t)}
                  y2={Y(t)}
                  stroke={t === 0 ? CHART.axis : CHART.grid}
                  strokeWidth={1}
                  shapeRendering="crispEdges"
                />
                <text
                  className={TICK_CLASS}
                  x={MARGIN.l - 8}
                  y={Y(t) + 3.5}
                  textAnchor="end"
                >
                  {formatAxis(unit, t)}
                </text>
              </g>
            ))}
            {hover !== null && isBars && (
              <rect
                x={MARGIN.l + hover * band}
                y={MARGIN.t}
                width={band}
                height={ih}
                fill={CHART.hover}
                rx={3}
              />
            )}
            {marks}
            {comparePath}
            {hover !== null && !isBars && (
              <g data-mark="crosshair">
                <line
                  x1={X(hover)}
                  x2={X(hover)}
                  y1={MARGIN.t}
                  y2={MARGIN.t + ih}
                  stroke={CHART.axis}
                  strokeWidth={1}
                />
                {series.map((s) => {
                  const v = s.values[hover] ?? null;
                  return v === null ? null : (
                    <Marker key={s.key} x={X(hover)} y={Y(v)} color={s.color} />
                  );
                })}
              </g>
            )}
            {buckets.map((b, i) =>
              i % every === 0 ? (
                <text
                  key={i}
                  className={TICK_CLASS}
                  x={X(i)}
                  y={height - 6}
                  textAnchor="middle"
                >
                  {b.short}
                </text>
              ) : null,
            )}
            <rect
              x={MARGIN.l}
              y={MARGIN.t}
              width={iw}
              height={ih}
              fill="transparent"
              className={onPick ? "cursor-pointer" : undefined}
              data-hit=""
              {...cursor.pointer}
            />
          </svg>
        )}
        {tip}
      </div>
    </Stack>
  );
}

/** The y ticks and scale of a chart `ih` px tall; counts tick in whole numbers. */
function yScale(
  kind: TimeChartKind,
  n: number,
  series: readonly ColoredSeries[],
  compare: ChartCompare | null,
  unit: ChartUnit,
  ih: number,
): { ticks: number[]; Y: (v: number) => number } {
  const { lo, hi } = valueDomain(kind, n, series, compare);
  const ticks = niceTicks(lo, hi, 4, unit === "count" || unit === "lines");
  const Y = linearScale(
    [ticks[0]!, ticks[ticks.length - 1]!],
    [MARGIN.t + ih, MARGIN.t],
  );
  return { ticks, Y };
}

/** The x of each bucket's centre. */
function bucketX(band: number): (i: number) => number {
  return (i) => MARGIN.l + (i + 0.5) * band;
}

/** Every bar of a `stack`, `mirror` or `net` chart, with the bucket it is in. */
function drawBars(
  kind: TimeChartKind,
  buckets: readonly ChartBucket[],
  series: readonly ColoredSeries[],
  band: number,
  Y: (v: number) => number,
): { bucket: number; mark: ReactNode }[] {
  const X = bucketX(band);
  const zeroY = Y(0);
  const bw = Math.max(1, Math.min(MARK.maxBar, band * 0.7));
  // A full gap between the segments of a hairline column would read as dots.
  const stackGap = Math.min(MARK.stackGap, bw / 4);
  const out: { bucket: number; mark: ReactNode }[] = [];
  const bar = (key: string, bucket: number, d: string, fill: string) => {
    if (!d) return;
    const partial = buckets[bucket]!.partial === true;
    out.push({
      bucket,
      mark: (
        <path
          key={key}
          d={d}
          fill={fill}
          fillOpacity={partial ? MARK.partialOpacity : 1}
          data-mark="bar"
          data-partial={partial || undefined}
        />
      ),
    });
  };
  const offZero = (i: number, v: number) =>
    offsetBarPath(X(i), bw, zeroY, Y(v), MARK.zeroGap, MARK.radius);
  for (let i = 0; i < buckets.length; i++) {
    if (kind === "stack") {
      for (const seg of stackSegments(series, i)) {
        const d = offsetBarPath(
          X(i),
          bw,
          Y(seg.from),
          Y(seg.to),
          seg.from > 0 ? stackGap : 0,
          seg.top ? MARK.radius : 0,
        );
        bar(`${i}-${seg.key}`, i, d, series[seg.index]!.color);
      }
    } else if (kind === "mirror") {
      const [up, down] = series as [ColoredSeries, ColoredSeries];
      const u = nonNegative(up, i);
      const v = nonNegative(down, i);
      if (u) bar(`u${i}`, i, offZero(i, u), up.color);
      if (v) bar(`d${i}`, i, offZero(i, -v), down.color);
    } else {
      const v = series[0]!.values[i] ?? null;
      if (v)
        bar(`n${i}`, i, offZero(i, v), v > 0 ? CHART.positive : CHART.negative);
    }
  }
  return out;
}

/** A 2px round-joined line in the series colour. */
function lineProps(color: string) {
  return {
    fill: "none",
    stroke: color,
    strokeWidth: MARK.line,
    strokeLinejoin: "round",
    strokeLinecap: "round",
  } as const;
}

/** A marker: r = 4 in the series colour, with a 2px surface ring. */
function Marker({
  x,
  y,
  color,
}: {
  x: number;
  y: number;
  color: string;
}): ReactNode {
  return (
    <circle
      cx={x}
      cy={y}
      r={MARK.marker}
      fill={color}
      stroke={CHART.surface}
      strokeWidth={MARK.ring}
      data-mark="marker"
    />
  );
}

function plot(
  values: readonly (number | null)[],
  X: (i: number) => number,
  Y: (v: number) => number,
): PlotPoint[] {
  return values.map((v, i) => (v === null ? null : { x: X(i), y: Y(v) }));
}

/** A mirror series' value at `i`; negative values have no side to go to. */
function nonNegative(s: ChartSeries, i: number): number | null {
  const v = s.values[i] ?? null;
  if (v !== null && v < 0) {
    throw new Error(
      `TimeChart: mirror series "${s.key}" is negative (${v}) at bucket ${i}`,
    );
  }
  return v;
}

function tooltipRows(
  kind: TimeChartKind,
  series: readonly ColoredSeries[],
  compare: ChartCompare | null,
  i: number,
  unit: ChartUnit,
): TooltipRow[] {
  const rows: TooltipRow[] = [];
  const shape = kind === "line" ? "line" : "rect";
  if (kind === "net") {
    const s = series[0]!;
    const v = s.values[i] ?? null;
    rows.push({
      key: s.key,
      shape: "rect",
      color: v !== null && v < 0 ? CHART.negative : CHART.positive,
      value: formatSigned(unit, v),
      label: s.label,
    });
  } else {
    if (kind === "stack" && series.length > 1) {
      rows.push({
        key: "__total",
        shape: "none",
        value: formatExact(unit, stackTotal(series, i)),
        label: "Total",
      });
    }
    // A stack reads top-down in the tooltip, as it does on the chart.
    const ordered = kind === "stack" ? [...series].reverse() : series;
    for (const s of ordered) {
      rows.push({
        key: s.key,
        shape,
        color: s.color,
        value: formatExact(unit, s.values[i] ?? null),
        label: s.label,
      });
    }
  }
  if (compare) {
    rows.push({
      key: "__compare",
      shape: "dash",
      value: formatExact(unit, compare.values[i] ?? null),
      label: compare.label,
    });
  }
  return rows;
}
