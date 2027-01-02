import { useMemo } from "react";
import {
  CHART_HEIGHT,
  LiveChart,
  chartBuckets,
} from "@plugins/stats/plugins/commits/web";
import { TimeChart } from "@plugins/primitives/plugins/metrics/plugins/chart-kit/web";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  cumulativeSeries,
  tasksHistory,
  type TaskHistoryDay,
} from "../../shared";

// In the velocity chart's order, so a status has one colour in both.
const SERIES = [
  { key: "total", label: "Total" },
  { key: "completed", label: "Completed" },
  { key: "active", label: "Active" },
  { key: "dropped", label: "Dropped" },
] as const;

export function TasksCumulativeChart() {
  const history = useLive(tasksHistory);
  return (
    <LiveChart
      read={history}
      subject="the task history"
      size="kit"
      isEmpty={(days) => days.length === 0}
      emptyText="No tasks yet."
    >
      {(days) => <CumulativeChart days={days} />}
    </LiveChart>
  );
}

function CumulativeChart({ days }: { days: readonly TaskHistoryDay[] }) {
  const points = useMemo(() => cumulativeSeries(days), [days]);
  return (
    <TimeChart
      label="Tasks over time, by status"
      kind="line"
      buckets={chartBuckets(points.map((p) => p.date))}
      series={SERIES.map((s) => ({
        ...s,
        values: points.map((p) => p[s.key]),
      }))}
      height={CHART_HEIGHT}
      hideable
    />
  );
}
