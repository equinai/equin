import { expect, test } from "bun:test";
import {
  emptyScore,
  spellScore,
  strikeScore,
  unrollLoop,
  type KeySignature,
  type Note,
  type Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { RollSpace } from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import { hasKey, outsideKeySigns } from "./outside-key";

const note = (pitch: number, start: number): Note => ({
  id: `n${start}`,
  pitch,
  start,
  duration: 1,
  velocity: 90,
  track: "t",
});
const song = (key: KeySignature | undefined, pitches: number[]): Score =>
  spellScore({
    ...emptyScore(),
    meta: { ...emptyScore().meta, key },
    notes: pitches.map(note),
  });
const eFlat: KeySignature = { tonic: "Eb", mode: "major" };

/** A roll 200 px wide where a key is 20 px and a beat 100. */
const space = (over: Partial<RollSpace> = {}): RollSpace => ({
  width: 200,
  keyWidth: 20,
  beatToY: (beat) => -100 * beat,
  pitchToX: () => 100,
  noteToRect: (n) => ({ x: 90, y: -100 * (n.start + 1), w: 20, h: 100 }),
  column: null,
  ink: "#fff",
  ground: "#000",
  ...over,
});

test("only the notes the signature does not give are marked", () => {
  // E flat, B natural, B flat, F sharp.
  const signs = outsideKeySigns(song(eFlat, [63, 71, 70, 66]));
  expect(signs.map((s) => s.id)).toEqual(["n1", "n3"]);
  expect(signs[0]!.lay(space())!.says).toEqual({
    kind: "sign",
    name: "Natural",
    says: "Play B, the white key, and not B♭ as the key signature says.",
  });
});

test("the key is the one in force at the note", () => {
  const base = song(eFlat, []);
  const score = spellScore({
    ...base,
    annotations: [
      {
        type: "key",
        start: 1,
        end: 9,
        source: "authored",
        data: { tonic: "C", mode: "major" },
      },
    ],
    notes: [note(71, 0), note(71, 1), note(70, 2)],
  });
  expect(outsideKeySigns(score).map((s) => s.id)).toEqual(["n0", "n2"]);
});

test("a song without a key marks nothing", () => {
  const score = song(undefined, [61, 63]);
  expect(hasKey(score)).toBe(false);
  expect(outsideKeySigns(score)).toEqual([]);
  expect(hasKey(song(eFlat, []))).toBe(true);
});

test("the sign stands left of the note's foot, or right where there is no room", () => {
  const [sign] = outsideKeySigns(song(eFlat, [71]));
  const left = sign!.lay(space())!.boxes[0]!;
  expect(left.x1).toBeLessThan(90);
  expect(left.y1).toBeLessThan(5);
  const edge = space({
    noteToRect: () => ({ x: 2, y: -100, w: 20, h: 100 }),
  });
  expect(sign!.lay(edge)!.boxes[0]!.x0).toBeGreaterThan(22);
});

test("a note off the keyboard has no sign", () => {
  const [sign] = outsideKeySigns(song(eFlat, [71]));
  expect(sign!.lay(space({ noteToRect: () => null }))).toBeNull();
});

test("every copy of a loop has its own", () => {
  const { score, timeline } = unrollLoop(song(eFlat, [71, 63, 63, 63]), {
    start: 0,
    end: 4,
    rest: 0,
  });
  const signs = outsideKeySigns(score);
  expect(signs).toHaveLength(1 + timeline.loop!.shifts.length);
  expect(new Set(signs.map((s) => s.id)).size).toBe(signs.length);
});

test("a trill has one accidental", () => {
  const written = song(eFlat, [71]);
  const strikes = [0, 1, 0, 1, 0].map((semitones, i) => ({
    after: i / 8,
    duration: 1 / 8,
    semitones,
  }));
  const score = strikeScore({
    ...written,
    notes: written.notes.map((n) => ({ ...n, strikes })),
  });
  expect(score.notes).toHaveLength(5);
  expect(outsideKeySigns(score)).toHaveLength(1);
});

test("a note struck ahead of a new key is in the new key", () => {
  // A B natural written on beat 4, where C major begins, struck before it.
  const base = song(eFlat, [63, 63, 63, 63, 71]);
  const score = strikeScore({
    ...base,
    notes: base.notes.map((n) =>
      n.start === 4
        ? { ...n, strikes: [{ after: -0.16, duration: 0.16, semitones: 0 }] }
        : n,
    ),
    annotations: [
      {
        type: "key",
        source: "authored",
        start: 4,
        end: 8,
        data: { tonic: "C", mode: "major" },
      },
    ],
  });
  expect(score.notes.at(-1)!.start).toBeLessThan(4);
  expect(outsideKeySigns(score)).toEqual([]);
});
