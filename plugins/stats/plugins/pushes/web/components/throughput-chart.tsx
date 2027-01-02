import { TimeChart } from "@plugins/primitives/plugins/metrics/plugins/chart-kit/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { CHART_HEIGHT, chartBuckets } from "@plugins/stats/plugins/commits/web";
import { pushesThroughput, type PushBucket } from "../../shared/values";
import { PushChartFrame } from "./push-chart-frame";

const SERIES = [
  { key: "success", label: "Success", tone: "positive" },
  { key: "failed", label: "Failed", tone: "negative" },
] as const;

export function ThroughputChart({ bucket }: { bucket: PushBucket }) {
  const result = useLive(pushesThroughput, { bucket });

  return (
    <PushChartFrame
      title="Push throughput"
      subject="the push throughput"
      bucket={bucket}
      result={result}
    >
      {(points) => (
        <TimeChart
          label="Pushes, by outcome"
          kind="stack"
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
