import { skuFor, type PlacesClient } from "../../core";
import { priceLevel } from "./price-level";
import { PLACES_BASE, placesFetch } from "./request";

/** Enterprise, on its own: none of the Atmosphere fields the rich details ask for. */
const PRICE_FIELD_MASK = "id,priceLevel";

/**
 * One place's price level and nothing else: 0 (free) to 4 (very expensive),
 * or null when Google gives none. Billed on its own, as the mask's SKU.
 */
export async function placePriceLevel(
  client: PlacesClient,
  placeId: string,
): Promise<number | null> {
  const url = new URL(`${PLACES_BASE}/places/${encodeURIComponent(placeId)}`);
  const body = await placesFetch<{ priceLevel?: string }>(url, client, {
    method: "GET",
    sku: PLACE_PRICE_SKU,
    fieldMask: PRICE_FIELD_MASK,
  });
  return priceLevel(body.priceLevel) ?? null;
}

/** What {@link placePriceLevel} is billed as. */
export const PLACE_PRICE_SKU = skuFor("place-details", PRICE_FIELD_MASK);
