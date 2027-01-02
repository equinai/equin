import { expect, test } from "bun:test";
import {
  emptyScore,
  strikeScore,
  unrollLoop,
  type Note,
  type NoteSigns,
  type Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { RollSpace } from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import { articulationSigns } from "./articulation";
import { graces, hasOrnaments, ornamentSigns, rolls } from "./ornaments";
import { hasSecondVoice, secondVoiceSigns } from "./second-voice";

const note = (
  id: string,
  pitch: number,
  start: number,
  signs?: NoteSigns,
  over: Partial<Note> = {},
): Note => ({
  id,
  pitch,
  start,
  duration: 1,
  velocity: 90,
  track: "t",
  ...(signs && { signs }),
  ...over,
});
const song = (...notes: Note[]): Score => ({ ...emptyScore(), notes });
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
const name = (says: unknown) => (says as { name: string }).name;

test("two touches on a note are stacked, and explained as one", () => {
  const signs = articulationSigns(
    song(note("a", 60, 0, { articulations: ["accent", "staccato"] })),
  ).map((s) => s.lay(space)!);
  expect(signs).toHaveLength(2);
  expect(signs[1]!.boxes[0]!.y0).toBeGreaterThanOrEqual(signs[0]!.boxes[0]!.y1);
  expect(name(signs[0]!.says)).toBe(name(signs[1]!.says));
});

test("a trill has one sign, whatever its strikes", () => {
  const trill = note(
    "a",
    60,
    0,
    { ornament: "trill" },
    {
      strikes: [0, 0.25, 0.5, 0.75].map((after, i) => ({
        after,
        duration: 0.25,
        semitones: i % 2 ? 2 : 0,
      })),
    },
  );
  const struck = strikeScore(song(trill));
  expect(struck.notes).toHaveLength(4);
  expect(ornamentSigns(struck)).toHaveLength(1);
});

test("a grace note is found where it is struck, ahead of its main note", () => {
  const main = (pitch: number) =>
    note("m", pitch, 4, { grace: [{ interval: -1, slashed: true }] });
  const ahead = note("g", 63, 3.9, undefined, { offBeat: -0.1 });
  const found = song(ahead, main(64));
  expect(graces(found).map((g) => g.note.id)).toEqual(["g"]);
  expect(ornamentSigns(found)).toHaveLength(1);
  // A source that does not play it has nothing to strike through.
  const unplayed = song(main(64));
  expect(hasOrnaments(unplayed)).toBe(true);
  expect(graces(unplayed)).toEqual([]);
});

test("a rolled chord is one wave, in each copy of a loop", () => {
  const rolled = { rolled: "r" };
  const score = song(
    note("a", 60, 0, rolled),
    note("b", 64, 0.05, rolled, { offBeat: 0.05 }),
    note("c", 67, 0.1, rolled, { offBeat: 0.1 }),
    note("d", 60, 1),
  );
  expect(rolls(score).map((c) => c.length)).toEqual([3]);
  const axis = unrollLoop(score, { start: 0, end: 2, rest: 0 });
  const copies = rolls(axis.score);
  expect(copies.length).toBeGreaterThan(1);
  expect(new Set(copies.map((c) => c.length))).toEqual(new Set([3]));
  const [up] = ornamentSigns(score).map((s) => s.lay(space)!);
  const down = song(
    note("a", 60, 0.1, rolled, { offBeat: 0.1 }),
    note("b", 64, 0, rolled),
  );
  expect(name(ornamentSigns(down)[0]!.lay(space)!.says)).not.toBe(
    name(up!.says),
  );
});

test("the notes of the second voice say so", () => {
  const score = song(note("a", 60, 0), note("b", 55, 0, { secondVoice: true }));
  expect(hasSecondVoice(score)).toBe(true);
  expect(secondVoiceSigns(score).map((s) => s.id)).toEqual(["b"]);
});

test("a tenuto is drawn on the thinnest bar too", () => {
  const [sign] = articulationSigns(
    song(note("a", 60, 0, { articulations: ["tenuto"] })),
  );
  const thin = { ...space, noteToRect: () => ({ x: 0, y: 0, w: 4, h: 40 }) };
  const [box] = sign!.lay(thin)!.boxes;
  expect([box!.x0, box!.x1]).toEqual([0, 4]);
});
