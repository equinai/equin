import { describe, expect, test } from "bun:test";
import type { SheetMoment } from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { coverEnd, coverOn } from "./cover";

const moment = (line: number, x0: number, rest = false): SheetMoment => ({
  beat: 0,
  line,
  x0,
  x1: x0 + 200,
  top: 0,
  bottom: 0,
  strikes: rest ? [] : ([{}] as unknown as SheetMoment["strikes"]),
});

const bars = [
  { bar: 0, x0: 0, x1: 2500 },
  { bar: 1, x0: 2500, x1: 5000 },
];
const systems = [
  { width: 5000, bars },
  { width: 5000, bars },
];
const end = (moments: SheetMoment[], at: number, ahead: number, by = "note") =>
  coverEnd(moments, systems, at, { ahead, by: by as "note" | "bar" });

describe("what is hidden", () => {
  const row = [
    moment(0, 1000),
    moment(0, 2000),
    moment(0, 3000),
    moment(1, 900),
  ];

  test("ends half way to the first note left", () => {
    expect(end(row, 0, 0)).toEqual({ line: 0, x: 1600 });
    expect(end(row, 0, 1)).toEqual({ line: 0, x: 2600 });
  });

  test("goes to the end of a line, and on to the next", () => {
    expect(end(row, 0, 2)).toEqual({ line: 0, x: 5000 });
    expect(end(row, 0, 3)).toEqual({ line: 1, x: 5000 });
    expect(end(row, 3, 8)).toEqual({ line: 1, x: 5000 });
  });

  test("takes the whole bar of the last note hidden", () => {
    expect(end(row, 0, 1, "bar")).toEqual({ line: 0, x: 2500 });
    expect(end(row, 0, 2, "bar")).toEqual({ line: 0, x: 5000 });
  });

  test("stops at the end of the bar the music goes back from", () => {
    const repeat = [moment(0, 1000), moment(0, 2000), moment(0, 1000)];
    expect(end(repeat, 0, 8)).toEqual({ line: 0, x: 2500 });
  });

  test("does not count a bar that only rests", () => {
    const rests = [moment(0, 1000), moment(0, 2000, true), moment(0, 3000)];
    expect(end(rests, 0, 1)).toEqual({ line: 0, x: 5000 });
  });

  test("covers the lines before it whole, and none after", () => {
    const at = { line: 1, x: 2000 };
    const system = { width: 5000, musicX: 800 };
    expect([0, 1, 2].map((l) => coverOn(at, l, system))).toEqual([
      4200, 1200, 0,
    ]);
  });
});
