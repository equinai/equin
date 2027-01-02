import {
  markDistance,
  type MarkInk,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";

/** How far from its ink a sign still answers, in px. */
export const HOVER_REACH = 6;

/** The sign at a point: the nearest within reach, the last drawn of equals. */
export function signAt<S extends MarkInk>(
  signs: readonly S[],
  x: number,
  y: number,
): S | null {
  let best: S | null = null;
  let nearest = HOVER_REACH;
  for (const sign of signs) {
    const { box, line } = markDistance(sign, x, y);
    const off = Math.min(box, line);
    if (off > nearest) continue;
    best = sign;
    nearest = off;
  }
  return best;
}
