import { expect, test } from "bun:test";
import { slurArc, type ArcInput, type Bar } from "./arc";

const bar = (x: number, foot: number, h = 40): Bar => ({
  x,
  y: foot - h,
  w: 20,
  h,
});
const [low, mid, high] = [bar(100, 0), bar(160, -100), bar(120, -200)];

const input = (over: Partial<ArcInput> = {}): ArcInput => ({
  from: { bar: low, y: 0 },
  to: { bar: high, y: -240 },
  past: [low, mid, high],
  bows: "right",
  distance: 0,
  width: 1000,
  ...over,
});
const points = (over?: Partial<ArcInput>) => {
  const { line } = slurArc(input(over))!;
  return Array.from({ length: line.length / 2 }, (_, i) => ({
    x: line[2 * i]!,
    y: line[2 * i + 1]!,
  }));
};
const furthest = (over?: Partial<ArcInput>) =>
  Math.max(...points(over).map((p) => p.x));

test("it runs from beside the first note to beside the last", () => {
  const all = points();
  expect(all[0]!.x).toBe(123);
  expect(all.at(-1)!.x).toBe(143);
  expect(all[0]!.y).toBeGreaterThan(all.at(-1)!.y);
  expect(all.at(-1)!.y).toBeLessThanOrEqual(high.y + high.h);
});

test("its middle is clear of the widest note between, wherever that is in time", () => {
  for (const foot of [-60, -100, -150])
    expect(furthest({ past: [low, bar(160, foot), high] })).toBeGreaterThan(
      185,
    );
});

test("each distance is further out", () => {
  const [a, b, c] = [0, 1, 2].map((distance) => furthest({ distance }));
  expect(b! - a!).toBeGreaterThan(8);
  expect(c! - b!).toBeGreaterThan(8);
});

test("the second voice bows to the left", () => {
  const all = points({ bows: "left" });
  expect(all[0]!.x).toBe(97);
  expect(Math.min(...all.map((p) => p.x))).toBeLessThan(100);
});

test("it never leaves the lane", () => {
  expect(furthest({ distance: 3, width: 200 })).toBeLessThanOrEqual(200);
  const left = points({ bows: "left", distance: 6 });
  expect(Math.min(...left.map((p) => p.x))).toBeGreaterThanOrEqual(0);
});

test("an end a loop cut off is at the loop's edge", () => {
  const all = points({ to: { bar: null, y: -150 } });
  expect(all.at(-1)!.y).toBe(-150);
  expect(slurArc(input({ from: { bar: null, y: 9 } }))!.line[1]).toBe(9);
});

test("without a bar there is none", () => {
  const cut = { bar: null, y: 0 };
  expect(slurArc(input({ from: cut, to: cut, past: [] }))).toBeNull();
});

test("one that stops inside a held note ends where it stops", () => {
  const held = bar(120, -200, 400);
  const all = points({ to: { bar: held, y: -450 }, past: [low, held] });
  expect(all.at(-1)!.y).toBe(-450);
});
