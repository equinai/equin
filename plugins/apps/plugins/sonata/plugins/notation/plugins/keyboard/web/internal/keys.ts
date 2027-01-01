import {
  alteredLetters,
  naturalMidi,
  spelledName,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import type {
  KeyLight,
  LineKeys,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";

/** The whole piano. */
const PIANO = { low: 21, high: 108 };
/** At least four octaves, or a short piece has keys as wide as a hand. */
const LEAST = 47;

/** The keys a piece of these pitches is shown on: whole octaves, C to B. */
export function pieceRange(pitches: readonly number[]): {
  low: number;
  high: number;
} {
  let low = Infinity;
  let high = -Infinity;
  for (const p of pitches) {
    low = Math.min(low, p);
    high = Math.max(high, p);
  }
  if (low > high) return PIANO;
  low -= low % 12;
  high += 11 - (high % 12);
  while (high - low < LEAST) {
    // Towards the middle of the piano first.
    if (60 - low < high - 60) low -= 12;
    else high += 12;
  }
  return { low: Math.max(PIANO.low, low), high: Math.min(PIANO.high, high) };
}

export function allKeys(): { low: number; high: number } {
  return PIANO;
}

/** One key to light: a pitch is lit once, whichever staves it is on. */
export interface LitKey {
  readonly name: string;
  readonly color: string;
  readonly look: KeyLight["look"];
}

/** The keys to light between `low` and `high`, by pitch. */
export function litKeys(
  keys: LineKeys,
  { low, high }: { low: number; high: number },
  neutral: string,
): ReadonlyMap<number, LitKey> {
  const lit = new Map<number, LitKey>();
  if (keys.kind === "notes") {
    for (const l of keys.lights)
      // Two voices or hands on one key: the brightest comes first.
      if (l.midi >= low && l.midi <= high && !lit.has(l.midi))
        lit.set(l.midi, {
          name: spelledName(l, { octave: false }),
          color: l.color,
          look: l.look,
        });
    return lit;
  }
  const alter = Math.sign(keys.fifths);
  for (const diatonic of alteredLetters(keys.fifths)) {
    const name = spelledName({ diatonic, alter }, { octave: false });
    const key = naturalMidi(diatonic) + alter;
    for (let p = low + ((((key - low) % 12) + 12) % 12); p <= high; p += 12)
      lit.set(p, { name, color: neutral, look: "full" });
  }
  return lit;
}
