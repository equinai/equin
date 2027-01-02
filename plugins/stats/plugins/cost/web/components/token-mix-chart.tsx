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
import { costDaysNote } from "../../shared/derive";
import { useShowEmptyDays } from "@plugins/stats/web";
import { useScope } from "./use-scope";

const SERIES = [
  { key: "cacheRead" as const, label: "Cache read" },
  { key: "cacheCreation" as const, label: "Cache creation" },
  { key: "input" as const, label: "Input" },
  { key: "output" as const, label: "Output" },
];

export function TokenMixChart() {
  const { scope } = useScope();
  const daily = useLive(costDaily, { scope });
  return (
    <LiveChart
      read={daily}
      subject="the daily token mix"
      size="kit"
      isEmpty={(d) => d.days.length === 0}
      emptyText="No tokens recorded yet."
      note={costDaysNote}
    >
      {(d) => <TokenMixBody days={d.days} />}
    </LiveChart>
  );
}

function TokenMixBody({ days }: { days: readonly CostDay[] }) {
  const { showEmptyDays } = useShowEmptyDays();
  const points = useMemo(() => {
    const raw = days.map((d) => ({
      date: d.date,
      input: d.input,
      output: d.output,
      cacheCreation: d.cacheCreation,
      cacheRead: d.cacheRead,
    }));
    return showEmptyDays ? fillGaps(raw, "date", "day") : raw;
  }, [days, showEmptyDays]);

  return (
    <TimeChart
      label="Tokens per day, by kind"
      kind="stack"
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
