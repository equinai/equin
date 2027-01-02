import { useMemo } from "react";
import { useConfig } from "@plugins/config_v2/web";
import {
  performScore,
  strikeScore,
  type Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { swingDisplayConfig } from "../shared/config";

/**
 * The score as the falling-note views draw it (the roll, its effects, the key
 * lights, the pedal lane): swung like the audio when the user's
 * `swingFallingNotes` is on, so a note meets the now-line when it sounds;
 * straight otherwise. Ornaments, rolled chords and staccato
 * are drawn as played either way. The cursor stays on the straight axis — swing
 * moves beats only, never the tempo map, so a swung note's beat IS the cursor
 * beat it sounds at. Identity-stable for a song that plays as written.
 */
export function usePerformedScore(score: Score): Score {
  const { swingFallingNotes } = useConfig(swingDisplayConfig);
  return useMemo(
    () => (swingFallingNotes ? performScore(score) : strikeScore(score)),
    [swingFallingNotes, score],
  );
}
