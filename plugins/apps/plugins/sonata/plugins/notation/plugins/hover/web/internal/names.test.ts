import { describe, expect, test } from "bun:test";
import { naturalMidi } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import { signatureName, togetherName } from "./names";

/** "Bb3" → the note. */
const note = (name: string) => {
  const [, letter, sign, octave] = /^([A-G])([#b]?)(\d)$/.exec(name)!;
  const diatonic = Number(octave) * 7 + "CDEFGAB".indexOf(letter!);
  const alter = sign === "#" ? 1 : sign === "b" ? -1 : 0;
  return { diatonic, alter, midi: naturalMidi(diatonic) + alter };
};
const named = (...names: string[]) => togetherName(names.map(note));

describe("notes struck together", () => {
  test("two are an interval, by their letters", () => {
    expect(named("C4", "G4")).toBe("Fifth");
    expect(named("C4", "Eb4")).toBe("Third");
    expect(named("C2", "G4")).toBeNull();
  });

  test("more are a chord, spelled as printed, over its bass", () => {
    expect(named("C4", "E4", "G4")).toBe("C");
    expect(named("E3", "C4", "G4", "C5")).toBe("C/E");
    expect(named("Eb3", "G3", "Bb3", "Db4")).toBe("E♭7");
    expect(named("D3", "F#3", "C4")).toBe("D7");
  });

  test("the bass is the root when both readings fit", () => {
    expect(named("C3", "E3", "G3", "A3")).toBe("C6");
    expect(named("A2", "C3", "E3", "G3")).toBe("Am7");
  });

  test("a cluster has no name", () => {
    expect(named("C4", "Db4", "D4")).toBeNull();
  });
});

test("a key signature names its two keys", () => {
  expect(signatureName(1)).toBe("G major / E minor, 1 sharp");
  expect(signatureName(-3)).toBe("E♭ major / C minor, 3 flats");
  expect(signatureName(7)).toBe("C♯ major / A♯ minor, 7 sharps");
  expect(signatureName(-7)).toBe("C♭ major / A♭ minor, 7 flats");
});
