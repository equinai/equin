import { describe, expect, test } from "bun:test";
import { emptyScore, mergeScores } from "./helpers";
import { songAxis, unrollLoop } from "./loop-timeline";
import { slurSpans, type SlurSpan } from "./slurs";
import { swingScore } from "./swing";
import type { Note, NoteSigns, Score } from "./types";

const start = (id: string) => ({ id, end: "start" }) as const;
const stop = (id: string) => ({ id, end: "stop" }) as const;

/** One quarter note per beat, from 0, with the given slur ends by beat. */
function song(
  beats: number,
  ends: Record<number, NoteSigns["slurs"]>,
  track = "t",
): Score {
  const notes: Note[] = Array.from({ length: beats }, (_, i) => ({
    id: `n${i}`,
    pitch: 60 + i,
    start: i,
    duration: 1,
    velocity: 80,
    track,
    ...(ends[i] ? { signs: { slurs: ends[i] } } : {}),
  }));
  return { ...emptyScore(), tracks: [{ id: track }], notes };
}

const range = (s: SlurSpan) => [s.id, s.start, s.end];
const spans = (score: Score) => slurSpans(songAxis(score));

describe("slurSpans", () => {
  test("joins the first note to the last, nested and overlapping alike", () => {
    const s = song(8, {
      0: [start("a")],
      1: [start("b")],
      2: [stop("b"), start("c")],
      3: [stop("a")],
      5: [stop("c")],
    });
    const out = spans(s);
    expect(out.map(range)).toEqual([
      ["a", 0, 3],
      ["b", 1, 2],
      ["c", 2, 5],
    ]);
    expect(out[0]!.from!.id).toBe("n0");
    expect(out[0]!.to!.id).toBe("n3");
  });

  test("a slur stopping on a tied note lasts as long as it", () => {
    const s = song(4, { 0: [start("a")] });
    s.notes[1]!.duration = 3;
    s.notes[1]!.signs = { slurs: [{ id: "a", end: "stop", at: 3 }] };
    expect(spans(s).map(range)).toEqual([["a", 0, 4]]);
  });

  test("a slur starting on a later piece of a tied note starts there", () => {
    const s = song(4, { 3: [stop("a")] });
    s.notes[0]!.signs = { slurs: [{ id: "a", end: "start", at: 0.5 }] };
    expect(spans(s).map(range)).toEqual([["a", 0.5, 3]]);
  });

  test("a slur over one held note is its length", () => {
    const s = song(1, {
      0: [start("a"), { id: "a", end: "stop", at: 1 }],
    });
    expect(spans(s).map(range)).toEqual([["a", 0, 1]]);
  });

  test("an end with no other half is not drawn in a song as written", () => {
    expect(spans(song(4, { 0: [start("a")], 2: [stop("b")] }))).toEqual([]);
  });

  test("swing moves a slur with its notes", () => {
    const s = song(2, { 0: [start("a")], 1: [stop("a")] });
    s.notes[1]!.start = 0.5;
    s.meta.swing = { unit: 8, ratio: 2 };
    expect(spans(swingScore(s))[0]!.end).toBeCloseTo(2 / 3, 9);
  });

  test("swing moves an end inside a held note with its beat", () => {
    const s = song(1, { 0: [start("a"), { id: "a", end: "stop", at: 1.5 }] });
    s.notes[0]!.duration = 1.5;
    s.meta.swing = { unit: 8, ratio: 2 };
    const swung = swingScore(s);
    expect(spans(swung)[0]!.end).toBeCloseTo(swung.notes[0]!.duration, 9);
  });

  test("merged scores using the same ids keep their own slurs and rolls", () => {
    const one = song(4, { 0: [start("a")], 2: [stop("a")] });
    const two = song(4, { 1: [start("a")], 3: [stop("a")] });
    one.notes[0]!.signs = { ...one.notes[0]!.signs, rolled: "r" };
    two.notes[0]!.signs = { rolled: "r" };
    const merged = mergeScores([one, two]);
    expect(spans(merged).map(range)).toEqual([
      ["L0:a", 0, 2],
      ["L1:a", 1, 3],
    ]);
    const rolls = merged.notes.flatMap((n) => n.signs?.rolled ?? []);
    expect(new Set(rolls).size).toBe(2);
  });
});

describe("slurSpans on an unrolled loop", () => {
  test("bounds that round keep the song's own pass apart from the copies", () => {
    const third = song(5, { 2: [start("a")], 3: [stop("a")] });
    for (const n of third.notes) n.start /= 3;
    const axis = unrollLoop(third, { start: 2 / 3, end: 5 / 3, rest: 0 });
    const out = slurSpans(axis);
    expect(out).toHaveLength(axis.timeline.loop!.shifts.length + 1);
    expect(out[0]!.start).toBeCloseTo(2 / 3, 9);
  });

  test("a stop on a note held since before the loop ends the slur in every copy", () => {
    const held = song(12, { 4: [start("a")] });
    held.notes[0]!.duration = 7;
    held.notes[0]!.signs = { slurs: [{ id: "a", end: "stop", at: 7 }] };
    const out = slurSpans(unrollLoop(held, { start: 4, end: 12, rest: 0 }));
    expect(out.slice(0, 3).map(range)).toEqual([
      ["a", 4, 7],
      ["a", 12, 15],
      ["a", 20, 23],
    ]);
    expect(out[1]!.from!.start).toBe(12);
    expect(out[1]!.to).toBeNull();
  });

  // Loop [4, 8). `in` enters it, `mid` is inside, `out` leaves it, `over`
  // runs through it.
  const s = song(12, {
    1: [start("over")],
    2: [start("in")],
    5: [stop("in"), start("mid")],
    6: [stop("mid")],
    7: [start("out")],
    9: [stop("out")],
    10: [stop("over")],
  });
  for (const rest of [0, 4]) {
    test(`cut ends run to the edge of their copy (rest ${rest})`, () => {
      const axis = unrollLoop(s, { start: 4, end: 8, rest });
      const out = slurSpans(axis);
      // The song's own pass, up to B.
      expect(out.filter((x) => x.start < 8).map(range)).toEqual([
        ["over", 1, 8],
        ["in", 2, 5],
        ["mid", 5, 6],
        ["out", 7, 8],
      ]);
      // Every copy alike.
      const shifts = axis.timeline.loop!.shifts;
      expect(shifts.length).toBeGreaterThan(2);
      for (const shift of shifts) {
        const copy = out.filter(
          (x) => x.start >= 4 + shift && x.start < 8 + shift,
        );
        expect(
          copy
            .map((x) => [x.id, x.start - shift, x.end - shift])
            .sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
        ).toEqual([
          ["in", 4, 5],
          ["mid", 5, 6],
          ["out", 7, 8],
          ["over", 4, 8],
        ]);
        const through = copy.find((x) => x.id === "over")!;
        expect([through.from, through.to]).toEqual([null, null]);
      }
      expect(out).toHaveLength(4 * (shifts.length + 1));
    });
  }
});
