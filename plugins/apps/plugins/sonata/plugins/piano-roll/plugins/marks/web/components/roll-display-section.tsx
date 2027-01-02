import { useMemo } from "react";
import { useSongDocument } from "@plugins/apps/plugins/sonata/plugins/document/web";
import { usePlayerView } from "@plugins/apps/plugins/sonata/plugins/player/web";
import {
  DisplaySwitches,
  MasterSwitch,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/display-switches/web";
import { useConfig, useSetConfig } from "@plugins/config_v2/web";
import { ResourceErrorInline } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { rollMarksConfig } from "../../shared/config";
import { PIANO_ROLL_DISPLAY } from "../display-id";
import { marksNotIn } from "../internal/in-song";
import type { RollMarkGroup } from "../slots";
import { useRollMarks } from "../use-roll-marks";

const GROUPS: readonly { id: RollMarkGroup; label: string }[] = [
  { id: "playing", label: "How to play" },
  { id: "reading", label: "Reading" },
  { id: "hover", label: "On hover" },
];

/** The section is there while the piano roll is on screen. */
export function useRollShown(): boolean {
  return usePlayerView().displayId === PIANO_ROLL_DISPLAY;
}

/** Header action: every sheet mark at once. */
export function RollMarksSwitch() {
  const { marksOn } = useConfig(rollMarksConfig);
  const setConfig = useSetConfig(rollMarksConfig);
  return (
    <MasterSwitch
      label="Sheet marks"
      what="sheet mark"
      on={marksOn}
      onSwitch={(on) => setConfig("marksOn", on)}
    />
  );
}

/** A switch for each mark of the sheet the roll can show. */
export function RollDisplaySection() {
  const { marksOn, marks: flags } = useConfig(rollMarksConfig);
  const setConfig = useSetConfig(rollMarksConfig);
  const marks = useRollMarks();
  const { content } = useSongDocument();
  // Nothing is said to be missing before the song is known.
  const missing = useMemo(
    () =>
      marks.status === "ready" && content.kind === "ready"
        ? marksNotIn(marks.data, content.score)
        : null,
    [marks, content],
  );
  return marks.status === "loading" ? (
    <Loading variant="rows" count={3} />
  ) : marks.status === "error" ? (
    <ResourceErrorInline
      variant="block"
      subject="the sheet marks"
      error={marks.error}
      refetch={marks.refetch}
    />
  ) : (
    <DisplaySwitches
      groups={GROUPS}
      ground="night"
      enabled={marksOn}
      switches={marks.data.map(({ id, group, label, picture, on, about }) => ({
        id,
        group,
        label,
        picture,
        on,
        about,
        note: missing?.has(id) ? "Not in this song" : undefined,
      }))}
      onSwitch={(id, on) => setConfig("marks", { ...flags, [id]: on })}
    />
  );
}
