import { describe, expect, it } from "bun:test";

import {
  contrastRatio,
  deltaEOk,
  liftToContrast,
  parseColor,
  type Rgba,
} from "./color";

const at = (v: string, lookup?: (n: string) => string | undefined): Rgba => {
  const c = parseColor(v, lookup);
  if (c === undefined) throw new Error(`unparsed: ${v}`);
  return c;
};

describe("parseColor", () => {
  it("reads the syntaxes token values are written in", () => {
    expect(at("#fff")).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(at("#00000080").a).toBeCloseTo(0.5, 2);
    expect(at("rgb(255 0 0 / 0.5)")).toEqual({ r: 1, g: 0, b: 0, a: 0.5 });
    expect(at("rgba(0, 255, 0, 1)")).toEqual({ r: 0, g: 1, b: 0, a: 1 });
    const hsl = at("hsl(240 100% 50%)");
    expect([hsl.r, hsl.g, hsl.b]).toEqual([0, 0, 1]);
    const white = at("oklch(1 0 0)");
    expect(white.r).toBeCloseTo(1, 3);
    expect(at("oklch(50% 0 0)").r).toBeCloseTo(at("oklab(0.5 0 0)").r, 6);
    expect(at("transparent").a).toBe(0);
  });

  it("follows var() through the lookup, then its fallback", () => {
    const vars: Record<string, string> = { "--a": "var(--b)", "--b": "#000" };
    expect(at("var(--a)", (n) => vars[n])).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(at("var(--none, #fff)", () => undefined).r).toBe(1);
    expect(parseColor("var(--none)")).toBeUndefined();
  });

  it("mixes as CSS color-mix does", () => {
    const grey = at("color-mix(in srgb, #000 50%, #fff)");
    expect(grey.r).toBeCloseTo(0.5, 6);
    // Under 100% in all: the remainder is transparent.
    expect(at("color-mix(in oklab, #fff 10%, transparent)").a).toBeCloseTo(
      0.1,
      6,
    );
    // Premultiplied: mixing with transparent keeps the colour.
    expect(at("color-mix(in oklab, #ff0000 40%, transparent)").r).toBeCloseTo(
      1,
      3,
    );
  });

  it("reads hue units and a negative hue as CSS does", () => {
    const blue = at("hsl(240 100% 50%)");
    expect(at("hsl(-120 100% 50%)")).toEqual(blue);
    expect(at("hsl(0.6667turn 100% 50%)").b).toBeCloseTo(1, 3);
    expect(at("oklch(0.6 0.1 0.5turn)").r).toBeCloseTo(
      at("oklch(0.6 0.1 180)").r,
      6,
    );
  });

  it("reads a mix's percentage before its colour, and refuses a hue method it does not mix", () => {
    expect(at("color-mix(in srgb, 25% #000, #fff)").r).toBeCloseTo(0.75, 6);
    expect(
      parseColor("color-mix(in oklch longer hue, #f00, #00f)"),
    ).toBeUndefined();
  });

  it("is undefined for what it cannot read", () => {
    for (const v of ["currentColor", "red", "lab(50 0 0)", "4px", "initial"]) {
      expect(parseColor(v)).toBeUndefined();
    }
  });
});

describe("contrastRatio", () => {
  it("is WCAG 2's ratio, with a translucent colour drawn over the surface", () => {
    expect(contrastRatio(at("#000"), at("#fff"))).toBeCloseTo(21, 6);
    expect(contrastRatio(at("#777"), at("#fff"))).toBeCloseTo(4.48, 2);
    expect(contrastRatio(at("rgb(0 0 0 / 0)"), at("#fff"))).toBeCloseTo(1, 6);
  });
});

describe("liftToContrast", () => {
  const darkCard = at("oklch(0.205 0 0)");
  const lightCard = at("oklch(1 0 0)");

  it("lifts a deep colour on a dark surface just to the floor, keeping its hue", () => {
    const deep = at("oklch(0.44 0.09 240)");
    const lifted = liftToContrast(deep, [{ color: darkCard, min: 4.5 }])!;
    const ratio = contrastRatio(lifted.color, darkCard);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    expect(ratio).toBeLessThan(4.7);
    expect(lifted.css).toMatch(/^oklch\(0\.\d+ 0\.09 240\)$/);
  });

  it("deepens a pale colour on a light surface", () => {
    const pale = at("oklch(0.81 0.1 252)");
    const deepened = liftToContrast(pale, [{ color: lightCard, min: 3 }])!;
    expect(contrastRatio(deepened.color, lightCard)).toBeGreaterThanOrEqual(3);
    expect(deepened.css.startsWith("oklch(0.6")).toBe(true);
  });

  it("is undefined when the surfaces sit on both sides of every lightness", () => {
    const mid = at("oklch(0.5 0 0)");
    expect(
      liftToContrast(mid, [
        { color: darkCard, min: 15 },
        { color: lightCard, min: 15 },
      ]),
    ).toBeUndefined();
  });
});

describe("deltaEOk", () => {
  it("is 0 for one colour and grows with the difference", () => {
    expect(deltaEOk(at("#123456"), at("#123456"))).toBe(0);
    expect(deltaEOk(at("#000"), at("#fff"))).toBeCloseTo(1, 3);
  });
});
