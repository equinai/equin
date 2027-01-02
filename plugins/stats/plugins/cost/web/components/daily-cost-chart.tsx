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

export function DailyCostChart() {
  const { scope } = useScope();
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
      {(d) => <DailyCostBody days={d.days} models={d.models} />}
    </LiveChart>
  );
}

function DailyCostBody({
  days,
  models,
}: {
  days: readonly CostDay[];
  models: readonly string[];
}) {
  const { showEmptyDays } = useShowEmptyDays();
  const points = useMemo(() => {
    const raw = days.map((p) => ({ date: p.date, ...p.byModel }));
    return showEmptyDays ? fillGaps(raw, "date", "day") : raw;
  }, [days, showEmptyDays]);
  const rows: Record<string, string | number>[] = points;
  // Costliest first: past the palette's slots the kit folds the tail into
  // "Other", which must be the cheap models.
  const ranked = useMemo(
    () =>
      models
        .map((model) => ({
          model,
          cost: days.reduce((sum, d) => sum + (d.byModel[model] ?? 0), 0),
        }))
        .sort((a, b) => b.cost - a.cost)
        .map((m) => m.model),
    [days, models],
  );

  return (
    <TimeChart
      label="Cost per day, by model"
      kind="stack"
      unit="usd"
      split
      buckets={chartBuckets(points.map((p) => p.date))}
      series={ranked.map((m) => ({
        key: m,
        label: m,
        values: rows.map((r) => Number(r[m] ?? 0)),
      }))}
      height={CHART_HEIGHT}
    />
  );
}
