import { expect, test } from "bun:test";
import { HOVER_REACH, signAt } from "./sign-at";

const box = (id: string, x0: number, y0: number, x1: number, y1: number) => ({
  id,
  boxes: [{ x0, y0, x1, y1 }],
  lines: [],
});
const natural = box("natural", 0, 0, 10, 20);

test("a sign answers on its ink and a few px around it", () => {
  expect(signAt([natural], 5, 5)).toBe(natural);
  expect(signAt([natural], 10 + HOVER_REACH, 5)).toBe(natural);
  expect(signAt([natural], 10 + HOVER_REACH + 0.5, 5)).toBeNull();
});

test("the nearest answers, and the one on top of two at the same place", () => {
  const near = box("near", 14, 0, 24, 20);
  expect(signAt([natural, near], 13, 5)).toBe(near);
  expect(signAt([natural, near], 11, 5)).toBe(natural);
  const over = box("over", 0, 0, 10, 20);
  expect(signAt([natural, over], 5, 5)).toBe(over);
});

test("a curve answers along it, not inside its bounds", () => {
  const slur = { boxes: [], lines: [[0, 0, 0, 100, 100, 100]] };
  expect(signAt([slur], 3, 50)).toBe(slur);
  expect(signAt([slur], 50, 50)).toBeNull();
});
