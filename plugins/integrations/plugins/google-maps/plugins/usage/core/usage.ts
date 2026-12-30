import { z } from "zod";
import { liveValue } from "@plugins/network/plugins/live/core";
import { wholeRecord } from "@plugins/packages/plugins/list-bound/core";
import type { PlacesSku } from "@plugins/integrations/plugins/google-maps/plugins/places-api/core";
import {
  money,
  overageCost,
  type Money,
} from "@plugins/integrations/plugins/billing/core";
import { MAPS_BILLING_MONTH } from "./billing-month";

/**
 * One billing month's calls per billed Places SKU (the `google-maps-places`
 * service's counts in `billing_counts`), live: every
 * counted call recomputes it, so a reader steps down the moment a budget is
 * spent. `resetsAt` is when the month starts over — the reader re-pins its
 * `month` param then, reading the next month's (empty) counts.
 */
export const MapsMonthUsageSchema = z.object({
  month: z.string(),
  resetsAt: z.string().datetime(),
  calls: wholeRecord(z.number().int().nonnegative(), {
    reason:
      "one entry per Places SKU called this month — the closed PLACES_SKUS set",
  }),
  /** What the month's calls past the allowance cost so far, in EUR micros (the overage meter). */
  overageMicros: z.number().int().nonnegative(),
});
export type MapsMonthUsage = z.infer<typeof MapsMonthUsageSchema>;

export const mapsMonthUsage = liveValue("google-maps.usage", {
  schema: MapsMonthUsageSchema,
  params: { month: MAPS_BILLING_MONTH },
});

/**
 * Google's IDs-only SKUs: billed at no cost and uncapped, so they have no
 * budget and no meter — sent through the Places service as its free calls.
 */
export const FREE_PLACES_SKUS = [
  "place-details-ids",
  "text-search-ids",
] as const satisfies readonly PlacesSku[];
export type FreePlacesSku = (typeof FREE_PLACES_SKUS)[number];

/** Every SKU Google bills past a monthly free allowance. */
export type BilledPlacesSku = Exclude<PlacesSku, FreePlacesSku>;

/** Whether `sku` is one of Google's free, uncapped IDs-only SKUs. */
export function isFreePlacesSku(sku: PlacesSku): sku is FreePlacesSku {
  return (FREE_PLACES_SKUS as readonly PlacesSku[]).includes(sku);
}

/** One billed SKU's month, as declared: what it is, its free allowance and where callers step down. */
export interface PlacesSkuBudget {
  /** What the SKU is called on the billing page and the readout. */
  label: string;
  /** What in equin makes the call, and what stepping down drops. */
  pays: string;
  /**
   * Google's free monthly allowance (Pacific-time month): past it each call
   * is billed. The SKU's meter's limit.
   */
  allowance: number;
  /**
   * The month's count from which callers step down to a cheaper call
   * (`withinBudget`, `budgetRung`) — a margin under the allowance, for calls
   * made with the same key outside this app. The SKU's meter warns at this
   * same count (its `warnAt`), so the warning says the step-down started.
   * `null`: nothing steps down from this SKU (no ladder or guard asks about
   * it) — its meter warns at 80% of the allowance, and `withinBudget` refuses
   * to answer for it.
   */
  stepDownAt: number | null;
  /**
   * What 1,000 calls past the allowance cost, for a SKU with nothing cheaper
   * to step down to: its billed calls go on until their cost reaches the
   * monthly overage budget (`mapsBudgetConfig`), one budget for all of them,
   * and are then refused. `null`: not under that budget.
   */
  overagePerThousand: Money | null;
}

// Google's own euro list prices (https://cloud.google.com/skus?currency=EUR,
// SKUs 4EF4-B17C-B31A and 4ED6-464A-2AFC), read 2026-12-30: the first tier
// past the free allowance, the dearest, so an estimate never errs low on
// volume. Google re-derives its euro prices from dollars each month, so the
// bill can differ by the exchange rate's drift; re-read them with the
// allowances.
const AUTOCOMPLETE_PER_THOUSAND = money(2.5768565, "EUR");
const DETAILS_PRO_PER_THOUSAND = money(15.47935, "EUR");

/**
 * Every billed SKU's month. A `Record` over every billed SKU, so a SKU added
 * to places-api is a type error here until it has an allowance and a
 * step-down line (or is declared free). Re-check Google's price list when it
 * changes. Declared, not configured: the meter's warning and the callers'
 * step-down read this one value, so they cannot disagree
 * (task-1797265786-8dry9f; the `google-maps-usage` config it replaces was
 * never changed from these defaults).
 */
export const PLACES_SKU_BUDGETS: Record<BilledPlacesSku, PlacesSkuBudget> = {
  autocomplete: {
    label: "Places Autocomplete",
    pays: "The Places search's name suggestions — where it steps down to once Text Search is spent; nothing below it, so past the overage budget it stops.",
    allowance: 10_000,
    stepDownAt: null,
    overagePerThousand: AUTOCOMPLETE_PER_THOUSAND,
  },
  "place-details-essentials": {
    label: "Place Details Essentials",
    pays: "No caller asks for it today.",
    allowance: 10_000,
    stepDownAt: null,
    overagePerThousand: null,
  },
  "place-details-pro": {
    label: "Place Details Pro",
    pays: "Saving a place, the monthly refresh, the page place block; past the overage budget they stop.",
    allowance: 5_000,
    stepDownAt: null,
    overagePerThousand: DETAILS_PRO_PER_THOUSAND,
  },
  "place-details-enterprise": {
    label: "Place Details Enterprise",
    pays: "A place card's rating, hours, price, phone and website; past it the card shows photos and its stored facts.",
    allowance: 1_000,
    stepDownAt: 950,
    overagePerThousand: null,
  },
  "place-details-enterprise-atmosphere": {
    label: "Place Details Enterprise + Atmosphere",
    pays: "A place card's rich details with Google's summary; past it the card drops the summary.",
    allowance: 1_000,
    stepDownAt: 950,
    overagePerThousand: null,
  },
  "text-search-pro": {
    label: "Text Search Pro",
    pays: "The Places search without ratings, and the Mapstr import.",
    allowance: 5_000,
    stepDownAt: 4_800,
    overagePerThousand: null,
  },
  "text-search-enterprise": {
    label: "Text Search Enterprise",
    pays: "The Places search with ratings, prices and opening hours; past it the search drops them.",
    allowance: 1_000,
    stepDownAt: 950,
    overagePerThousand: null,
  },
  "text-search-enterprise-atmosphere": {
    label: "Text Search Enterprise + Atmosphere",
    pays: "No caller asks for it today.",
    allowance: 1_000,
    stepDownAt: null,
    overagePerThousand: null,
  },
  "place-photo": {
    label: "Place Photos",
    pays: "Card photos, new gallery thumbnails and new search-result photo strips (up to three per place, each fetched once); past it no new photo is fetched.",
    allowance: 1_000,
    stepDownAt: 950,
    overagePerThousand: null,
  },
};

/** This month's Places budget, as a reader asks it (`useMapsBudget` / `mapsBudgetNow`). */
export interface MapsBudget {
  /** Whether one more call of `sku` stays within this month's budget. */
  withinBudget: (sku: PlacesSku) => boolean;
  /** When the month — and every count — starts over (ISO). */
  resetsAt: string;
}

/**
 * Whether one more call of `sku` would be refused: its free allowance is used
 * and its price no longer fits in what is left of `budget`. The client's own
 * rule (billing's `chargeMeters`), for a readout to say calls have stopped.
 */
export function overageStopped(
  usage: MapsMonthUsage,
  sku: BilledPlacesSku,
  budget: Money,
): boolean {
  const { allowance, overagePerThousand } = PLACES_SKU_BUDGETS[sku];
  if (overagePerThousand === null || monthCalls(usage, sku) < allowance)
    return false;
  const next = overageCost(
    { meter: "overage", perThousand: overagePerThousand },
    1,
  );
  return usage.overageMicros + next.micros > budget.micros;
}

/** The month's count of `sku`. */
export function monthCalls(usage: MapsMonthUsage, sku: PlacesSku): number {
  return usage.calls[sku] ?? 0;
}

/**
 * Whether one more call of `sku` stays within this month's budget: its count
 * is below the SKU's step-down line (`PLACES_SKU_BUDGETS`). Throws for a
 * billed SKU with no step-down line: a ladder or guard that starts asking
 * about one must declare its line, which its meter then warns at — so the
 * warning and the step-down stay one value.
 */
export function withinBudget(usage: MapsMonthUsage, sku: PlacesSku): boolean {
  if (isFreePlacesSku(sku)) return true;
  const line = PLACES_SKU_BUDGETS[sku].stepDownAt;
  if (line === null)
    throw new Error(
      `[google-maps] ${sku} has no step-down line: declare its stepDownAt in PLACES_SKU_BUDGETS before a caller steps down from it`,
    );
  return monthCalls(usage, sku) < line;
}
