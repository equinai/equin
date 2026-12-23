import { describe, expect, test } from "bun:test";
import { ATLAS_COUNTRIES } from "../../core/internal/countries";
import {
  allLands,
  COUNTRIES,
  countryAt,
  countryIndex,
  levelAt,
  openingCamera,
} from "./world";

const nameAt = (at: [number, number], kmPerPx = 5) => {
  const i = countryAt(at, kmPerPx);
  return i === null ? null : COUNTRIES[i]!.name;
};
const size = { width: 400, height: 260 };

describe("the atlas data", () => {
  test("the names the core lists are the countries drawn, each with land", () => {
    expect(COUNTRIES.map((c) => c.name)).toEqual([...ATLAS_COUNTRIES]);
    const drawn = new Set(allLands().map((l) => l.country));
    expect(drawn.size).toBe(COUNTRIES.length);
  });

  test("no landmass of either level swallows the globe", () => {
    for (const km of [1, 100])
      for (const l of levelAt(km).lands) expect(l.radius).toBeLessThan(1.2);
  });

  test("names the country at a place", () => {
    expect(nameAt([16.37, 48.2])).toBe("Austria");
    expect(nameAt([-58.5, 5])).toBe("Guyana");
    expect(nameAt([15.3, -4.4])).toBe("DR Congo");
    expect(nameAt([-30, 30])).toBeNull();
  });

  test("the borders as the deck's maps had them", () => {
    expect(nameAt([34.1, 45.3])).toBe("Ukraine");
    expect(nameAt([-13, 25])).toBe("Western Sahara");
    expect(nameAt([33.6, 35.3])).toBe("Cyprus");
    expect(nameAt([44.1, 9.6])).toBe("Somalia");
  });

  test("a country too small to hit is named from beside it", () => {
    expect(nameAt([12.5, 41.92])).toBe("Vatican City");
    expect(nameAt([12.5, 41.92], 0.2)).toBe("Italy");
  });

  test("far out, a tiny neighbour does not speak for the country pointed at", () => {
    expect(nameAt([8.2, 46.8], 55)).toBe("Switzerland");
    expect(nameAt([2.5, 47], 85)).toBe("France");
  });

  test("an island is named from the sea beside it", () => {
    expect(nameAt([167.1, -0.5], 20)).toBe("Nauru");
    expect(nameAt([172, -8], 20)).toBeNull();
  });

  test("a view opens on the country among its neighbours", () => {
    const austria = openingCamera(countryIndex("Austria"), size);
    expect(austria.kmPerPx).toBeCloseTo(4.5, 1);
    // An island in open sea: wide enough to show other land.
    const nauru = openingCamera(countryIndex("Nauru"), size);
    expect(nauru.kmPerPx).toBeGreaterThan(austria.kmPerPx * 1.5);
  });
});
