import type { PrintedStrike } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import { buildActiveNoteIndex } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { EARLY, type SheetMoment } from "./moments";

/**
 * The strikes sounding at a beat, whichever line they are printed on. In the
 * lead-in, those the piece begins with: where the band waits.
 */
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
  const first = moments[0]?.beat ?? 0;
  return (beat) => index.at(Math.max(beat, first) + EARLY).map((n) => n.strike);
}
