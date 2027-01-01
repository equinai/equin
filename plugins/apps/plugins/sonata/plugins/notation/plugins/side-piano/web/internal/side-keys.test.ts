import { describe, expect, test } from "bun:test";
import type { SheetSystem } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import type { KeyLight } from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { sideKeys } from "./side-keys";

/** A treble staff (top line F5) over a bass one (top line A3). */
const system = {
  staves: [
    { staff: 1, top: 0, bottom: 720, clefs: [{ x: 0, topLine: 38 }] },
    { staff: 2, top: 2160, bottom: 2880, clefs: [{ x: 0, topLine: 26 }] },
  ],
  notes: [],
} as unknown as SheetSystem;

const light = (l: Partial<KeyLight>): KeyLight => ({
  midi: 60,
  diatonic: 35,
  alter: 0,
  staff: 1,
  octaveShift: 0,
  color: "red",
  look: "full",
  ...l,
});

const notes = (...lights: KeyLight[]) =>
  sideKeys(system, { kind: "notes", x: 100, lights }, "grey");

describe("the piano beside the staff", () => {
  test("has a C at its own place on each staff", () => {
    const [treble, bass] = notes();
    expect(treble!.octaves).toContainEqual({ row: 3, octave: 5 });
    expect(bass!.octaves).toContainEqual({ row: 5, octave: 3 });
  });

  test("has no black key between E and F, nor between B and C", () => {
    const [treble] = notes();
    // Row 0 is F, 1 is E, 2 is D, 3 is C, 4 is B.
    expect([1, 2, 3, 4].filter((r) => treble!.blacks.includes(r))).toEqual([
      2, 3,
    ]);
  });

  test("lights a note on its own line, a sharp on the edge above it", () => {
    const [treble] = notes(light({ diatonic: 38, alter: 1 }));
    expect(treble!.lights).toMatchObject([
      {
        row: 0,
        black: true,
        off: -0.5,
        color: "red",
        look: "full",
        name: "F♯",
      },
    ]);
  });

  test.each([
    // F double sharp is G, B double flat is A, E double sharp is F sharp.
    [38, 2, { black: false, off: -1 }],
    [34, -2, { black: false, off: 1 }],
    [37, 2, { black: true, off: -1.5 }],
    [35, -1, { black: false, off: 1 }],
  ])("finds the key of letter %i altered by %i", (diatonic, alter, key) => {
    const [treble] = notes(light({ diatonic, alter }));
    expect(treble!.lights).toMatchObject([key]);
  });

  test("lights a key two voices share once, the brightest", () => {
    const [treble] = notes(light({}), light({ look: "soft" }));
    expect(treble!.lights).toMatchObject([{ look: "full" }]);
  });

  test("moves with an octave sign: the key is where the note is printed", () => {
    const [treble] = notes(light({ diatonic: 45, octaveShift: 7 }));
    expect(treble!.lights[0]!.row).toBe(0);
    expect(treble!.octaves).toContainEqual({ row: 3, octave: 6 });
  });

  test("shows a key signature in every octave, a white C flat a step down", () => {
    const [treble] = sideKeys(
      system,
      { kind: "signature", x: 100, fifths: -6 },
      "grey",
    );
    const c = treble!.lights.find((l) => l.row === 3)!;
    expect(c).toMatchObject({ black: false, off: 1, color: "grey" });
    expect(
      treble!.lights.filter((l) => l.row === 3 || l.row === 10),
    ).toHaveLength(2);
  });
});
