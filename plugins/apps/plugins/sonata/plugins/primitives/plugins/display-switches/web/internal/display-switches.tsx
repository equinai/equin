import { useId, type ReactNode } from "react";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Switch } from "@plugins/primitives/plugins/css/plugins/switch/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { WithTooltip } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import "./display-switches.css";

const infoIcon = symbol("info");

/** What a picture is drawn on, as the display it is of: white paper, or night. */
export type PictureGround = "paper" | "night";

/** One thing a display can draw, as its switch. */
export interface DisplaySwitch<Group extends string = string> {
  readonly id: string;
  readonly group: Group;
  readonly label: string;
  /** SVG content of a 42 by 32 box, in `currentColor` on the picture ground. */
  readonly picture: ReactNode;
  readonly on: boolean;
  /** Why it helps, behind an (i) beside its name. */
  readonly about?: string;
  /** A few words under the name. */
  readonly note?: string;
  /** Settings of its own, under the switch while it is on. */
  readonly controls?: ReactNode;
}

/** The switches of a display, in their groups. An empty group is not titled. */
export function DisplaySwitches<Group extends string>({
  groups,
  switches,
  ground,
  enabled,
  onSwitch,
}: {
  groups: readonly { readonly id: Group; readonly label: string }[];
  switches: readonly DisplaySwitch<Group>[];
  ground: PictureGround;
  /** The master switch: off, the rows stand back and cannot be used. */
  enabled: boolean;
  onSwitch: (id: string, on: boolean) => void;
}) {
  return (
    <div
      className="sonata-display-switches"
      data-off={enabled ? undefined : ""}
      inert={!enabled}
    >
      <Stack gap="md">
        {groups.map(({ id, label }) => {
          const members = switches.filter((s) => s.group === id);
          return members.length === 0 ? null : (
            <Stack key={id} gap="xs">
              <Text variant="eyebrow" tone="muted">
                {label}
              </Text>
              {members.map((s) => (
                <SwitchRow
                  key={s.id}
                  item={s}
                  ground={ground}
                  onSwitch={(on) => onSwitch(s.id, on)}
                />
              ))}
            </Stack>
          );
        })}
      </Stack>
    </div>
  );
}

function SwitchRow({
  item: { id, label, picture, on, about, note, controls },
  ground,
  onSwitch,
}: {
  item: DisplaySwitch;
  ground: PictureGround;
  onSwitch: (on: boolean) => void;
}) {
  const labelId = useId();
  const noteId = useId();
  return (
    <Stack direction="row" gap="sm" align="start">
      <svg
        className="sonata-display-switch-picture"
        data-ground={ground}
        data-on={on ? "" : undefined}
        viewBox="0 0 42 32"
        aria-hidden
      >
        {picture}
      </svg>
      <Fill>
        <Stack gap="xs">
          <Stack
            direction="row"
            gap="sm"
            align="center"
            className="sonata-display-switch-name"
          >
            <Fill>
              <Text id={labelId} variant="body">
                {label}
              </Text>
              {note !== undefined && (
                <Text id={noteId} variant="caption" tone="muted" as="div">
                  {note}
                </Text>
              )}
            </Fill>
            {about !== undefined && (
              <IconButton
                icon={infoIcon}
                glyph="small"
                label={`About ${label}`}
                tooltip={about}
              />
            )}
            <Switch
              data-display-switch={id}
              checked={on}
              onCheckedChange={onSwitch}
              aria-labelledby={labelId}
              aria-describedby={note === undefined ? undefined : noteId}
            />
          </Stack>
          {on ? controls : null}
        </Stack>
      </Fill>
    </Stack>
  );
}

/** A section's header switch: everything of the display at once. */
export function MasterSwitch({
  label,
  what,
  on,
  onSwitch,
}: {
  label: string;
  /** What it switches, as its tooltip says it: "learning aid". */
  what: string;
  on: boolean;
  onSwitch: (on: boolean) => void;
}) {
  return (
    <WithTooltip
      content={
        on
          ? `Turn every ${what} off. Your choices are kept.`
          : `Turn your ${what}s back on.`
      }
    >
      <Switch checked={on} onCheckedChange={onSwitch} aria-label={label} />
    </WithTooltip>
  );
}
