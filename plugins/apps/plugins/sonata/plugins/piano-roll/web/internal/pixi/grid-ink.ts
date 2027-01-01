import type { SonataLookStyle } from "@plugins/apps/plugins/sonata/plugins/look/core";
import type { PitchGuide } from "@plugins/apps/plugins/sonata/plugins/score/core";

type GridInk = SonataLookStyle["grid"];

/**
 * A look's grid ink with every rule standing out more: each alpha becomes what
 * `strength` layers of that rule painted over each other would give. So 1 is
 * the look itself, an alpha never reaches past opaque, the rules keep their
 * order (octave over mid-octave, bar over beat), and a rule the look does not
 * draw (alpha 0) stays undrawn.
 */
export function strengthenGridInk(ink: GridInk, strength: number): GridInk {
  if (strength === 1) return ink;
  const at = (alpha: number): number => 1 - (1 - alpha) ** strength;
  return {
    ...ink,
    barLineAlpha: at(ink.barLineAlpha),
    beatLineAlpha: at(ink.beatLineAlpha),
    octaveLineAlpha: at(ink.octaveLineAlpha),
    pitchLineAlpha: at(ink.pitchLineAlpha),
  };
}

/**
 * The tinted bands of a pitch axis, as fractions of the keys' width: each
 * strong guide (every C) to the next guide, or to the last key's edge. What is
 * between two bands is the other half of the octave, left bare.
 */
export function pitchBandSpans(
  guides: readonly PitchGuide[],
): { from: number; to: number }[] {
  const ordered = [...guides].sort((a, b) => a.frac - b.frac);
  return ordered.flatMap((g, i) =>
    g.strong ? [{ from: g.frac, to: ordered[i + 1]?.frac ?? 1 }] : [],
  );
}
