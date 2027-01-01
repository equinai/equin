import { z } from "zod";
import { and, asc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db } from "@plugins/database/server";
import {
  defineJob,
  NonRetryableError,
} from "@plugins/infra/plugins/jobs/server";
import { defineWarmup } from "@plugins/infra/plugins/warmup/server";
import { getPlacesClient } from "@plugins/integrations/plugins/google-maps/machine";
import {
  PlacesApiError,
  PlacesLimitReachedError,
} from "@plugins/integrations/plugins/google-maps/plugins/places-api/core";
import {
  PLACE_PRICE_SKU,
  placePriceLevel,
} from "@plugins/integrations/plugins/google-maps/plugins/places-api/machine";
import { mapsBudgetNow } from "@plugins/integrations/plugins/google-maps/plugins/usage/server";
import { Log } from "@plugins/primitives/plugins/log-channels/server";
import { _places } from "../../server/internal/tables";
import { PRICED_TYPES, pricedTypesCode } from "./priced-types";
import { isPlaceIdObsolete } from "./refresh";

const log = Log.channel("places-price");

/** The places never asked: a food or drink place of Google's, no answer kept. */
const due = and(
  isNotNull(_places.googlePlaceId),
  isNull(_places.priceCheckedAt),
  or(
    ...PRICED_TYPES.map(
      (t) => sql`${_places.types} @> ${JSON.stringify([t])}::jsonb`,
    ),
  ),
);

/**
 * Asks Google the price level of the food and drink places never asked: one
 * (`placeId`), or every one still due. An answer — "no price" included — is
 * kept for good (`priceCheckedAt`): a price is never asked twice, by the
 * user's decision, so this bills one call per place, ever.
 *
 * It stops at the SKU's step-down line, inside Google's free allowance; the
 * places left stay due for the monthly run. So do they without a Maps key: the
 * monthly refresh is what reports a missing one.
 */
async function fetchPrices(placeId?: string): Promise<void> {
  const rows = await db
    .select({ id: _places.id, googlePlaceId: _places.googlePlaceId })
    .from(_places)
    .where(
      placeId === undefined ? due : and(due, sql`${_places.id} = ${placeId}`),
    )
    .orderBy(asc(_places.createdAt));
  if (rows.length === 0) return;

  const maps = await getPlacesClient();
  if (!maps.ok) {
    log.publish(
      `${rows.length} place(s) have no price yet, and Google Maps is not configured`,
    );
    return;
  }

  const failed: string[] = [];
  let priced = 0;
  for (const [done, place] of rows.entries()) {
    if (place.googlePlaceId === null) continue;
    if (!(await mapsBudgetNow()).withinBudget(PLACE_PRICE_SKU)) {
      log.publish(
        `stopped after ${done} of ${rows.length} place(s): this month's free price lookups are used; the rest stay due`,
      );
      break;
    }
    let priceLevel: number | null;
    try {
      priceLevel = await placePriceLevel(maps.client, place.googlePlaceId);
    } catch (err) {
      if (err instanceof PlacesLimitReachedError)
        throw new NonRetryableError(
          `stopped after ${done} of ${rows.length} place(s), the rest stay due: ${err.message}`,
          { cause: err },
        );
      if (!(err instanceof PlacesApiError)) throw err;
      if (!isPlaceIdObsolete(err)) {
        failed.push(`${place.googlePlaceId} (${err.status}: ${err.message})`);
        continue;
      }
      // Google no longer knows the place: that is its answer, no price.
      priceLevel = null;
    }
    if (priceLevel !== null) priced += 1;
    await db
      .update(_places)
      .set({ priceLevel, priceCheckedAt: new Date() })
      .where(eq(_places.id, place.id));
  }
  log.publish(`${priced} of ${rows.length} place(s) got a price`);
  if (failed.length > 0) {
    throw new NonRetryableError(
      `Google refused ${failed.length} place(s): ${failed.join("; ")}`,
    );
  }
}

/** A place just saved. On its own, so saving one never bills the others still due. */
export const fetchPriceJob = defineJob({
  name: "places.fetch-price",
  description:
    "Asks Google the price level of a restaurant, café or bar just saved and keeps it, for the automatic price tags.",
  hold: "seconds",
  input: z.object({ placeId: z.string() }),
  event: z.never(),
  dedup: { key: ({ placeId }) => placeId },
  run: ({ input: { placeId } }) => fetchPrices(placeId),
});

/** Every place still due: after the boot that first knows prices, then monthly. */
export const fetchPricesJob = defineJob({
  name: "places.fetch-prices",
  description:
    "Asks Google the price level of each saved restaurant, café or bar never asked for one, and keeps it, for the automatic price tags. Stops inside Google's free monthly allowance.",
  // One sequential Google call per place, with no per-call timeout.
  hold: "minutes",
  inProcess:
    "Each price is written as soon as it is read, so a restart mid-run loses at most one call: the next run selects only the places never asked.",
  input: z.object({}),
  event: z.never(),
  dedup: "singleton",
  // Monthly, after Google's allowance resets (see places.refresh-details):
  // what an earlier run left at the budget line. Main only (the default).
  schedule: { cron: "30 9 1 * *" },
  run: () => fetchPrices(),
});

/** Main's first boot with prices, and after a change of which types have one. */
export const fetchPricesAtBoot = defineWarmup({
  name: "places.prices",
  description:
    "Queues the Google price lookup of the saved restaurants, cafés and bars that were never asked for one.",
  // Main only: every worktree asking for its fork's copy would bill Google again.
  scope: "host",
  derivedFrom: () => [pricedTypesCode],
  run: async () => {
    await fetchPricesJob.enqueue({});
  },
});
