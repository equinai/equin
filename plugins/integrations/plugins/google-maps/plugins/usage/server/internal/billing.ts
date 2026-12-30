import { month, quota } from "@plugins/integrations/plugins/billing/core";
import { defineExternalService } from "@plugins/integrations/plugins/billing/server";
import type { PlacesSku } from "@plugins/integrations/plugins/google-maps/plugins/places-api/core";
import {
  isFreePlacesSku,
  PLACES_SKU_BUDGETS,
  type BilledPlacesSku,
} from "../../core";

/** Google bills Places on Pacific time: its free allowances reset there. */
const PLACES_MONTH = month("America/Los_Angeles");

/**
 * A billed SKU's meter: its calls this Pacific-time month against Google's
 * free allowance. A SKU callers step down from warns (`billing-quota`) at its
 * step-down line — the same declared count `withinBudget` / `budgetRung`
 * read, so the warning means the step-down started and the readout says the
 * same; one nothing steps down from warns at the default 80%, early enough
 * to look before it is billed. `allow-overage`: past the allowance a call
 * is billed, not refused (a caller that does not step down, or calls made
 * with the key outside equin); the first billed call files `billing-overage`.
 */
const skuQuota = (sku: BilledPlacesSku) => {
  const b = PLACES_SKU_BUDGETS[sku];
  return quota({
    label: b.label,
    unit: "calls",
    limit: b.allowance,
    period: PLACES_MONTH,
    onLimit: "allow-overage",
    ...(b.stepDownAt === null
      ? {}
      : {
          warnAt: {
            units: b.stepDownAt,
            why: "its callers now step down to a cheaper call until the month resets",
          },
        }),
  });
};

/** Why Google's IDs-only SKUs are free calls, not meters. */
const IDS_ONLY_FREE =
  "Google bills IDs-only fields (id, name, photos, attributions) at no cost and with no monthly cap";

/**
 * The Places API (New) as an external service, and its only client: every
 * call charges its SKU's meter (counted in `billing_counts` before it is
 * sent, so the count errs high), or — an IDs-only call — is sent as one of
 * its free calls. Callers step down by the same counts held against the same
 * declared step-down lines (`mapsMonthUsage`, `mapsBudgetFor`).
 */
export const placesService = defineExternalService({
  id: "google-maps-places",
  provider: "google",
  account: "cloud-billing",
  hosts: ["places.googleapis.com"],
  consoleUrl: "https://console.cloud.google.com/google/maps-apis/metrics",
  cost: {
    uncounted:
      "Billed per call past each SKU's free monthly allowance (its limits), to the Cloud billing account: equin's callers step down at a SKU's declared step-down line under the allowance where they have one (budgetRung; the meter warns there, else at 80%), and billing-overage files at the first billed call. No meter here prices that spend; it draws on the Developer Program credit (which no meter reads), and Cloud spend from the BigQuery export is phase 3.",
  },
  limits: {
    meters: {
      autocomplete: skuQuota("autocomplete"),
      "place-details-essentials": skuQuota("place-details-essentials"),
      "place-details-pro": skuQuota("place-details-pro"),
      "place-details-enterprise": skuQuota("place-details-enterprise"),
      "place-details-enterprise-atmosphere": skuQuota(
        "place-details-enterprise-atmosphere",
      ),
      "text-search-pro": skuQuota("text-search-pro"),
      "text-search-enterprise": skuQuota("text-search-enterprise"),
      "text-search-enterprise-atmosphere": skuQuota(
        "text-search-enterprise-atmosphere",
      ),
      "place-photo": skuQuota("place-photo"),
    } satisfies Record<BilledPlacesSku, unknown>,
  },
  freeCalls: {
    "place-details-ids": IDS_ONLY_FREE,
    "text-search-ids": IDS_ONLY_FREE,
  },
});

/**
 * Send one Places request through the service's client, billed as `sku`:
 * its meter charged first, or sent as a free call. The `send` every
 * server-side `PlacesClient` carries (`google-maps`' `getPlacesClient`).
 */
export async function sendPlacesRequest(
  request: Request,
  sku: PlacesSku,
): Promise<Response> {
  const result = isFreePlacesSku(sku)
    ? await placesService.fetch(request, { free: sku })
    : await placesService.fetch(request, {
        charge: [{ meter: sku, units: 1 }],
      });
  if (result.ok) return result.response;
  // Every Places meter is allow-overage: nothing refuses a call. A refusal
  // here is a declaration changed under this code — loud, never a provider
  // answer a caller might wait out and retry. Nothing was sent.
  throw new Error(
    `[google-maps] ${result.meter} is spent until ${result.resetsAt ?? "never"}: billing refused the call, nothing was sent`,
  );
}
