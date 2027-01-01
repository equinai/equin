import { useConfig, useSetConfig } from "@plugins/config_v2/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { SegmentedControl } from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import { sheetKeyboardConfig } from "../../shared/config";

const RANGES = [
  { id: "piece", label: "This piece" },
  { id: "all", label: "All 88" },
] as const;

export function RangeControl() {
  const { range } = useConfig(sheetKeyboardConfig);
  const setConfig = useSetConfig(sheetKeyboardConfig);
  return (
    <Stack direction="row" gap="sm" align="center">
      <Fill>
        <Text variant="caption" tone="muted">
          Keys
        </Text>
      </Fill>
      <SegmentedControl
        label="Keys"
        options={RANGES}
        value={range === "all" ? "all" : "piece"}
        onChange={(next) => setConfig("range", next)}
      />
    </Stack>
  );
}
