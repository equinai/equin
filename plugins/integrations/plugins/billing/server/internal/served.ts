import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@plugins/database/server";
import {
  serveCollection,
  serveValue,
} from "@plugins/network/plugins/live/server";
import {
  billingMeterHistory,
  billingMeters,
  METER_HISTORY_PERIODS,
  type AdaptedState,
  type CountState,
  type LiveState,
  type MeterRow,
} from "../../core";
import { BillingAdapter } from "./adapters";
import { ExternalService } from "./service";
import { _billingCounts, _billingNotHeld, _billingReadings } from "./tables";

/** Each counted meter's newest count (its latest period), by meter id. */
async function latestCounts(): Promise<Map<string, CountState>> {
  const rows = await db
    .selectDistinctOn([_billingCounts.meter], {
      meter: _billingCounts.meter,
      periodKey: _billingCounts.periodKey,
      units: _billingCounts.units,
      lastCountedAt: _billingCounts.lastCountedAt,
    })
    .from(_billingCounts)
    .orderBy(_billingCounts.meter, desc(_billingCounts.periodKey));
  return new Map(
    rows.map((r) => [
      r.meter,
      {
        periodKey: r.periodKey,
        units: r.units,
        updatedAt: r.lastCountedAt.toISOString(),
      },
    ]),
  );
}

/** When each live meter was marked as one the user does not use, by meter id. */
async function notHeldMarks(): Promise<Map<string, string>> {
  const rows = await db.select().from(_billingNotHeld);
  return new Map(rows.map((r) => [r.meter, r.markedAt.toISOString()]));
}

/**
 * Each declared live meter's newest read, and its newest read that gave a
 * reading, by meter id: two `DISTINCT ON` reads of the (meter, read_at) key,
 * one row per meter each. Rows of a meter no longer declared (removed or
 * renamed) are never read — what this scans is bounded by the catalogue,
 * not by what the table ever held.
 */
async function latestReads(
  liveIds: readonly string[],
): Promise<Map<string, LiveState>> {
  if (liveIds.length === 0) return new Map();
  const r = _billingReadings;
  const newest = (onlyReadings: boolean) =>
    db
      .selectDistinctOn([r.meter], {
        meter: r.meter,
        result: r.result,
        readAt: r.readAt,
      })
      .from(r)
      .where(
        onlyReadings
          ? and(
              inArray(r.meter, [...liveIds]),
              sql`(${r.result}->>'ok')::boolean = true`,
            )
          : inArray(r.meter, [...liveIds]),
      )
      .orderBy(r.meter, desc(r.readAt));
  const [latest, good] = await Promise.all([newest(false), newest(true)]);
  const lastReading = new Map(
    good.flatMap((g) =>
      g.result.ok
        ? [
            [
              g.meter,
              { reading: g.result.reading, at: g.readAt.toISOString() },
            ] as const,
          ]
        : [],
    ),
  );
  return new Map(
    latest.map((l) => [
      l.meter,
      {
        latest: { result: l.result, at: l.readAt.toISOString() },
        lastReading: lastReading.get(l.meter) ?? null,
      },
    ]),
  );
}

/** Every adapter's states, by meter id (`<service>.<meter>`). */
async function adaptedStates(): Promise<Map<string, AdaptedState>> {
  const read = await Promise.all(
    BillingAdapter.getContributions().map(async (a) =>
      Object.entries(await a.read()).map(
        ([key, state]) => [`${a.service}.${key}`, state] as const,
      ),
    ),
  );
  return new Map(read.flat());
}

/**
 * Every declared meter (the catalogue), each joined with its newest count or
 * live read, or its adapter's state. An adapter meter
 * no adapter read throws: its owner declared it and contributed no reader.
 */
export async function loadMeters(): Promise<MeterRow[]> {
  const services = ExternalService.getContributions();
  const liveIds = services.flatMap((service) =>
    Object.entries(service.meters).flatMap(([key, meter]) =>
      meter.source === "live" ? [`${service.id}.${key}`] : [],
    ),
  );
  const [counts, notHeld, adapted, reads] = await Promise.all([
    latestCounts(),
    notHeldMarks(),
    adaptedStates(),
    latestReads(liveIds),
  ]);
  return services.flatMap((service) =>
    Object.entries(service.meters).map(([key, meter]): MeterRow => {
          const id = `${service.id}.${key}`;
          const state = adapted.get(id) ?? null;
          if (
            meter.source === "counted" &&
            meter.by === "adapter" &&
            state === null
          )
            throw new Error(
              `[billing] ${id} is an adapter meter but no BillingAdapter reads it: contribute BillingAdapter(defineBillingAdapter(<its service>, …)) from the plugin declaring it`,
            );
          return {
            id,
            label: meter.label,
            service: service.id,
            provider: service.provider,
            account: service.account,
            kind: meter.kind,
            source: meter.source,
            consoleUrl: service.consoleUrl,
            meter,
            counted: counts.get(id) ?? null,
        notHeldSince: notHeld.get(id) ?? null,
            adapted: state,
            live: reads.get(id) ?? null,
          };
        }),
  );
}

/**
 * `billing.meters`, external over the catalogue (a data list, fixed for the
 * build), the three tables and every adapter's ledger: every count, read or
 * mark written, and every write to a table an adapter reads,
 * recomputes it through the change feed (the declared `reads` — a thunk, as
 * adapters register with their plugins); an adapter's `watch` (a config its
 * limits come from) notifies it while anyone reads.
 */
export const billingMetersServed = serveCollection(billingMeters, {
  source: "external",
  changes: "notified",
  reads: () => ({
    // Two adapters may read one ledger (image generation's requests, per
    // provider): a table is listed once.
    tables: [
      ...new Set([
        _billingCounts,
        _billingNotHeld,
        _billingReadings,
        ...BillingAdapter.getContributions().flatMap((a) => a.reads.tables),
      ]),
    ],
    reason: [
      "each meter's row carries its newest count or live read, and whether the user marked it unused",
      ...BillingAdapter.getContributions().map(
        (a) => `${a.service}: ${a.reads.reason}`,
      ),
    ].join("; "),
  }),
  whileSubscribed: (notify) => {
    const stops = BillingAdapter.getContributions().flatMap((a) =>
      a.watch === undefined ? [] : [a.watch(() => notify())],
    );
    return () => {
      for (const stop of stops) stop();
    };
  },
  all: () => loadMeters(),
  rows: async (ids) => {
    const want = new Set(ids);
    return (await loadMeters()).filter((r) => want.has(r.id));
  },
  throttleMs: 1000,
});

/** `billing.meter-history`: one meter's counts, newest period first. */
export const billingMeterHistoryServed = serveValue(billingMeterHistory, {
  source: "db",
  reads: {
    tables: [_billingCounts],
    reason: "the value is the meter's rows of the table, one per period",
  },
  throttleMs: 1000,
  loader: async ({ meter }) => ({
    meter,
    counts: await db
      .select({
        periodKey: _billingCounts.periodKey,
        units: _billingCounts.units,
      })
      .from(_billingCounts)
      .where(eq(_billingCounts.meter, meter))
      .orderBy(desc(_billingCounts.periodKey))
      .limit(METER_HISTORY_PERIODS),
  }),
});
