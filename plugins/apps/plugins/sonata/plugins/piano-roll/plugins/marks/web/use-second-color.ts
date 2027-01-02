import { useCallback } from "react";
import type { Note } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { useTrackColorLook } from "@plugins/apps/plugins/sonata/plugins/track-mixer/web";
import { useMarksInForce } from "./use-roll-marks";

/**
 * The base colour of a note, for its track's: the track's second colour where a
 * mark in force asks for it. One answer for the falling notes and their keys.
 */
export function useSecondColor(): (note: Note, trackColor: string) => string {
  const marks = useMarksInForce();
  const { secondVoice } = useTrackColorLook();
  return useCallback(
    (note, trackColor) =>
      marks.some((m) => m.secondColor?.(note))
        ? secondVoice(trackColor)
        : trackColor,
    [marks, secondVoice],
  );
}
