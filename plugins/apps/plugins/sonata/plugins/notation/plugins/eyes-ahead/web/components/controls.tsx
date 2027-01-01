import { useConfig, useSetConfig } from "@plugins/config_v2/web";
import {
  Placed,
  pct,
} from "@plugins/primitives/plugins/css/plugins/coords/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Slider } from "@plugins/primitives/plugins/css/plugins/slider/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { SegmentedControl } from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import { AHEAD, eyesAheadConfig } from "../../shared/config";
import { READERS } from "../internal/readers";

const BY = [
  { id: "note", label: "Note" },
  { id: "bar", label: "Whole bar" },
] as const;

const LEAVE = [
  { id: "staff", label: "Staff" },
  { id: "ghost", label: "Ghost" },
  { id: "card", label: "Card" },
] as const;

/** The option of `options` a config value names. */
const picked = <T extends string>(
  options: readonly { id: T }[],
  value: string,
): T => (options.find((o) => o.id === value) ?? options[0]!).id;

export function EyesAheadControls() {
  const { ahead, by, leave } = useConfig(eyesAheadConfig);
  const setConfig = useSetConfig(eyesAheadConfig);
  return (
    <Stack gap="xs">
      <Stack direction="row" gap="sm" align="center">
        <Fill>
          <Text variant="caption" tone="muted">
            Hidden before you play
          </Text>
        </Fill>
        <Text variant="caption">
          {ahead === 0 ? "None" : ahead === 1 ? "1 note" : `${ahead} notes`}
        </Text>
      </Stack>
      <Slider
        value={ahead}
        min={AHEAD.min}
        max={AHEAD.max}
        step={AHEAD.step}
        onValueChange={(next) => setConfig("ahead", next)}
        aria-label="Notes hidden ahead"
        className="w-full"
      />
      <div className="sonata-eyes-ahead-readers">
        {READERS.map((r) => (
          <Placed
            key={r.label}
            as="button"
            x={{ center: pct(r.ahead / AHEAD.max) }}
            y={{ start: 0 }}
            onClick={() => setConfig("ahead", r.ahead)}
          >
            <Text
              variant="caption"
              tone={r.ahead === ahead ? "default" : "muted"}
            >
              {r.label}
            </Text>
          </Placed>
        ))}
      </div>
      <Stack direction="row" gap="sm" align="center">
        <Fill>
          <Text variant="caption" tone="muted">
            Hide by
          </Text>
        </Fill>
        <SegmentedControl
          label="Hide by"
          options={BY}
          value={picked(BY, by)}
          onChange={(next) => setConfig("by", next)}
        />
      </Stack>
      <Stack direction="row" gap="sm" align="center">
        <Fill>
          <Text variant="caption" tone="muted">
            Leave
          </Text>
        </Fill>
        <SegmentedControl
          label="Leave"
          options={LEAVE}
          value={picked(LEAVE, leave)}
          onChange={(next) => setConfig("leave", next)}
        />
      </Stack>
    </Stack>
  );
}
