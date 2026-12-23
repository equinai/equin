import type { ReactElement, ReactNode } from "react";
import {
  Button,
  ControlSizeProvider,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  WithTooltip,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { subThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import {
  groupScenes,
  sceneLabel,
  type PrototypeMeta,
  type PrototypeScene,
} from "@plugins/apps/plugins/prototypes/plugins/files/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import type { PrototypeFrame } from "../internal/canvas-model";
import { frameChipsTheme } from "../internal/sub-themes";
import { documentScenes, frameSceneOf, usePrototypeDetail } from "../context";

const sceneIcon = symbol("movie");
const chevronDownIcon = symbol("keyboard-arrow-down");

/** The radio value of the start (no scene): never a scene name, which starts with a letter. */
const START = "";

/**
 * A frame header's scene pill: the scene the frame opens on ("Start" — the
 * page as it loads — or the scene's label), opening a menu of "Start" and
 * every scene the frame's document declares (its label, its name). Scenes
 * declared under a `prototype-scene-group` sit in one submenu per group, its
 * entry naming the scene shown when it is one of them, so a long list stays a
 * short menu. Picking one opens the frame on it (`setScene`) — for frame A,
 * that is the URL's `;scene=`. Narrow, it drops the chevron.
 *
 * Renders nothing for a document that declares no scene. A scene its document
 * does not declare (a stale link, an older version) reads as its bare name,
 * with nothing checked: the frame itself says it shows the start instead.
 * Its 22px look is the frame box's (`frameChipsTheme`), like the options chip.
 */
export function ScenePill({
  frame,
  meta,
  narrow,
}: {
  frame: PrototypeFrame;
  meta: PrototypeMeta;
  narrow: boolean;
}): ReactElement | null {
  const scenes = documentScenes(meta, frame.version);
  if (scenes.length === 0) return null;
  const current = frameSceneOf(frame, meta);
  const label =
    current.kind === "start"
      ? "Start"
      : current.kind === "scene"
        ? sceneLabel(current.scene)
        : current.name;
  return (
    <Theme name={subThemeScope(frameChipsTheme)} surface="none">
      <ControlSizeProvider size="sm">
        <DropdownMenu>
          <WithTooltip content="Scene">
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  aria-label={`Prototype scene: ${label}`}
                  className="text-muted-foreground"
                />
              }
            >
              <Icon icon={sceneIcon} className="text-faint-foreground" />
              <Text variant="group">{label}</Text>
              {narrow ? null : (
                <Icon
                  icon={chevronDownIcon}
                  className="text-faint-foreground"
                />
              )}
            </DropdownMenuTrigger>
          </WithTooltip>
          <DropdownMenuContent align="center">
            <SceneRadioGroup frame={frame}>
              <DropdownMenuRadioItem value={START}>Start</DropdownMenuRadioItem>
            </SceneRadioGroup>
            {groupScenes(scenes).map((group, i) => {
              // A run is keyed by its place: two runs may share a label.
              const key = `${String(i)}:${group.label ?? ""}`;
              if (group.label === null) {
                return (
                  <SceneRadioGroup key={key} frame={frame}>
                    <SceneItems scenes={group.scenes} />
                  </SceneRadioGroup>
                );
              }
              const shown = group.scenes.find((s) => s.name === frame.scene);
              return (
                <DropdownMenuSub key={key}>
                  <DropdownMenuSubTrigger>
                    <Fill>{group.label}</Fill>
                    {shown === undefined ? null : (
                      <Text variant="caption" tone="faint">
                        {sceneLabel(shown)}
                      </Text>
                    )}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <SceneRadioGroup frame={frame}>
                      <SceneItems scenes={group.scenes} />
                    </SceneRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </ControlSizeProvider>
    </Theme>
  );
}

/** A run of scene items, checked on the frame's scene; a pick opens the frame on it. */
function SceneRadioGroup({
  frame,
  children,
}: {
  frame: PrototypeFrame;
  children: ReactNode;
}): ReactElement {
  const { dispatch } = usePrototypeDetail();
  return (
    <DropdownMenuRadioGroup
      value={frame.scene ?? START}
      onValueChange={(value: string) =>
        dispatch({
          type: "setScene",
          id: frame.id,
          scene: value === START ? null : value,
        })
      }
    >
      {children}
    </DropdownMenuRadioGroup>
  );
}

/** One radio item per scene: its label, then its name in mono. */
function SceneItems({
  scenes,
}: {
  scenes: readonly PrototypeScene[];
}): ReactElement {
  return (
    <>
      {scenes.map((scene) => (
        <DropdownMenuRadioItem key={scene.name} value={scene.name}>
          {sceneLabel(scene)}{" "}
          <Text variant="code" tone="muted">
            {scene.name}
          </Text>
        </DropdownMenuRadioItem>
      ))}
    </>
  );
}
