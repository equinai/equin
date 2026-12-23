import { describe, expect, it } from "bun:test";
import { wheelZoomFactor } from "./wheel-zoom";

describe("wheelZoomFactor", () => {
  const wheel = { deltaMode: 0, ctrlKey: false, metaKey: false };

  it("zooms in on a wheel up, out on a wheel down", () => {
    expect(wheelZoomFactor({ ...wheel, deltaY: -100 })).toBeGreaterThan(1);
    expect(wheelZoomFactor({ ...wheel, deltaY: 100 })).toBeLessThan(1);
  });

  it("zooms faster for a pinch (ctrlKey) or ⌘-scroll", () => {
    expect(
      wheelZoomFactor({ ...wheel, deltaY: -10, ctrlKey: true }),
    ).toBeCloseTo(Math.exp(0.1));
    expect(
      wheelZoomFactor({ ...wheel, deltaY: -10, metaKey: true }),
    ).toBeCloseTo(Math.exp(0.1));
    expect(wheelZoomFactor({ ...wheel, deltaY: -10 })).toBeCloseTo(
      Math.exp(0.022),
    );
  });

  it("treats line-mode deltas as 16px lines", () => {
    expect(wheelZoomFactor({ ...wheel, deltaMode: 1, deltaY: -1 })).toBeCloseTo(
      wheelZoomFactor({ ...wheel, deltaY: -16 }),
    );
  });
});
