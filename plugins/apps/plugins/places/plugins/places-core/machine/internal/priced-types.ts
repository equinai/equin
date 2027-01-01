import { defineSourceSet } from "@plugins/packages/plugins/source-digest/core";

/**
 * The Google types whose places have a price worth asking for: anything that
 * serves food (Google adds `food` to every restaurant, café and bakery) or
 * drink.
 */
export const PRICED_TYPES = ["food", "bar"] as const;

/** Whether a place of these Google types is asked its price. */
export function isPriced(types: readonly string[]): boolean {
  return PRICED_TYPES.some((t) => types.includes(t));
}

/** Which places are asked: a change of it is what the boot catch-up runs for. */
export const pricedTypesCode = defineSourceSet(
  "which Google types of place are asked their price",
);
pricedTypesCode.include(import.meta);
