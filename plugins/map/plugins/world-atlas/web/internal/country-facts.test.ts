import { expect, test } from "bun:test";
import { geoContains, geoDistance } from "d3-geo";
import { ATLAS_COUNTRIES } from "../../core/internal/countries";
import type { Capital } from "../../shared/capital";
import capitalsJson from "./capitals.json";
import flags from "./flags.json";
import { EARTH_KM } from "./camera";
import { allLands, COUNTRIES } from "./world";

const capitals = capitalsJson as unknown as Record<string, Capital | null>;

test("every country drawn has its facts, in the same names", () => {
  expect(Object.keys(capitals)).toEqual([...ATLAS_COUNTRIES]);
  expect(Object.keys(flags)).toEqual([...ATLAS_COUNTRIES]);
  expect(capitals.Czechia!.name).toBe("Prague");
  // Only reefs, a glacier, an ice field and unclaimed land fly no flag.
  const flagless = Object.values(flags).filter((f) => f === null);
  expect(flagless.length).toBeLessThan(10);
});

/** How far a port may be off its own drawn coast, which is simplified. */
const COAST_KM = 10;
/** Tarawa is an atoll the shapes leave out: its dot is in open sea. */
const NOT_DRAWN = ["Kiribati"];

test("every capital is in its own country, or just off its coast", () => {
  const astray = Object.entries(capitals).flatMap(([name, capital]) => {
    if (capital === null || NOT_DRAWN.includes(name)) return [];
    const at: [number, number] = [...capital.at];
    const lands = allLands().filter((l) => COUNTRIES[l.country]!.name === name);
    const near = lands.some(
      (l) =>
        geoContains(l.geometry, at) ||
        l.geometry.coordinates[0]!.some(
          (p) => geoDistance(p as [number, number], at) * EARTH_KM < COAST_KM,
        ),
    );
    return near ? [] : [`${capital.name} (${name})`];
  });
  expect(astray).toEqual([]);
});
