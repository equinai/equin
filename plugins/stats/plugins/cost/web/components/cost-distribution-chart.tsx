import { useLive } from "@plugins/network/plugins/live/web";
import { Histogram } from "@plugins/primitives/plugins/metrics/plugins/chart-kit/web";
import { CHART_HEIGHT, LiveChart } from "@plugins/stats/plugins/commits/web";
import { costDistribution } from "../../shared/values";
import { useScope } from "./use-scope";

export function CostDistributionChart() {
  const { scope } = useScope();
  const distribution = useLive(costDistribution, { scope });
  return (
    <LiveChart
      read={distribution}
      subject="the cost distribution"
      size="kit"
      isEmpty={(d) => d.buckets.every((b) => b.count === 0)}
      emptyText="No sessions recorded yet."
    >
      {({ buckets }) => (
        <Histogram
          label="Conversations by cost"
          bins={buckets.map((b) => ({
            label: b.label,
            range: b.label,
            count: b.count,
          }))}
          countLabel="conversations"
          height={CHART_HEIGHT}
        />
      )}
    </LiveChart>
  );
}
