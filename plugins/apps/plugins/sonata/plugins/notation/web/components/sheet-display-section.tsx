import { useId } from "react";
import { usePlayerView } from "@plugins/apps/plugins/sonata/plugins/player/web";
import { useConfig, useSetConfig } from "@plugins/config_v2/web";
import { ResourceErrorInline } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { NumberStepper } from "@plugins/primitives/plugins/css/plugins/number-stepper/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Switch } from "@plugins/primitives/plugins/css/plugins/switch/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { SegmentedControl } from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import { WithTooltip } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { NOTE_SIZE, notationConfig } from "../../shared/config";
import { NOTATION_DISPLAY } from "../display-id";
import type { SheetAidGroup } from "../slots";
import { aidLabel, useSheetAids, type SheetAid } from "../use-sheet-aids";
import { switchAid } from "../internal/switch-aid";
import "./sheet.css";

const infoIcon = symbol("info");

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
    <WithTooltip
      content={
        aidsOn
          ? "Turn every learning aid off. Your choices are kept."
          : "Turn your learning aids back on."
      }
    >
      <Switch
        checked={aidsOn}
        onCheckedChange={(on) => setConfig("aidsOn", on)}
        aria-label="Learning aids"
      />
    </WithTooltip>
  );
}

/** How the sheet is laid out, then a switch for each learning aid. */
export function SheetDisplaySection() {
  const { layout, noteSize, aidsOn } = useConfig(notationConfig);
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
        <div
          className="sonata-sheet-aids"
          data-off={aidsOn ? undefined : ""}
          inert={!aidsOn}
        >
          <Stack gap="md">
            {GROUPS.map(({ id, label }) => {
              const members = aids.data.filter((a) => a.group === id);
              return members.length === 0 ? null : (
                <Stack key={id} gap="xs">
                  <Text variant="eyebrow" tone="muted">
                    {label}
                  </Text>
                  {members.map((aid) => (
                    <AidRow key={aid.id} aid={aid} aids={aids.data} />
                  ))}
                </Stack>
              );
            })}
          </Stack>
        </div>
      )}
    </Stack>
  );
}

function AidRow({
  aid,
  aids: all,
}: {
  aid: SheetAid;
  aids: readonly SheetAid[];
}) {
  const labelId = useId();
  const { layout, aids } = useConfig(notationConfig);
  const setConfig = useSetConfig(notationConfig);
  const { on, controls: Controls } = aid;
  return (
    <Stack direction="row" gap="sm" align="start">
      <svg
        className="sonata-sheet-aid-picture"
        data-on={on ? "" : undefined}
        viewBox="0 0 42 32"
        aria-hidden
      >
        {aid.picture}
      </svg>
      <Fill>
        <Stack gap="xs">
          <Stack
            direction="row"
            gap="sm"
            align="center"
            className="sonata-sheet-aid-name"
          >
            <Fill>
              <Text id={labelId} variant="body">
                {aidLabel(aid, layout === "pages" ? "pages" : "scroll")}
              </Text>
            </Fill>
            {aid.about !== undefined && (
              <IconButton
                icon={infoIcon}
                glyph="small"
                label={`About ${aidLabel(aid, "scroll")}`}
                tooltip={aid.about}
              />
            )}
            <Switch
              data-sheet-aid={aid.id}
              checked={on}
              onCheckedChange={(next) =>
                setConfig("aids", { ...aids, ...switchAid(all, aid.id, next) })
              }
              aria-labelledby={labelId}
            />
          </Stack>
          {on && Controls !== undefined ? <Controls /> : null}
        </Stack>
      </Fill>
    </Stack>
  );
}
