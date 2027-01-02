import {
  accidentalGlyph,
  isAccidental,
  signatureAlter,
  signatureSteps,
  type PitchSpelling,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { Term } from "./words";

// The signs of a score that are also drawn outside a staff: what each is called
// and what to do at the piano, for someone learning to read.

/** What to say of a sign, or of words. */
export type Explanation =
  | SignExplanation
  /** Several words, each with its meaning. */
  | { readonly kind: "terms"; readonly terms: readonly Term[] };
export interface SignExplanation {
  readonly kind: "sign";
  readonly name: string;
  readonly says: string;
}

export type Sign = readonly [name: string, says: string];

export const sign = ([name, says]: Sign): SignExplanation => ({
  kind: "sign",
  name,
  says,
});

/** The signs that always mean the same. */
export const SIGNS = {
  accent: sign(["Accent", "Play this note louder than those around it."]),
  staccato: sign([
    "Staccato",
    "Play the note short: let go of the key at once.",
  ]),
  tenuto: sign([
    "Tenuto",
    "Hold the note for its full length, leaning on it a little.",
  ]),
  staccatissimo: sign(["Staccatissimo", "Play the note as short as possible."]),
  marcato: sign([
    "Marcato",
    "A strong accent: play this note much louder than those around it.",
  ]),
  marcatoStaccato: sign(["Marcato and staccato", "Strong and short."]),
  accentStaccato: sign([
    "Accent and staccato",
    "Louder than the notes around it, and short.",
  ]),
  tenutoStaccato: sign([
    "Tenuto and staccato",
    "Lean on the note, then leave a small gap before the next.",
  ]),
  tenutoAccent: sign([
    "Tenuto and accent",
    "Louder than the notes around it, and held for its full length.",
  ]),
  trill: sign([
    "Trill",
    "Alternate quickly between this note and the one just above, for as long as the note lasts.",
  ]),
  turn: sign([
    "Turn",
    "Circle the note quickly: the one above, the note, the one below, the note.",
  ]),
  invertedTurn: sign([
    "Inverted turn",
    "Circle the note quickly: the one below, the note, the one above, the note.",
  ]),
  shortTrill: sign([
    "Short trill",
    "Quickly play the note, the one just above, and the note again.",
  ]),
  mordent: sign([
    "Mordent",
    "Quickly play the note, the one just below, and the note again.",
  ]),
  grace: sign([
    "Grace note",
    "An ornament: usually played very quickly, just before the main note, without a place in the count. In older music, one without a slash can take part of the main note's time.",
  ]),
  rolled: sign([
    "Rolled chord (arpeggio)",
    "Play the notes of the chord quickly one after the other, from the lowest up, and hold them.",
  ]),
  rolledDown: sign([
    "Rolled chord, downwards",
    "Play the notes of the chord quickly one after the other, from the highest down, and hold them.",
  ]),
  fermata: sign([
    "Fermata",
    "Hold the note or the rest longer than written, as long as feels right.",
  ]),
  slur: sign([
    "Slur",
    "Play the notes under the curve smoothly connected (legato), as one phrase.",
  ]),
  longSlur: sign([
    "Long slur",
    "One phrase around shorter slurs: shape it as a single sentence.",
  ]),
  secondVoice: sign([
    "Second voice",
    "Another melody in the same hand, in its own colour. Follow it on its own, usually softer than the main one.",
  ]),
  crescendo: sign([
    "Crescendo",
    "Get louder little by little, from the point to the open end.",
  ]),
  diminuendo: sign([
    "Diminuendo",
    "Get softer little by little, from the open end to the point.",
  ]),
} as const satisfies Record<string, SignExplanation>;

const DYNAMICS: Readonly<Record<string, Sign>> = {
  pppppp: ["pppppp", "As soft as you possibly can."],
  ppppp: ["ppppp", "As soft as you possibly can."],
  pppp: ["pppp", "As soft as you can."],
  ppp: ["ppp, pianississimo", "Extremely soft."],
  pp: ["pp, pianissimo", "Very soft."],
  p: ["p, piano", "Soft."],
  mp: ["mp, mezzo piano", "Medium soft."],
  mf: ["mf, mezzo forte", "Medium loud."],
  f: ["f, forte", "Loud."],
  ff: ["ff, fortissimo", "Very loud."],
  fff: ["fff, fortississimo", "Extremely loud."],
  ffff: ["ffff", "As loud as you can."],
  fffff: ["fffff", "As loud as you possibly can."],
  ffffff: ["ffffff", "As loud as you possibly can."],
  fp: ["fp, forte piano", "Strike loud, then soft at once."],
  sf: ["sf, sforzando", "A sudden strong accent on this note."],
  sfz: ["sfz, sforzando", "A sudden strong accent on this note."],
  sffz: ["sffz, sforzando", "A sudden, very strong accent on this note."],
  fz: ["fz, forzando", "A sudden strong accent on this note."],
  rf: ["rf, rinforzando", "Suddenly stronger, on this note or a short group."],
  rfz: [
    "rfz, rinforzando",
    "Suddenly stronger, on this note or a short group.",
  ],
  sfp: ["sfp, sforzando piano", "A sudden strong accent, then soft at once."],
  sfpp: [
    "sfpp, sforzando pianissimo",
    "A sudden strong accent, then very soft at once.",
  ],
};

/** The dynamics that are one sign of the music font (SMuFL), by their letters. */
export const DYNAMIC_SIGNS: Readonly<Partial<Record<string, string>>> = {
  p: "\uE520",
  m: "\uE521",
  f: "\uE522",
  r: "\uE523",
  s: "\uE524",
  z: "\uE525",
  pppppp: "\uE527",
  ppppp: "\uE528",
  pppp: "\uE529",
  ppp: "\uE52A",
  pp: "\uE52B",
  mp: "\uE52C",
  mf: "\uE52D",
  ff: "\uE52F",
  fff: "\uE530",
  ffff: "\uE531",
  fffff: "\uE532",
  ffffff: "\uE533",
  fp: "\uE534",
  fz: "\uE535",
  sf: "\uE536",
  sfp: "\uE537",
  sfpp: "\uE538",
  sfz: "\uE539",
  sffz: "\uE53B",
  rf: "\uE53C",
  rfz: "\uE53D",
};

/** A dynamic by its letters ("mf"), `null` when it is not one known. */
export function dynamicSign(letters: string): SignExplanation | null {
  const found = DYNAMICS[letters];
  return found === undefined ? null : sign(found);
}

/** A key signature of `fifths` sharps (flats below 0), 0 being the empty one. */
export function keySignatureSign(fifths: number): SignExplanation {
  const letters = signatureSteps(fifths);
  if (letters.length === 0)
    return sign([
      "Key signature",
      "No sharps or flats: play the white keys, unless a sign says otherwise.",
    ]);
  const list =
    letters.length === 1
      ? letters[0]!
      : `${letters.slice(0, -1).join(", ")} and ${letters.at(-1)!}`;
  return sign([
    "Key signature",
    `Play every ${list}, high or low, as a ${fifths > 0 ? "sharp" : "flat"}.`,
  ]);
}

/** What an accidental writes, in semitones. */
export type Alter = -2 | -1 | 0 | 1 | 2;

/** An accidental before a note named `letter`: its name, and what it does. */
export function accidentalSign(
  alter: Alter,
  letter: string,
): { name: string; does: string } {
  switch (alter) {
    case 1:
      return {
        name: "Sharp",
        does: `Raises ${letter}: play the very next key to its right.`,
      };
    case -1:
      return {
        name: "Flat",
        does: `Lowers ${letter}: play the very next key to its left.`,
      };
    case 0:
      return {
        name: "Natural",
        does: `Cancels a sharp or a flat: play plain ${letter}, the white key.`,
      };
    case 2:
      return {
        name: "Double sharp",
        does: `Raises ${letter} twice: play two keys to its right, counting the black ones.`,
      };
    case -2:
      return {
        name: "Double flat",
        does: `Lowers ${letter} twice: play two keys to its left, counting the black ones.`,
      };
  }
}

/**
 * A note the signature of `fifths` does not give, drawn beside the note and not
 * on a staff: which key it is, and which one the signature would have meant.
 */
export function outsideKeySign(
  { step, alter }: { step: PitchSpelling["step"]; alter: Alter },
  pitch: number,
  fifths: number,
): SignExplanation {
  const { name } = accidentalSign(alter, step);
  const meant = `${step}${accidentalGlyph(signatureAlter(fifths, step))}`;
  return sign([
    name,
    `Play ${step}${accidentalGlyph(alter)}, the ${isAccidental(pitch) ? "black" : "white"} key, and not ${meant} as the key signature says.`,
  ]);
}

/** Whether one accidental writes it. */
export function isAlter(alter: number): alter is Alter {
  return Number.isInteger(alter) && Math.abs(alter) <= 2;
}
