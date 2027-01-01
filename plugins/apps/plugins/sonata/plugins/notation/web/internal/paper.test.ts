import { describe, expect, test } from "bun:test";
import { paperFor, RIGHT_MARGIN } from "./paper";

describe("the paper", () => {
  test("is the stage's width, up to a page's, and the line fills it", () => {
    const wide = paperFor(2000, { noteSize: 100, wideGutter: false });
    expect(wide.width).toBe(1280);
    expect(wide.scale).toBeCloseTo(9 / 180);
    for (const stage of [200, 700, 1100, 2000]) {
      const p = paperFor(stage, { noteSize: 110, wideGutter: false });
      expect(p.gutter + p.lineWidth * p.scale + RIGHT_MARGIN).toBeCloseTo(
        p.width,
      );
    }
  });

  test("bigger notes leave less room, and a phone's are printed smaller", () => {
    const at = (stage: number, noteSize: number) =>
      paperFor(stage, { noteSize, wideGutter: false });
    expect(at(1000, 180).lineWidth).toBeLessThan(at(1000, 70).lineWidth);
    expect(at(390, 100).scale).toBeCloseTo(at(1000, 100).scale * 0.8);
  });

  test("a narrow paper has a narrow gutter unless an aid needs it", () => {
    const gutter = (wideGutter: boolean) => {
      const p = paperFor(600, { noteSize: 100, wideGutter });
      return Math.round(p.gutter / p.scale);
    };
    expect([gutter(false), gutter(true)]).toEqual([700, 1750]);
  });
});
