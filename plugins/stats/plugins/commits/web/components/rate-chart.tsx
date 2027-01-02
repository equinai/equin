import { useMemo, useState } from "react";
import { SegmentedControl } from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { useShowEmptyDays } from "@plugins/stats/web";
import { TimeChart } from "@plugins/primitives/plugins/metrics/plugins/chart-kit/web";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  commitsCounts,
  type CommitBucket,
  commitPointsNote,
} from "../../shared";
import { LiveChart } from "./live-chart";
import { CHART_HEIGHT, chartBuckets, fillGaps } from "./chart-primitives";

const BUCKETS: { id: CommitBucket; label: string }[] = [
  { id: "hour", label: "Hour" },
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
  { id: "year", label: "Year" },
];

interface Point {
  x: string;
  count: number;
}

export function CommitsRateChart({ dedup }: { dedup?: boolean }) {
  const [bucket, setBucket] = useState<CommitBucket>("day");
  const read = useLive(commitsCounts, {
    series: { kind: "rate", bucket },
    dedup: dedup ?? false,
  });
  return (
    <Stack gap="md">
      <LiveChart
        read={read}
        subject="the commit counts"
        size="kit"
        isEmpty={(d) => d.points.length === 0}
        emptyText="No commits yet."
        note={commitPointsNote}
      >
        {({ points }) => <CommitsRateBody rawPoints={points} bucket={bucket} />}
      </LiveChart>
      <SegmentedControl options={BUCKETS} value={bucket} onChange={setBucket} />
    </Stack>
  );
}

function CommitsRateBody({
  rawPoints,
  bucket,
}: {
  rawPoints: Point[];
  bucket: CommitBucket;
}) {
  const { showEmptyDays } = useShowEmptyDays();
  const points = useMemo(
    () => (showEmptyDays ? fillGaps(rawPoints, "x", bucket) : rawPoints),
    [rawPoints, showEmptyDays, bucket],
  );
  return (
    <TimeChart
      label={`Commits per ${bucket}`}
      kind="stack"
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
