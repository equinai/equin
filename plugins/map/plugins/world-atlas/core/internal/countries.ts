import names from "./country-names.json";

/**
 * Every country and territory the atlas draws, by its everyday English name
 * ("Czechia", "DR Congo") — written with the shapes by
 * `scripts/build-world.ts`.
 */
export const ATLAS_COUNTRIES: readonly string[] = names;

const known = new Set(ATLAS_COUNTRIES);

/** Whether the atlas draws a country of this exact name. */
export function isAtlasCountry(name: string): boolean {
  return known.has(name);
}
