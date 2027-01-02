import { TimeChart } from "@plugins/primitives/plugins/metrics/plugins/chart-kit/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { CHART_HEIGHT, chartBuckets } from "@plugins/stats/plugins/commits/web";
import { pushesStepBreakdown, type PushBucket } from "../../shared/values";
import { PushChartFrame } from "./push-chart-frame";

const SERIES = [
  { key: "fetch", label: "Fetch" },
  { key: "rebase", label: "Rebase" },
  { key: "checks", label: "Checks" },
  { key: "push", label: "Push" },
  { key: "other", label: "Other" },
] as const;

export function StepBreakdownChart({ bucket }: { bucket: PushBucket }) {
  const result = useLive(pushesStepBreakdown, { bucket });

  return (
    <PushChartFrame
      title="Avg step duration"
      subject="the push step breakdown"
      bucket={bucket}
      result={result}
    >
      {(points) => (
        <TimeChart
          label="Average push duration, by step"
          kind="stack"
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
