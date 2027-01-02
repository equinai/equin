import type { RollSign } from "../roll-sign";

// Which signs are drawn. A long song has hundreds, and a loop repeats them: only
// those near the screen are, chosen anew each half screen of playing.

/** Px a sign may reach out of the beats it spans: an accidental over its note's foot. */
const REACH = 64;

/** The half screen the playhead is in. `y` is its place in the roll's content. */
export function chunkOf(y: number, laneHeight: number): number {
  return Math.floor(y / chunkHeight(laneHeight));
}

/**
 * The content that can be on screen while the playhead is in `chunk`: from the
 * lane's height above it (what is to come) down to it.
 */
export function nearby(
  chunk: number,
  laneHeight: number,
): { readonly top: number; readonly bottom: number } {
  const h = chunkHeight(laneHeight);
  return {
    top: chunk * h - laneHeight - REACH,
    bottom: (chunk + 1) * h + REACH,
  };
}

/**
 * Px a beat takes at the least for signs to be drawn. Zoomed out to a whole song,
 * everything is on screen at once, on top of each other: there is nothing to read
 * and hundreds of signs to lay at every step of the zoom.
 */
const LEGIBLE = 10;

/** The signs to draw over `span` of the content: none where they would pile up. */
export function signsNear<S extends Pick<RollSign, "from" | "to">>(
  signs: readonly S[],
  { top, bottom }: ReturnType<typeof nearby>,
  yToBeat: (y: number) => number,
): S[] {
  const [from, to] = [yToBeat(bottom), yToBeat(top)];
  return to - from > (bottom - top) / LEGIBLE
    ? []
    : signsBetween(signs, from, to);
}

/** The signs that touch the beats `[from, to]`. */
export function signsBetween<S extends Pick<RollSign, "from" | "to">>(
  signs: readonly S[],
  from: number,
  to: number,
): S[] {
  return signs.filter((s) => s.to >= from && s.from <= to);
}

const chunkHeight = (laneHeight: number) => Math.max(1, laneHeight / 2);
