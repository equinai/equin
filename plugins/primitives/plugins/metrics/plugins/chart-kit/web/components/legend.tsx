import type { ReactNode } from "react";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import {
  Button,
  ControlSizeProvider,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import type { TimeChartKind } from "../../core";
import { KeyMark } from "./key-mark";

export interface LegendProps {
  /** The series, colours resolved. */
  series: readonly { key: string; label: string; color: string }[];
  kind: TimeChartKind;
  /** The compare line's label, when one is drawn. */
  compareLabel?: string | null;
  /** The series are a split's members: even a lone one is named. */
  split?: boolean;
  /** The keys of the series not drawn. */
  hidden?: ReadonlySet<string>;
  /** Makes each series' entry a button that hides or shows it. */
  onToggle?: (key: string) => void;
}

/**
 * A chart's legend. Present only when there is something to tell apart — two or
 * more series, a split's members, or a compare line; any other single series is named by its card's title.
 * Keys mirror the mark (a square for bars / areas, a stroke for lines); the
 * labels stay in text tokens. With `onToggle` each series' entry is a button.
 */
export function Legend({
  series,
  kind,
  compareLabel,
  split = false,
  hidden,
  onToggle,
}: LegendProps): ReactNode {
  const showSeries = series.length > (split ? 0 : 1);
  if (!showSeries && !compareLabel) return null;
  const shape = kind === "line" ? "line" : "rect";
  return (
    <ControlSizeProvider size="xs">
      <Cluster gap={onToggle ? "xs" : "md"} role="list" aria-label="Legend">
        {showSeries &&
          series.map((s) => {
            const off = hidden?.has(s.key) ?? false;
            const entry = (
              <Stack direction="row" gap="xs" align="center">
                <KeyMark shape={shape} color={s.color} />
                <Text
                  variant="caption"
                  tone={off ? "faint" : "subtle"}
                  className={off ? "line-through" : undefined}
                >
                  {s.label}
                </Text>
              </Stack>
            );
            return (
              <div key={s.key} role="listitem">
                {onToggle ? (
                  <Button
                    variant="ghost"
                    aria-label={`${off ? "Show" : "Hide"} ${s.label}`}
                    onClick={() => onToggle(s.key)}
                  >
                    {entry}
                  </Button>
                ) : (
                  entry
                )}
              </div>
            );
          })}
        {compareLabel && (
          <Stack direction="row" gap="xs" align="center" role="listitem">
            <KeyMark shape="dash" />
            <Text variant="caption" tone="subtle">
              {compareLabel}
            </Text>
          </Stack>
        )}
      </Cluster>
    </ControlSizeProvider>
  );
}
