import { expect, test } from "bun:test";
import {
  emptyScore,
  songAxis,
  unrollLoop,
  type Note,
  type NoteSigns,
  type Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { RollSpace } from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import { hasSlurs, slurSigns } from "./slurs";

const starts = (id: string) => ({ id, end: "start" as const });
const stops = (id: string) => ({ id, end: "stop" as const });
const note = (
  start: number,
  signs: NoteSigns = {},
  over: Partial<Note> = {},
): Note => ({
  id: `n${start}${signs.secondVoice ? "b" : ""}`,
  pitch: 60 + start,
  start,
  duration: 1,
  velocity: 90,
  track: "t",
  signs,
  ...over,
});
const song = (...notes: Note[]): Score => ({ ...emptyScore(), notes });

/** A key is 20 px and a beat 100. */
const space: RollSpace = {
  width: 2000,
  keyWidth: 20,
  beatToY: (beat) => -100 * beat,
  pitchToX: (p) => p * 20,
  noteToRect: (n) => ({
    x: n.pitch * 20 - 10,
    y: -100 * (n.start + n.duration),
    w: 20,
    h: 100 * n.duration,
  }),
  column: null,
  ink: "#fff",
  ground: "#000",
};
const lay = (score: Score, shown = score) =>
  slurSigns(shown, songAxis(score)).map((s) => {
    const laid = s.lay(space)!;
    const line = laid.lines[0]!;
    return {
      from: s.from,
      to: s.to,
      layer: s.layer,
      name: (laid.says as { name: string }).name,
      xs: line.filter((_, i) => i % 2 === 0),
    };
  });

test("the slur around others is further out and is called a long slur", () => {
  const score = song(
    note(0, { slurs: [starts("out"), starts("in")] }),
    note(1, { slurs: [stops("in")] }),
    note(2, { slurs: [stops("out")] }),
  );
  expect(hasSlurs(score)).toBe(true);
  const [out, inner] = lay(score).sort((a, b) => b.to - a.to);
  expect(out).toMatchObject({ name: "Long slur", layer: "under" });
  expect(inner).toMatchObject({ name: "Slur" });
  expect(Math.max(...out!.xs)).toBeGreaterThan(Math.max(...inner!.xs) + 8);
});

test("the two voices of a hand bow apart, each with distances of its own", () => {
  const second = { secondVoice: true } as const;
  const laid = lay(
    song(
      note(0, { slurs: [starts("a")] }),
      note(0, { ...second, slurs: [starts("b")] }, { pitch: 50 }),
      note(2, { slurs: [stops("a")] }),
      note(2, { ...second, slurs: [stops("b")] }, { pitch: 48 }),
    ),
  );
  const [a, b] = [0, 1].map((i) => laid[i]!.xs);
  // The first past the right of its notes, the second past the left of its own,
  // neither pushed out by the other.
  const right = [a!, b!].find((xs) => xs[0]! > 1100)!;
  const left = [a!, b!].find((xs) => xs[0]! < 1100)!;
  expect(Math.max(...right) - (62 * 20 + 10)).toBeCloseTo(
    48 * 20 - 10 - Math.min(...left),
    0,
  );
});

test("one from a voice to the other joins its two notes only", () => {
  const between = (signs: NoteSigns) =>
    lay(
      song(
        note(0, { slurs: [starts("a")] }),
        note(1, {}, { pitch: 80 }),
        note(2, { ...signs, slurs: [stops("a")] }),
      ),
    )[0]!.xs;
  expect(Math.max(...between({}))).toBeGreaterThan(1610);
  expect(Math.max(...between({ secondVoice: true }))).toBeLessThan(1400);
});

test("a slur ending in a hidden track is not drawn", () => {
  const score = song(
    note(0, { slurs: [starts("a")] }),
    note(2, { slurs: [stops("a")] }, { track: "u" }),
  );
  const shown = { ...score, notes: score.notes.filter((n) => n.track === "t") };
  expect(lay(score)).toHaveLength(1);
  expect(lay(score, shown)).toEqual([]);
});

test("one across the loop's end is drawn in each copy, cut at its edges", () => {
  const score = song(
    note(0, { slurs: [starts("a")] }),
    note(1),
    note(2),
    note(3, { slurs: [stops("a")] }),
  );
  const axis = unrollLoop(score, { start: 1, end: 3, rest: 0 });
  const signs = slurSigns(axis.score, axis);
  expect(signs.length).toBeGreaterThan(2);
  expect(signs[1]).toMatchObject({ from: 3, to: 5 });
  expect(signs[2]).toMatchObject({ from: 5, to: 7 });
  for (const s of signs) expect(s.lay(space)).not.toBeNull();
});

test("a voice alone in one bar and second in the next is one voice", () => {
  const second = { secondVoice: true } as const;
  const voice = { voice: 2 };
  const [a] = lay(
    song(
      note(0, { ...second, slurs: [starts("a")] }, { ...voice, pitch: 60 }),
      note(1, second, { ...voice, pitch: 40 }),
      note(2, { slurs: [stops("a")] }, { ...voice, pitch: 60 }),
    ),
  );
  // Left of the note between, which is in it.
  expect(Math.min(...a!.xs)).toBeLessThan(40 * 20 - 10);
});

test("on a chord it hangs from the outermost note on its side", () => {
  const [a] = lay(
    song(
      note(0, { slurs: [starts("a")] }),
      note(0.1, {}, { id: "top", pitch: 67, offBeat: 0.1 }),
      note(2, { slurs: [stops("a")] }),
      note(2, {}, { id: "top2", pitch: 69 }),
    ),
  );
  expect(a!.xs[0]).toBe(67 * 20 + 10 + 3);
  expect(a!.xs.at(-1)).toBe(69 * 20 + 10 + 3);
});
