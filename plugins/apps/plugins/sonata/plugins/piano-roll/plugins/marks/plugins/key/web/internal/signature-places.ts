import { signatureSteps } from "@plugins/apps/plugins/sonata/plugins/score/core";

/** Where a treble staff writes each sign, in steps up from its bottom line. */
const SHARPS = { F: 8, C: 5, G: 9, D: 6, A: 3, E: 7, B: 4 } as const;
const FLATS = { B: 4, E: 7, A: 3, D: 6, G: 2, C: 5, F: 1 } as const;

/** The places of a signature's sharps or flats on a treble staff, in order. */
export function signaturePlaces(fifths: number): readonly number[] {
  const places = fifths > 0 ? SHARPS : FLATS;
  return signatureSteps(fifths).map((step) => places[step]);
}
