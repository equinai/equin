import { describe, expect, test } from "bun:test";
import { litKeys, pieceRange } from "./keys";

describe("the keys of a piece", () => {
  test("are whole octaves, four at least, and on the piano", () => {
    expect(pieceRange([60, 64])).toEqual({ low: 36, high: 83 });
    expect(pieceRange([40, 90])).toEqual({ low: 36, high: 95 });
    expect(pieceRange([22, 107])).toEqual({ low: 21, high: 107 });
    expect(pieceRange([])).toEqual({ low: 21, high: 108 });
  });
});

describe("the keys lit", () => {
  const light = {
    midi: 61,
    diatonic: 29,
    alter: -1,
    staff: 1,
    octaveShift: 0,
    color: "red",
    look: "full",
  } as const;

  test("are named as the sheet spells them, and only those shown", () => {
    const lit = litKeys(
      { kind: "notes", x: 0, lights: [light, { ...light, midi: 100 }] },
      { low: 48, high: 71 },
      "grey",
    );
    expect([...lit]).toEqual([
      [61, { name: "D♭", color: "red", look: "full" }],
    ]);
  });

  test("of a key signature are in every octave", () => {
    const two = { low: 48, high: 71 };
    const sharps = litKeys({ kind: "signature", x: 0, fifths: 2 }, two, "grey");
    expect([...sharps.keys()].sort()).toEqual([49, 54, 61, 66]);
    expect(sharps.get(54)?.name).toBe("F♯");
    // C flat is a white key, B.
    const flats = litKeys({ kind: "signature", x: 0, fifths: -6 }, two, "grey");
    expect(flats.get(59)?.name).toBe("C♭");
  });
});
