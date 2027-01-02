import { describe, expect, test } from "bun:test";
import { emptyScore } from "./helpers";
import { performScore, strikeScore } from "./perform";
import type { Note, Score, Strike } from "./types";

const note = (id: string, start: number, strikes?: Strike[]): Note => ({
  id,
  pitch: 60,
  spelling: { step: "C", alter: 0, octave: 4 },
  start,
  duration: 1,
  velocity: 80,
  track: "t",
  ...(strikes ? { strikes } : {}),
});
const late = (after: number): Strike[] => [
  { after, duration: 1 - after, semitones: 0 },
];
const scoreOf = (notes: Note[], meta: Score["meta"] = {}): Score => ({
  ...emptyScore(),
  meta,
  notes,
});

describe("strikeScore", () => {
  test("a late note ends where written, in start order", () => {
    const s = strikeScore(scoreOf([note("a", 0, late(0.3)), note("b", 0.2)]));
    expect(s.notes.map((n) => [n.id, n.start, n.duration])).toEqual([
      ["b", 0.2, 1],
      ["a", 0.3, 0.7],
    ]);
    expect(s.notes.map((n) => n.offBeat)).toEqual([undefined, 0.3]);
  });

  test("each strike is a note, the first under the note's id", () => {
    const s = strikeScore(
      scoreOf([
        note("a", 2, [
          { after: 0, duration: 0.5, semitones: 0 },
          { after: 0.5, duration: 0.5, semitones: 2 },
        ]),
      ]),
    );
    expect(s.notes.map((n) => [n.id, n.pitch, n.start])).toEqual([
      ["a", 60, 2],
      ["a~1", 62, 2.5],
    ]);
    // The note's spelling is not its neighbour's.
    expect(s.notes.map((n) => n.spelling?.step)).toEqual(["C", undefined]);
  });

  test("only the first strike at the written pitch is not a restrike", () => {
    const trill = [2, 0, 2, 0].map((semitones, i) => ({
      after: i / 4,
      duration: 1 / 4,
      semitones,
    }));
    expect(
      strikeScore(scoreOf([note("a", 0, trill)])).notes.map((n) => n.restrike),
    ).toEqual([undefined, undefined, undefined, true]);
  });

  test("a score struck as written is itself", () => {
    const s = scoreOf([note("a", 0)]);
    expect(strikeScore(s)).toBe(s);
    expect(performScore(s)).toBe(s);
  });
});

test("performScore strikes from the swung beat", () => {
  const s = performScore(
    scoreOf([note("a", 0.5, late(0.1))], { swing: { unit: 8, ratio: 2 } }),
  );
  expect(s.notes[0]!.start).toBeCloseTo(2 / 3 + 0.1);
});
