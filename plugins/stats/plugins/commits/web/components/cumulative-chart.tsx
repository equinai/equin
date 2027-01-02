import { useMemo } from "react";
import { useShowEmptyDays } from "@plugins/stats/web";
import { TimeChart } from "@plugins/primitives/plugins/metrics/plugins/chart-kit/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { commitsCounts, commitPointsNote } from "../../shared";
import { LiveChart } from "./live-chart";
import { CHART_HEIGHT, chartBuckets, fillGaps } from "./chart-primitives";

interface Point {
  x: string;
  count: number;
}

export function CumulativeCommitsChart({ dedup }: { dedup?: boolean }) {
  const read = useLive(commitsCounts, {
    series: { kind: "cumulative" },
    dedup: dedup ?? false,
  });
  return (
    <LiveChart
      read={read}
      subject="the commit counts"
      size="kit"
      isEmpty={(d) => d.points.length === 0}
      emptyText="No commits yet."
      note={commitPointsNote}
    >
      {({ points }) => <CumulativeCommitsBody rawPoints={points} />}
    </LiveChart>
  );
}

function CumulativeCommitsBody({ rawPoints }: { rawPoints: Point[] }) {
  const { showEmptyDays } = useShowEmptyDays();
  const points = useMemo(
    () =>
      showEmptyDays ? fillGaps(rawPoints, "x", "day", "carry") : rawPoints,
    [rawPoints, showEmptyDays],
  );
  return (
    <TimeChart
      label="Commits over time"
      kind="line"
      buckets={chartBuckets(points.map((p) => p.x))}
      series={[
        {
          key: "count",
          label: "Commits",
          values: points.map((p) => p.count),
        },
      ]}
      height={CHART_HEIGHT}
    />
  );
}
