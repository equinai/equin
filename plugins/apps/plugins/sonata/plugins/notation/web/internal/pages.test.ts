import { describe, expect, test } from "bun:test";
import { breakIntoPages, pageOf } from "./pages";

describe("breaking a sheet into pages", () => {
  test("a page takes as many lines as fit, the head over the first", () => {
    const { pages, height } = breakIntoPages([100, 100, 100, 100, 100], {
      height: 348, // 300 of room
      head: 60,
    });
    expect(height).toBe(348);
    expect(pages.map((p) => [p.first, p.tops.length])).toEqual([
      [0, 2],
      [2, 3],
    ]);
  });

  test("a full page is spread to its foot, a short last one is not", () => {
    const { pages } = breakIntoPages([100, 100, 100, 100], {
      height: 398, // 350 of room
      head: 0,
    });
    expect(pages[0]!.tops).toEqual([22, 147, 272]);
    expect(pages[1]!.tops).toEqual([22]);
  });

  test("a line taller than the stage makes every page that tall", () => {
    const { pages, height } = breakIntoPages([100, 900], {
      height: 400,
      head: 50,
    });
    expect(height).toBe(948);
    expect(pages.map((p) => p.first)).toEqual([0, 1]);
  });

  test("a line is on the last page begun before it", () => {
    const pages = [
      { first: 0, tops: [0, 1] },
      { first: 2, tops: [0] },
    ];
    expect([0, 1, 2, 9].map((l) => pageOf(pages, l))).toEqual([0, 0, 1, 1]);
  });
});
