import { describe, expect, test } from "bun:test";
import { countryMapType, markedType, textListType, textType } from "./types";

describe("formulas in field values", () => {
  test("text and marked take paired formulas", () => {
    expect(textType.check(String.raw`What is \(4d^2\)?`).ok).toBe(true);
    expect(
      markedType.check([String.raw`<b>\(a<b\)</b>`, String.raw`\[ 2d^2 \]`]).ok,
    ).toBe(true);
  });

  test("text and marked refuse unpaired formulas", () => {
    expect(textType.check(String.raw`What is \(4d^2?`).ok).toBe(false);
    expect(markedType.check(String.raw`x a\)`).ok).toBe(false);
  });

  test("a text list holds its items as written", () => {
    expect(textListType.check([String.raw`\(a`]).ok).toBe(true);
  });
});

describe("country-map", () => {
  test("takes a country the map draws, refuses another spelling by name", () => {
    expect(countryMapType.check(" Côte d'Ivoire ")).toEqual({
      ok: true,
      value: "Côte d'Ivoire",
    });
    const refused = countryMapType.check("Ivory Coast");
    expect(!refused.ok && refused.problems[0]).toContain("Czechia");
  });
});
