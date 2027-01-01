import type { SonataLookStyle } from "@plugins/apps/plugins/sonata/plugins/look/core";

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
