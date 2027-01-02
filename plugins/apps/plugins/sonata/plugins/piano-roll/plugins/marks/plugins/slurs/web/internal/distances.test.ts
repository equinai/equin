import { expect, test } from "bun:test";
import { mulberry32 } from "@plugins/packages/plugins/seeded-random/core";
import { arcDistances, surrounds, type Span } from "./distances";

const spans = (...pairs: [number, number][]): Span[] =>
  pairs.map(([start, end]) => ({ start, end }));

test("a slur runs outside all those it contains", () => {
  expect(arcDistances(spans([0, 8], [0, 2], [3, 6], [3, 4]))).toEqual([
    2, 0, 1, 0,
  ]);
  // Sharing an end, or the other.
  expect(arcDistances(spans([0, 4], [2, 4], [0, 2]))).toEqual([1, 0, 0]);
});

test("of two that partly overlap the later runs outside", () => {
  expect(arcDistances(spans([2, 6], [0, 4]))).toEqual([1, 0]);
  expect(arcDistances(spans([0, 4], [1, 2], [3, 6]))).toEqual([1, 0, 2]);
});

test("slurs that follow each other are all nearest the notes", () => {
  expect(arcDistances(spans([0, 2], [2, 4], [5, 6]))).toEqual([0, 0, 0]);
});

test("two alike are still told apart", () => {
  const two = arcDistances(spans([0, 4], [0, 4]));
  expect(two.toSorted()).toEqual([0, 1]);
  expect(surrounds({ start: 0, end: 4 }, { start: 0, end: 4 })).toBe(false);
});

test("whatever the slurs, two at once differ and the one around is further", () => {
  const random = mulberry32(7);
  for (let round = 0; round < 200; round++) {
    const all = Array.from({ length: 8 }, (): Span => {
      const start = Math.floor(random() * 16);
      return { start, end: start + 1 + Math.floor(random() * 8) };
    });
    const out = arcDistances(all);
    all.forEach((a, i) =>
      all.forEach((b, j) => {
        if (i === j || a.start >= b.end || b.start >= a.end) return;
        expect(out[i]).not.toBe(out[j]!);
        if (surrounds(a, b)) expect(out[i]!).toBeGreaterThan(out[j]!);
      }),
    );
  }
});
