import { describe, expect, it } from "bun:test";
import { heatLegendSteps, heatShade, HEAT_EMPTY } from "./heat";

describe("heatShade", () => {
  it("draws nothing counted as the empty fill", () => {
    expect(heatShade(0, 10)).toBe(HEAT_EMPTY);
    expect(heatShade(0, 0)).toBe(HEAT_EMPTY);
  });
  it("mixes the one-series colour in, more for more, square-root scaled", () => {
    expect(heatShade(10, 10)).toBe(
      `color-mix(in oklab, var(--chart-1) 100%, ${HEAT_EMPTY})`,
    );
    expect(heatShade(1, 100)).toBe(
      `color-mix(in oklab, var(--chart-1) 26%, ${HEAT_EMPTY})`,
    );
  });
  it("refuses a count the map cannot hold", () => {
    expect(() => heatShade(11, 10)).toThrow();
    expect(() => heatShade(-1, 10)).toThrow();
  });
});

describe("heatLegendSteps", () => {
  it("runs from one to the max", () => {
    expect(heatLegendSteps(24)).toEqual([1, 3, 8, 24]);
    expect(heatLegendSteps(2)).toEqual([1, 1, 1, 2]);
  });
});
