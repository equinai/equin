import { TimeChart } from "@plugins/primitives/plugins/metrics/plugins/chart-kit/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { CHART_HEIGHT, chartBuckets } from "@plugins/stats/plugins/commits/web";
import { pushesWaitTime, type PushBucket } from "../../shared/values";
import { PushChartFrame } from "./push-chart-frame";

const SERIES = [
  { key: "avg", label: "Avg wait" },
  { key: "max", label: "Max wait" },
] as const;

export function WaitTimeChart({ bucket }: { bucket: PushBucket }) {
  const result = useLive(pushesWaitTime, { bucket });

  return (
    <PushChartFrame
      title="Lock wait time"
      subject="the push wait times"
      bucket={bucket}
      result={result}
    >
      {(points) => (
        <TimeChart
          label="Time a push waited for the lock"
          // Lines: max contains avg, so the two cannot stack.
          kind="line"
          unit="seconds"
          buckets={chartBuckets(points.map((p) => p.bucket))}
          series={SERIES.map((s) => ({
            ...s,
            values: points.map((p) => p[s.key]),
          }))}
          height={CHART_HEIGHT}
        />
      )}
    </PushChartFrame>
  );
}
