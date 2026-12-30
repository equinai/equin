import { and, eq, inArray } from "drizzle-orm";
import { watchConfig } from "@plugins/config_v2/server";
import {
  _billingCounts,
  defineBillingAdapter,
} from "@plugins/integrations/plugins/billing/server";
import { db } from "@plugins/database/server";
import { serveValue } from "@plugins/network/plugins/live/server";
import {
  billingMonth,
  billingMonthOf,
  mapsBudgetConfig,
  mapsMonthUsage,
  PLACES_SKU_BUDGETS,
  withinBudget,
  type MapsBudget,
  type MapsMonthUsage,
} from "../../core";
import { placesOverageBudget, placesService } from "./billing";

/** A Places meter's id prefix in `billing_counts`: `<service>.<sku>`. */
const METER_PREFIX = `${placesService.id}.`;

/** Every billed SKU's meter id: read by key, on the (meter, period) index. */
const METER_IDS = Object.keys(PLACES_SKU_BUDGETS).map(
  (sku) => `${METER_PREFIX}${sku}`,
);

/** The shared overage meter's id: its count is the month's cost, in micros. */
const OVERAGE_METER = `${METER_PREFIX}overage`;

/**
 * One billing month's calls per billed Places SKU (its `YYYY-MM` key): the
 * Places service's counts in `billing_counts`, whose month is the same
 * Pacific-time `YYYY-MM` (its meters' period).
 */
async function loadMonthUsage(month: string): Promise<MapsMonthUsage> {
  const { key, resetsAt } = billingMonthOf(month);
  const rows = await db
    .select({ meter: _billingCounts.meter, units: _billingCounts.units })
    .from(_billingCounts)
    .where(
      and(
        inArray(_billingCounts.meter, [...METER_IDS, OVERAGE_METER]),
        eq(_billingCounts.periodKey, key),
      ),
    );
  return {
    month: key,
    resetsAt: resetsAt.toISOString(),
    calls: Object.fromEntries(
      rows
        .filter((r) => r.meter !== OVERAGE_METER)
        .map((r) => [r.meter.slice(METER_PREFIX.length), r.units]),
    ),
    overageMicros: rows.find((r) => r.meter === OVERAGE_METER)?.units ?? 0,
  };
}

// Push over `billing_counts`: every counted call recomputes the month's
// counts (the declared `reads`). The month is the reader's pinned param, never
// the clock: it re-pins at the turn of the month. Calls come in bursts (a
// search and its details), hence the throttle.
export const mapsMonthUsageServed = serveValue(mapsMonthUsage, {
  source: "db",
  reads: {
    tables: [_billingCounts],
    reason:
      "the value is this month's rows of the Places service's meters, one per SKU",
  },
  throttleMs: 1000,
  loader: ({ month }) => loadMonthUsage(month),
});

/**
 * The Postgres reads a served value declares when its loader asks
 * `mapsBudgetNow` (`reads` on a `changes: "notified"` external value): every
 * counted call recomputes it, so an open reader steps down the moment a
 * budget is spent. The table stays this plugin's to name.
 */
export const mapsBudgetReads = {
  tables: [_billingCounts],
  reason:
    "the loader holds this month's counts against the budgets (mapsBudgetNow) to pick its rung; a counted call may move it down a rung",
};

/**
 * Whether one more call of a SKU stays within a billing month's budget — the
 * server's own reading of the counts against each SKU's step-down line, for a served
 * value whose question pins the month (`MAPS_BILLING_MONTH`, place details).
 */
export async function mapsBudgetFor(month: string): Promise<MapsBudget> {
  const usage = await loadMonthUsage(month);
  return {
    withinBudget: (sku) => withinBudget(usage, sku),
    resetsAt: usage.resetsAt,
  };
}

/**
 * The same, for this month as of now — for a caller that is no live read (an
 * agent's tool, a photo request): a point answer, read once. The browser's
 * twin is `useMapsBudget`; a served value pins the month instead
 * (`mapsBudgetFor`).
 */
export async function mapsBudgetNow(): Promise<MapsBudget> {
  return mapsBudgetFor(billingMonth(new Date()).key);
}

/**
 * The overage meter as the billing page shows it: this month's cost (micros,
 * counted by the service's client in the same table) against the setting.
 */
export const placesOverageAdapter = defineBillingAdapter(placesService, {
  reads: {
    tables: [_billingCounts],
    reason: "the month's billed Places calls' cost is one row of the table",
  },
  watch: (notify) => {
    // watchConfig calls back at once with the current values: not a change.
    let initial = true;
    const watcher = watchConfig(mapsBudgetConfig, () => {
      if (!initial) notify();
    });
    initial = false;
    return () => watcher.dispose();
  },
  read: async () => {
    const { key } = billingMonth(new Date());
    const [row] = await db
      .select({
        micros: _billingCounts.units,
        at: _billingCounts.lastCountedAt,
      })
      .from(_billingCounts)
      .where(eq(_billingCounts.countKey, `${OVERAGE_METER}@${key}`));
    const budget = placesOverageBudget();
    return {
      overage: {
        kind: "spend",
        periodKey: key,
        amount: { micros: row?.micros ?? 0, currency: budget.currency },
        budget,
        at: row === undefined ? null : row.at.toISOString(),
      },
    };
  },
});
