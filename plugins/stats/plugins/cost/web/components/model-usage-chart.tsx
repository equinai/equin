import { useMemo } from "react";
import {
  CHART_HEIGHT,
  LiveChart,
  chartBuckets,
  fillGaps,
} from "@plugins/stats/plugins/commits/web";
import { TimeChart } from "@plugins/primitives/plugins/metrics/plugins/chart-kit/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { costSessionsDaily, type CostSessionDay } from "../../shared/values";
import { costDaysNote } from "../../shared/derive";
import { useShowEmptyDays } from "@plugins/stats/web";
import { useScope } from "./use-scope";

export function ModelUsageChart() {
  const { scope } = useScope();
  const sessions = useLive(costSessionsDaily, { scope });
  return (
    <LiveChart
      read={sessions}
      subject="the sessions per day"
      size="kit"
      isEmpty={(d) => d.days.length === 0}
      emptyText="No sessions recorded yet."
      note={costDaysNote}
    >
      {(d) => <ModelUsageBody days={d.days} families={d.families} />}
    </LiveChart>
  );
}

function ModelUsageBody({
  days,
  families,
}: {
  days: readonly CostSessionDay[];
  families: readonly string[];
}) {
  const { showEmptyDays } = useShowEmptyDays();
  const points = useMemo(() => {
    const raw = days.map((d) => {
      const byFamily: Record<string, number> = {};
      for (const f of families) byFamily[f] = d.byFamily[f]?.sessions ?? 0;
      return { date: d.date, ...byFamily };
    });
    return showEmptyDays ? fillGaps(raw, "date", "day") : raw;
  }, [days, families, showEmptyDays]);
  const rows: Record<string, string | number>[] = points;
  return (
    <TimeChart
      label="Sessions per day, by model family"
      kind="stack"
      split
      buckets={chartBuckets(points.map((p) => p.date))}
      series={families.map((f) => ({
        key: f,
        label: f,
        values: rows.map((r) => Number(r[f] ?? 0)),
      }))}
      height={CHART_HEIGHT}
    />
  );
}
