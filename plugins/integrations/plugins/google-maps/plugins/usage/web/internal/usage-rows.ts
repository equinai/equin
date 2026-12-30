import { PLACES_SKUS } from "@plugins/integrations/plugins/google-maps/plugins/places-api/core";
import {
  quotaWarnLine,
  type Money,
} from "@plugins/integrations/plugins/billing/core";
import {
  isFreePlacesSku,
  monthCalls,
  overageStopped,
  PLACES_SKU_BUDGETS,
  type BilledPlacesSku,
  type MapsMonthUsage,
} from "../../core";

/**
 * Where a SKU stands this month, read against its declared lines
 * (`PLACES_SKU_BUDGETS`) — the lines its billing meter warns at:
 * `stepped-down` from its step-down line (callers make a cheaper call),
 * `near` from 80% of the allowance for a SKU nothing steps down from, and
 * `billed` once a call went past Google's free allowance (the meter's
 * overage; the billing page reads `limit` already AT the allowance, the
 * last free call), and `stopped` once the monthly overage budget has no room
 * for one more (refused until the month resets).
 */
export const USAGE_STATES = [
  "ok",
  "near",
  "stepped-down",
  "billed",
  "stopped",
] as const;
export type UsageState = (typeof USAGE_STATES)[number];

/** One SKU's month, as the usage readout lists it. */
export interface UsageRow {
  sku: BilledPlacesSku;
  label: string;
  /** What in equin makes the call, and what stepping down drops. */
  description: string;
  calls: number;
  /** The count from which callers step down, or `null`: nothing steps down from it. */
  stepDownAt: number | null;
  /** Google's free monthly allowance. */
  allowance: number;
  state: UsageState;
}

/**
 * Every billed SKU, in SKU order. Google's IDs-only SKUs are free calls,
 * never counted, so they have no row.
 */
export function usageRows(usage: MapsMonthUsage, budget: Money): UsageRow[] {
  const rows: UsageRow[] = [];
  for (const sku of PLACES_SKUS) {
    if (isFreePlacesSku(sku)) continue;
    const b = PLACES_SKU_BUDGETS[sku];
    const calls = monthCalls(usage, sku);
    // The meter's own warn line: the step-down line, else 80% of the allowance.
    const warnAt = quotaWarnLine({
      limit: b.allowance,
      ...(b.stepDownAt === null
        ? {}
        : { warnAt: { units: b.stepDownAt, why: "step-down" } }),
    });
    rows.push({
      sku,
      label: b.label,
      description: b.pays,
      calls,
      stepDownAt: b.stepDownAt,
      allowance: b.allowance,
      state: overageStopped(usage, sku, budget)
        ? "stopped"
        : calls > b.allowance
          ? "billed"
          : calls < warnAt
            ? "ok"
            : b.stepDownAt === null
              ? "near"
              : "stepped-down",
    });
  }
  return rows;
}
