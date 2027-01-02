import { useMemo } from "react";
import {
  CHART_HEIGHT,
  LiveChart,
  chartBuckets,
  fillGaps,
} from "@plugins/stats/plugins/commits/web";
import { TimeChart } from "@plugins/primitives/plugins/metrics/plugins/chart-kit/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { costDaily, type CostDay } from "../../shared/values";
import { cumulativeCost, costDaysNote } from "../../shared/derive";
import { useShowEmptyDays } from "@plugins/stats/web";
import { useScope } from "./use-scope";

export function CumulativeCostChart() {
  const { scope } = useScope();
  // The same tuple as the daily chart: one read, the running sum derived here.
  const daily = useLive(costDaily, { scope });
  return (
    <LiveChart
      read={daily}
      subject="the daily cost"
      size="kit"
      isEmpty={(d) => d.days.length === 0}
      emptyText="No cost recorded yet."
      note={costDaysNote}
    >
      {(d) => <CumulativeCostBody days={d.days} />}
    </LiveChart>
  );
}

function CumulativeCostBody({ days }: { days: readonly CostDay[] }) {
  const { showEmptyDays } = useShowEmptyDays();
  const points = useMemo(() => {
    const raw = cumulativeCost(days);
    return showEmptyDays ? fillGaps(raw, "date", "day", "carry") : raw;
  }, [days, showEmptyDays]);
  return (
    <TimeChart
      label="Cumulative cost"
      kind="line"
      unit="usd"
      buckets={chartBuckets(points.map((p) => p.date))}
      series={[
        {
          key: "cost",
          label: "Cumulative",
          values: points.map((p) => p.cost),
        },
      ]}
      height={CHART_HEIGHT}
    />
  );
}
