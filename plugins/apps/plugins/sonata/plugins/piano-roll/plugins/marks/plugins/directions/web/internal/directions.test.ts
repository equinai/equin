import { expect, test } from "bun:test";
import {
  emptyScore,
  type Annotation,
  type DynamicMark,
  type Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { RollSpace } from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import { levelFinder } from "./level";
import { dynamicChars, hasLoudness, loudnessSigns } from "./loudness";
import { hasTempoWords, tempoSigns } from "./tempo";
import { wrap } from "./words";

const on = (type: string, start: number, end: number, data: unknown) =>
  ({ type, start, end, source: "authored", data }) as Annotation;
const dynamic = (start: number, mark: DynamicMark) =>
  on("dynamic", start, start + 4, { mark });
const words = (start: number, text: string, about = "expression") =>
  on("direction", start, start, { text, about });
const song = (...annotations: Annotation[]): Score => ({
  ...emptyScore(),
  annotations,
});
const space: RollSpace = {
  width: 800,
  keyWidth: 20,
  beatToY: (beat) => -100 * beat,
  pitchToX: () => 0,
  noteToRect: () => null,
  column: { x: 724, width: 76 },
  ink: "#fff",
  ground: "#000",
};

test("everything about loudness is laid in the column", () => {
  const score = song(
    dynamic(0, "ppp"),
    words(0, "dolce cantabile molto espressivo"),
    on("hairpin", 1, 3, { direction: "crescendo" }),
  );
  expect(hasLoudness(score)).toBe(true);
  const signs = loudnessSigns(score);
  expect(signs).toHaveLength(3);
  for (const s of signs) {
    expect(s.layer).toBe("column");
    const [box] = s.lay(space)!.boxes;
    expect(box!.x0).toBeGreaterThanOrEqual(700);
    expect(box!.x1).toBeLessThanOrEqual(800);
    expect(s.lay({ ...space, column: null })).toBeNull();
  }
});

test("written for both hands it is drawn once", () => {
  const score = song(dynamic(0, "f"), dynamic(0, "f"), dynamic(4, "f"));
  expect(loudnessSigns(score)).toHaveLength(2);
});

test("every dynamic has its signs", () => {
  expect(dynamicChars("f")).toHaveLength(1);
  for (const mark of ["ppp", "mp", "sfz", "fp", "rfz"] as const)
    expect(dynamicChars(mark).length).toBeGreaterThan(0);
});

test("words nobody explains say nothing", () => {
  const says = (text: string) =>
    loudnessSigns(song(words(0, text)))[0]!.lay(space)!.says;
  expect(says("dolce")).not.toBeNull();
  expect(says("xyzzy")).toBeNull();
});

test("the level in force is the last one written", () => {
  const at = levelFinder(song(dynamic(4, "fp"), dynamic(0, "mf")));
  expect([-1, 0, 3.9, 4, 90].map(at)).toEqual(["mf", "mf", "mf", "p", "p"]);
  expect(levelFinder(song(dynamic(4, "f")))(2)).toBeNull();
});

test("tempo words of one beat stand over each other", () => {
  const score = song(
    words(0, "Moderato", "tempo"),
    words(0, "rubato", "tempo"),
    words(0, "dolce"),
  );
  expect(hasTempoWords(score)).toBe(true);
  expect(hasTempoWords(song(words(0, "dolce")))).toBe(false);
  const boxes = tempoSigns(score).map((s) => s.lay(space)!.boxes[0]!);
  expect(boxes).toHaveLength(2);
  expect(boxes[1]!.y1).toBeLessThanOrEqual(boxes[0]!.y0 + 1);
});

test("words are wrapped, never cut", () => {
  expect(wrap("sotto voce e legato", 10)).toEqual(["sotto voce", "e legato"]);
  expect(wrap("espressivissimo", 10)).toEqual(["espressivissimo"]);
});
