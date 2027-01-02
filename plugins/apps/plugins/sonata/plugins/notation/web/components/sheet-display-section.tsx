import { usePlayerView } from "@plugins/apps/plugins/sonata/plugins/player/web";
import {
  DisplaySwitches,
  MasterSwitch,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/display-switches/web";
import { useConfig, useSetConfig } from "@plugins/config_v2/web";
import { ResourceErrorInline } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { NumberStepper } from "@plugins/primitives/plugins/css/plugins/number-stepper/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { SegmentedControl } from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { NOTE_SIZE, notationConfig } from "../../shared/config";
import { NOTATION_DISPLAY } from "../display-id";
import type { SheetAidGroup } from "../slots";
import { aidLabel, useSheetAids } from "../use-sheet-aids";
import { switchAid } from "../internal/switch-aid";

const GROUPS: readonly { id: SheetAidGroup; label: string }[] = [
  { id: "playing", label: "While playing" },
  { id: "reading", label: "Reading" },
  { id: "hover", label: "On hover" },
];

const LAYOUTS = [
  { id: "scroll", label: "Scroll" },
  { id: "pages", label: "Pages" },
] as const;

/** The section is there while the sheet is on screen. */
export function useSheetShown(): boolean {
  return usePlayerView().displayId === NOTATION_DISPLAY;
}

/** Header action: every learning aid at once. */
export function SheetAidsSwitch() {
  const { aidsOn } = useConfig(notationConfig);
  const setConfig = useSetConfig(notationConfig);
  return (
    <MasterSwitch
      label="Learning aids"
      what="learning aid"
      on={aidsOn}
      onSwitch={(on) => setConfig("aidsOn", on)}
    />
  );
}

/** How the sheet is laid out, then a switch for each learning aid. */
export function SheetDisplaySection() {
  const { layout, noteSize, aidsOn, aids: flags } = useConfig(notationConfig);
  const setConfig = useSetConfig(notationConfig);
  const aids = useSheetAids();
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Stack direction="row" gap="sm" align="center">
          <Fill>
            <Text variant="body">Layout</Text>
          </Fill>
          <SegmentedControl
            label="Layout"
            options={LAYOUTS}
            value={layout === "pages" ? "pages" : "scroll"}
            onChange={(next) => setConfig("layout", next)}
          />
        </Stack>
        <Stack direction="row" gap="sm" align="center">
          <Fill>
            <Text variant="body">Note size, %</Text>
          </Fill>
          <NumberStepper
            label="Note size in percent"
            {...NOTE_SIZE}
            value={noteSize}
            onChange={(next) => setConfig("noteSize", next)}
          />
        </Stack>
      </Stack>
      {aids.status === "loading" ? (
        <Loading variant="rows" count={2} />
      ) : aids.status === "error" ? (
        <ResourceErrorInline
          variant="block"
          subject="the learning aids"
          error={aids.error}
          refetch={aids.refetch}
        />
      ) : (
        <DisplaySwitches
          groups={GROUPS}
          ground="paper"
          enabled={aidsOn}
          switches={aids.data.map(({ controls: Controls, ...aid }) => ({
            ...aid,
            label: aidLabel(aid, layout === "pages" ? "pages" : "scroll"),
            controls: Controls && <Controls />,
          }))}
          onSwitch={(id, on) =>
            setConfig("aids", { ...flags, ...switchAid(aids.data, id, on) })
          }
        />
      )}
    </Stack>
  );
}
