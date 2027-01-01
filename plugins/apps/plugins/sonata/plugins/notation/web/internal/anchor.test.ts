import { describe, expect, test } from "bun:test";
import { heldLine, lineOfBar } from "./anchor";

describe("the same place on a sheet laid out anew", () => {
  test("a bar is on the last line begun before it", () => {
    expect([0, 3, 4, 9, 99].map((b) => lineOfBar([0, 4, 9], b))).toEqual([
      0, 0, 1, 2, 2,
    ]);
  });

  test("the played line is held while on screen, else the topmost one", () => {
    const lines = { tops: [0, 100, 200, 300], heights: [100, 100, 100, 100] };
    expect(heldLine(lines, { top: 120, bottom: 320 }, 3)).toBe(3);
    expect(heldLine(lines, { top: 120, bottom: 320 }, 0)).toBe(1);
    expect(heldLine(lines, { top: 120, bottom: 220 }, 3)).toBe(1);
    // Under the head of the sheet, and past its last line.
    expect(heldLine(lines, { top: -90, bottom: -10 }, 2)).toBe(0);
    expect(heldLine(lines, { top: 500, bottom: 700 }, 0)).toBe(3);
  });
});
