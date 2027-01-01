import {
  spelledName,
  type SheetNote,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import { accidentalGlyph } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { CHORD_TEMPLATES } from "@plugins/apps/plugins/sonata/plugins/theory/core";

type Spelled = Pick<SheetNote, "midi" | "diatonic" | "alter">;

const mod = (a: number, n: number): number => ((a % n) + n) % n;

const INTERVALS = [
  "Unison",
  "Second",
  "Third",
  "Fourth",
  "Fifth",
  "Sixth",
  "Seventh",
  "Octave",
  "Ninth",
  "Tenth",
];

/** Sevenths struck without their fifth, and the ninth added to a triad. */
const MORE = [
  { symbol: "add9", intervals: [2, 4, 7] },
  { symbol: "7", intervals: [4, 10] },
  { symbol: "maj7", intervals: [4, 11] },
  { symbol: "m7", intervals: [3, 10] },
];

const SHAPES = new Map(
  [...MORE, ...CHORD_TEMPLATES].map(({ symbol, intervals }) => [
    shapeOf([0, ...intervals]),
    symbol,
  ]),
);

function shapeOf(semitones: readonly number[]): string {
  return [...new Set(semitones.map((s) => mod(s, 12)))]
    .sort((a, b) => a - b)
    .join(" ");
}

/**
 * What notes struck together are called, spelled as printed: an interval for
 * two, a chord over its bass, or `null` when they have no common name.
 */
export function togetherName(notes: readonly Spelled[]): string | null {
  const [a, b] = notes;
  if (a === undefined || b === undefined) return null;
  if (notes.length === 2)
    return INTERVALS[Math.abs(a.diatonic - b.diatonic)] ?? null;
  const upwards = [...notes].sort((p, q) => p.midi - q.midi);
  const bass = upwards[0]!;
  const name = (n: Spelled) => spelledName(n, { octave: false });
  for (const root of upwards) {
    const symbol = SHAPES.get(shapeOf(notes.map((n) => n.midi - root.midi)));
    if (symbol === undefined) continue;
    const over = mod(bass.midi - root.midi, 12) === 0 ? "" : `/${name(bass)}`;
    return `${name(root)}${symbol}${over}`;
  }
  return null;
}

/** The letter `fifths` up the circle from C. */
function onCircle(fifths: number): string {
  return (
    "FCGDAEB"[mod(fifths + 1, 7)]! +
    accidentalGlyph(Math.floor((fifths + 1) / 7))
  );
}

/** The two keys of a signature, and what it writes. */
export function signatureName(fifths: number): string {
  const count = Math.abs(fifths);
  const sign = fifths > 0 ? "sharp" : "flat";
  return `${onCircle(fifths)} major / ${onCircle(fifths + 3)} minor, ${count} ${sign}${count > 1 ? "s" : ""}`;
}
