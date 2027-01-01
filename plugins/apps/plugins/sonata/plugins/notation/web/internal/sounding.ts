import type { PrintedStrike } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import { buildActiveNoteIndex } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { EARLY, type SheetMoment } from "./moments";

/** The strikes sounding at a beat, whichever line they are printed on. */
export type SoundingAt = (beat: number) => readonly PrintedStrike[];

/** Index `moments` once, so that asking on every frame costs a few notes. */
export function soundingIndex(moments: readonly SheetMoment[]): SoundingAt {
  const index = buildActiveNoteIndex(
    moments
      .flatMap((m) => m.strikes)
      .map((strike) => ({
        start: strike.start,
        duration: strike.end - strike.start,
        strike,
      })),
  );
  return (beat) => index.at(beat + EARLY).map((n) => n.strike);
}
