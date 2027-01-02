import { useMemo, useState } from "react";
import { useConfig } from "@plugins/config_v2/web";
import { useShowEmptyDays } from "@plugins/stats/web";
import { commitsConfig } from "../../shared/config";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  SegmentedControl,
  ToggleChip,
} from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import {
  CATEGORICAL_SLOTS,
  categoricalColor,
} from "@plugins/primitives/plugins/metrics/plugins/chart-kit/core";
import { TimeChart } from "@plugins/primitives/plugins/metrics/plugins/chart-kit/web";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  commitsLines,
  commitsLinesByExt,
  type CommitBucket,
  commitPointsNote,
} from "../../shared";
import { LiveChart } from "./live-chart";
import {
  CHART_HEIGHT,
  axisProps,
  chartBuckets,
  barCursor,
  fillGaps,
  gridProps,
  lineCursor,
  tooltipContentStyle,
  tooltipLabelStyle,
  tooltipNumberFormatter,
  yAxisFormatter,
  numericTooltip,
} from "./chart-primitives";
import { ExcludedPathToggles } from "./excluded-path-toggles";

/** The named file types; the rest is "other", on the palette's last slot. */
const MAX_EXT = CATEGORICAL_SLOTS - 1;
const OTHER_KEY = "other";

interface LinesPoint {
  x: string;
  added: number;
  removed: number;
}

export function CumulativeLinesChart({ dedup }: { dedup?: boolean }) {
  const read = useLive(commitsLines, {
    series: { kind: "cumulative" },
    dedup: dedup ?? false,
  });
  return (
    <LiveChart
      read={read}
      subject="the lines changed"
      size="kit"
      isEmpty={(d) => d.points.length === 0}
      emptyText="No commits yet."
      note={commitPointsNote}
    >
      {({ points }) => <CumulativeLinesBody rawPoints={points} />}
    </LiveChart>
  );
}

function CumulativeLinesBody({ rawPoints }: { rawPoints: LinesPoint[] }) {
  const { showEmptyDays } = useShowEmptyDays();
  const points = useMemo(
    () =>
      showEmptyDays ? fillGaps(rawPoints, "x", "day", "carry") : rawPoints,
    [rawPoints, showEmptyDays],
  );
  return (
    <TimeChart
      label="Lines added, removed and net, over time"
      kind="area"
      unit="lines"
      buckets={chartBuckets(points.map((p) => p.x))}
      series={[
        {
          key: "net",
          label: "Net",
          values: points.map((p) => p.added - p.removed),
        },
        {
          key: "added",
          label: "Added",
          tone: "positive",
          values: points.map((p) => p.added),
        },
        {
          key: "removed",
          label: "Removed",
          tone: "negative",
          values: points.map((p) => -p.removed),
        },
      ]}
      height={CHART_HEIGHT}
      hideable
    />
  );
}

const BUCKETS: { id: CommitBucket; label: string }[] = [
  { id: "hour", label: "Hour" },
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
  { id: "year", label: "Year" },
];

export function LinesRateChart({
  bucket,
  dedup,
}: {
  bucket: CommitBucket;
  dedup?: boolean;
}) {
  const read = useLive(commitsLines, {
    series: { kind: "rate", bucket },
    dedup: dedup ?? false,
  });
  return (
    <LiveChart
      read={read}
      subject="the lines changed"
      size="kit"
      isEmpty={(d) => d.points.length === 0}
      emptyText="No commits yet."
      note={commitPointsNote}
    >
      {({ points }) => <LinesRateBody rawPoints={points} bucket={bucket} />}
    </LiveChart>
  );
}

function LinesRateBody({
  rawPoints,
  bucket,
}: {
  rawPoints: LinesPoint[];
  bucket: CommitBucket;
}) {
  const { showEmptyDays } = useShowEmptyDays();
  const points = useMemo(
    () => (showEmptyDays ? fillGaps(rawPoints, "x", bucket) : rawPoints),
    [rawPoints, showEmptyDays, bucket],
  );
  return (
    <TimeChart
      label={`Lines added and removed per ${bucket}`}
      kind="mirror"
      unit="lines"
      buckets={chartBuckets(points.map((p) => p.x))}
      series={[
        {
          key: "added",
          label: "Added",
          tone: "positive",
          values: points.map((p) => p.added),
        },
        {
          key: "removed",
          label: "Removed",
          tone: "negative",
          values: points.map((p) => p.removed),
        },
      ]}
      height={CHART_HEIGHT}
      hideable
    />
  );
}

// --- Breakdown by extension ---
// Still recharts: a type's net can be negative, and the kit stacks only values
// ≥ 0 (and cannot stack areas).

interface ByExtPoint {
  x: string;
  byExt: Record<string, { added: number; removed: number }>;
}

/** The types with the most changed lines over `points` (each its own total), most first. */
function topExtensions(points: ByExtPoint[]): string[] {
  const totals = new Map<string, number>();
  for (const p of points) {
    for (const [ext, s] of Object.entries(p.byExt)) {
      totals.set(ext, (totals.get(ext) ?? 0) + s.added + s.removed);
    }
  }
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_EXT)
    .map(([ext]) => ext);
}

function flattenByExt(
  points: ByExtPoint[],
  exts: string[],
): Record<string, string | number>[] {
  const extSet = new Set(exts);
  return points.map((p) => {
    const row: Record<string, string | number> = { x: p.x };
    let otherNet = 0;
    for (const [ext, s] of Object.entries(p.byExt)) {
      const net = s.added - s.removed;
      if (extSet.has(ext)) {
        row[ext] = Number(row[ext] ?? 0) + net;
      } else {
        otherNet += net;
      }
    }
    if (otherNet !== 0) row[OTHER_KEY] = Number(row[OTHER_KEY] ?? 0) + otherNet;
    return row;
  });
}

/** A type's colour: its rank among the named ones, or the last slot for the rest. */
function extColor(ext: string, exts: readonly string[]): string {
  const rank = exts.indexOf(ext);
  return categoricalColor(rank === -1 ? CATEGORICAL_SLOTS - 1 : rank);
}

export function CumulativeLinesBreakdownChart({ dedup }: { dedup?: boolean }) {
  const read = useLive(commitsLinesByExt, {
    series: { kind: "cumulative" },
    dedup: dedup ?? false,
  });
  return (
    <LiveChart
      read={read}
      subject="the lines changed"
      isEmpty={(d) => d.points.length === 0}
      emptyText="No commits yet."
      note={commitPointsNote}
    >
      {({ points }) => <CumulativeLinesBreakdownBody points={points} />}
    </LiveChart>
  );
}

function CumulativeLinesBreakdownBody({ points }: { points: ByExtPoint[] }) {
  const { showEmptyDays } = useShowEmptyDays();
  // Running totals: the last point alone holds each type's total, so the types
  // rank, and are coloured, as on the per-period chart.
  const exts = useMemo(() => topExtensions(points.slice(-1)), [points]);
  const rawFlat = useMemo(() => flattenByExt(points, exts), [points, exts]);
  const flatPoints = useMemo(
    () => (showEmptyDays ? fillGaps(rawFlat, "x", "day", "carry") : rawFlat),
    [rawFlat, showEmptyDays],
  );
  const allKeys = exts.includes(OTHER_KEY)
    ? exts
    : [
        ...new Set([
          ...exts,
          ...(flatPoints.some((p) => OTHER_KEY in p) ? [OTHER_KEY] : []),
        ]),
      ];

  return (
    <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={flatPoints}
            margin={{ top: 8, right: 16, bottom: 8, left: 0 }}
          >
            <CartesianGrid {...gridProps} />
        <XAxis dataKey="x" {...axisProps} minTickGap={32} />
            <YAxis
              {...axisProps}
              allowDecimals={false}
              width={48}
              tickFormatter={yAxisFormatter}
            />
            <ReferenceLine y={0} stroke="var(--border)" strokeWidth={1} />
            <Tooltip
              isAnimationActive={false}
              contentStyle={tooltipContentStyle}
              labelStyle={tooltipLabelStyle}
              cursor={lineCursor}
          formatter={numericTooltip((value, name) => [
                tooltipNumberFormatter(value),
                name,
          ])}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {allKeys.map((ext) => (
              <Area
                key={ext}
                type="monotone"
                dataKey={ext}
                name={ext}
                stackId="ext"
            stroke={extColor(ext, exts)}
            fill={extColor(ext, exts)}
                fillOpacity={0.7}
                strokeWidth={1}
                dot={false}
                activeDot={{ r: 3 }}
                isAnimationActive={false}
              />
            ))}
          </ComposedChart>
    </ResponsiveContainer>
  );
}

export function LinesRateBreakdownChart({
  bucket,
  dedup,
}: {
  bucket: CommitBucket;
  dedup?: boolean;
}) {
  const read = useLive(commitsLinesByExt, {
    series: { kind: "rate", bucket },
    dedup: dedup ?? false,
  });
  return (
    <LiveChart
      read={read}
      subject="the lines changed"
      isEmpty={(d) => d.points.length === 0}
      emptyText="No commits yet."
      note={commitPointsNote}
    >
      {({ points }) => (
        <LinesRateBreakdownBody points={points} bucket={bucket} />
      )}
    </LiveChart>
  );
}

function LinesRateBreakdownBody({
  points,
  bucket,
}: {
  points: ByExtPoint[];
  bucket: CommitBucket;
}) {
  const { showEmptyDays } = useShowEmptyDays();
  const exts = useMemo(() => topExtensions(points), [points]);
  const rawFlat = useMemo(() => flattenByExt(points, exts), [points, exts]);
  const flatPoints = useMemo(
    () => (showEmptyDays ? fillGaps(rawFlat, "x", bucket) : rawFlat),
    [rawFlat, showEmptyDays, bucket],
  );
  const hasOther = flatPoints.some((p) => OTHER_KEY in p);
  const allKeys = hasOther ? [...exts, OTHER_KEY] : exts;

  return (
    <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={flatPoints}
            margin={{ top: 8, right: 16, bottom: 8, left: 0 }}
            stackOffset="sign"
          >
            <CartesianGrid {...gridProps} />
        <XAxis dataKey="x" {...axisProps} minTickGap={32} />
            <YAxis
              {...axisProps}
              allowDecimals={false}
              width={48}
              tickFormatter={yAxisFormatter}
            />
            <Tooltip
              isAnimationActive={false}
              contentStyle={tooltipContentStyle}
              labelStyle={tooltipLabelStyle}
              cursor={barCursor}
          formatter={numericTooltip((value, name) => [
                tooltipNumberFormatter(value),
                name,
          ])}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {allKeys.map((ext) => (
              <Bar
                key={ext}
                dataKey={ext}
                name={ext}
                stackId="ext"
            fill={extColor(ext, exts)}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
    </ResponsiveContainer>
  );
}

export function LinesChartsSection() {
  const [byType, setByType] = useState(false);
  const [bucket, setBucket] = useState<CommitBucket>("day");
  // The lines values read the excluded paths from server config and recompute
  // when it changes, so a toggle needs no refetch here.
  const { filterRebases } = useConfig(commitsConfig);

  return (
    <Stack gap="xl">
      <Stack direction="row" gap="lg" align="center" justify="between">
        <ExcludedPathToggles dense />
        <ToggleChip
          active={byType}
          onClick={() => setByType((v) => !v)}
          className={rigidClass()}
        >
          By type
        </ToggleChip>
      </Stack>
      <Stack gap="md">
        <Text
          as="h3"
          variant="caption"
          className="font-medium text-muted-foreground"
        >
          Over time
        </Text>
        {byType ? (
          <CumulativeLinesBreakdownChart dedup={filterRebases} />
        ) : (
          <CumulativeLinesChart dedup={filterRebases} />
        )}
      </Stack>
      <Stack gap="md">
        <Text
          as="h3"
          variant="caption"
          className="font-medium text-muted-foreground"
        >
          Per period
        </Text>
        {byType ? (
          <LinesRateBreakdownChart bucket={bucket} dedup={filterRebases} />
        ) : (
          <LinesRateChart bucket={bucket} dedup={filterRebases} />
        )}
        <SegmentedControl
          options={BUCKETS}
          value={bucket}
          onChange={setBucket}
        />
      </Stack>
    </Stack>
  );
}
