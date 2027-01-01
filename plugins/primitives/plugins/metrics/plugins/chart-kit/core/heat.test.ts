import { describe, expect, it } from "bun:test";
import { heatLegendSteps, heatShade, HEAT_EMPTY, HEAT_LOW } from "./heat";

describe("heatShade", () => {
  it("draws nothing counted as the empty fill", () => {
    expect(heatShade(0, 10)).toBe(HEAT_EMPTY);
    expect(heatShade(0, 0)).toBe(HEAT_EMPTY);
  });
  it("goes from the fewest's fill to the one-series colour, in proportion", () => {
    expect(heatShade(10, 10)).toBe(
      `color-mix(in srgb, var(--chart-1) 100%, ${HEAT_LOW})`,
    );
    expect(heatShade(25, 100)).toBe(
      `color-mix(in srgb, var(--chart-1) 25%, ${HEAT_LOW})`,
    );
  });
  it("draws one of very many as the fewest's fill, not the empty one", () => {
    expect(heatShade(1, 1000)).toBe(
      `color-mix(in srgb, var(--chart-1) 0%, ${HEAT_LOW})`,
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
