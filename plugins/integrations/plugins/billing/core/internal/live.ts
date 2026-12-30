import type { UnreachableFailure } from "@plugins/packages/plugins/unreachable/core";
import { z } from "zod";
import { nullable } from "@plugins/fields/core";
import { jsonField } from "@plugins/fields/plugins/json/plugins/config/core";
import {
  enumTextField,
  textField,
} from "@plugins/fields/plugins/text/plugins/config/core";
import {
  liveCollection,
  liveValue,
  type LiveRowsCollection,
} from "@plugins/network/plugins/live/core";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import {
  METER_KINDS,
  METER_SOURCES,
  MeterDeclSchema,
  ReadingSchema,
  ReadResultSchema,
  type ReadFailure,
  type Reading,
} from "./meters";
import { MoneySchema } from "./money";
import {
  periodKey,
  periodResetsAt,
  periodStartsAt,
  type Period,
} from "./period";
import { meterLevel, type MeterLevel } from "./pressure";

/**
 * How many meters the catalogue may declare: the bound of `billing.meters`
 * (one row per declared meter). A handful per service, a few dozen services.
 */
export const METERS_MAX = 500;

const Instant = z.string().datetime();

/** A counted meter's latest count: `units` in the period `periodKey`. */
export const CountStateSchema = z.object({
  periodKey: z.string(),
  units: z.number().int().nonnegative(),
  updatedAt: Instant,
});
export type CountState = z.infer<typeof CountStateSchema>;

/**
 * What an adapter read from its owner's ledger for one meter, in the period
 * `periodKey` (the owner's latest — which period is current stays the
 * reader's clock, as for a counted meter): a quota's count and its limit (the
 * owner's, a config the user may edit), or a spend's amount. `at` is when the
 * ledger last moved, `null` when it never has.
 */
export const AdaptedStateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("quota"),
    periodKey: z.string(),
    used: z.number().int().nonnegative(),
    limit: z.number().int().nonnegative(),
    at: Instant.nullable(),
  }),
  z.object({
    kind: z.literal("spend"),
    periodKey: z.string(),
    amount: MoneySchema,
    /** What the owner caps it at (a budget the user set); absent: no cap. */
    budget: MoneySchema.optional(),
    at: Instant.nullable(),
  }),
]);
export type AdaptedState = z.infer<typeof AdaptedStateSchema>;

/**
 * A live meter's reads: the newest one (a reading or why there was none), and
 * the newest that gave a reading — what a failed read still shows, marked as
 * old. `null` arms: never read / never read successfully.
 */
export const LiveStateSchema = z.object({
  latest: z.object({ result: ReadResultSchema, at: Instant }),
  lastReading: z.object({ reading: ReadingSchema, at: Instant }).nullable(),
});
export type LiveState = z.infer<typeof LiveStateSchema>;

/**
 * `billing.meters`: every declared meter (the `ExternalService` catalogue)
 * with its latest state — a counted meter's newest count, a live meter's
 * newest read. One row per meter, bounded by {@link METERS_MAX}. The state is
 * what was stored, never "now": which period is current is the reader's clock
 * ({@link meterState}).
 */
export const billingMeters = liveCollection("billing.meters", {
  fields: {
    label: textField({ label: "Meter", primary: true }),
    service: textField({ label: "Service" }),
    provider: textField({ label: "Provider" }),
    account: textField({ label: "Account" }),
    kind: enumTextField(METER_KINDS, { label: "Kind" }),
    source: enumTextField(METER_SOURCES, { label: "Source" }),
  },
  carry: {
    fields: {
      /** `<service>.<meter>`: the meter's id everywhere (counts, reports). */
      id: textField(),
      /** The provider's own billing page. */
      consoleUrl: textField(),
      meter: jsonField({ schema: MeterDeclSchema }),
      counted: nullable(jsonField({ schema: CountStateSchema })),
      /** When the user marked a live meter "I don't use this" (an ISO instant), or `null`. */
      notHeldSince: nullable(textField()),
      adapted: nullable(jsonField({ schema: AdaptedStateSchema })),
      live: nullable(jsonField({ schema: LiveStateSchema })),
    },
  },
  id: "id",
  all: { orderBy: [["label", "asc"]], max: METERS_MAX },
});

/** One meter as `billing.meters` lists it. */
export type MeterRow =
  typeof billingMeters extends LiveRowsCollection<infer R> ? R : never;

/** How many past periods a meter's history keeps. */
export const METER_HISTORY_PERIODS = 90;

/**
 * `billing.meter-history`: one meter's counts per period, newest first — for
 * the detail pane's chart.
 */
export const BillingMeterHistorySchema = z.object({
  meter: z.string(),
  counts: cappedList(
    z.object({ periodKey: z.string(), units: z.number().int().nonnegative() }),
    { max: METER_HISTORY_PERIODS },
  ),
});
export type BillingMeterHistory = z.infer<typeof BillingMeterHistorySchema>;

export const billingMeterHistory = liveValue("billing.meter-history", {
  schema: BillingMeterHistorySchema,
  params: { meter: z.string().min(1) },
});

/**
 * A meter's state at an instant, as a reader shows it: its reading, and when
 * what it says was last written (`null`: nothing yet this period) — with,
 * for a live reading, since when it has been out of date (two of its cadences
 * passed with no new read). A live meter not read yet is `not-read-yet`;
 * one whose newest read failed is `read-failed` — why, and the last reading
 * it had (shown as old), never a zero; one with no credential to read with is
 * `not-set-up`; one the user said they do not use is `not-held` (they marked
 * it on the page — the read is not even tried).
 */
export type MeterState =
  | {
      kind: "reading";
      reading: Reading;
      /** The reading's level against its meter's edge ({@link meterLevel}: a live balance's floor too). */
      level: MeterLevel;
      at: string | null;
      staleSince: string | null;
    }
  | { kind: "not-held"; at: string }
  | { kind: "not-read-yet" }
  /**
   * A live meter never read with a credential, whose newest read had none:
   * equin is not set up for it (no key, `gh` not signed in) — a fact about
   * this checkout, not a failure. `detail` says how to set it up. A meter
   * that read before and lost its credential is `read-failed` instead.
   */
  | { kind: "not-set-up"; detail: string; at: string }
  | {
      kind: "read-failed";
      reason: ReadFailure;
      detail: string;
      /** The read never reached the provider (`reason` `unreachable`): its facts. */
      dial: UnreachableFailure | null;
      at: string;
      last: { reading: Reading; at: string } | null;
    };

/** How many of its cadences a live reading holds before it reads out of date. */
export const LIVE_STALE_CADENCES = 2;

/** A quota's reading in the period `key` of `period`, at `now`. */
function quotaReading(
  period: Period,
  key: string,
  used: number,
  limit: number,
  unit: string,
  now: Date,
): Reading {
  const resetsAt = periodResetsAt(period, key);
  const startsAt = periodStartsAt(period, key);
  return {
    kind: "quota",
    used,
    limit,
    unit,
    resetsAt: resetsAt === null ? null : resetsAt.toISOString(),
    forecastAtReset:
      startsAt === null || resetsAt === null
        ? null
        : paceAtReset(used, startsAt, now, resetsAt),
  };
}

/**
 * A meter's state at `now`: a counted meter's use in the period `now` falls
 * in (zero once its stored count belongs to an earlier period — the meter
 * started over), a live meter's newest read.
 */
export function meterState(row: MeterRow, now: Date): MeterState {
  const state = unleveledState(row, now);
  return state.kind === "reading"
    ? { ...state, level: meterLevel(row.meter, state.reading) }
    : state;
}

/** A {@link MeterState} without a reading's level: what every source builds alike. */
type Unleveled =
  | Exclude<MeterState, { kind: "reading" }>
  | Omit<Extract<MeterState, { kind: "reading" }>, "level">;

function unleveledState(row: MeterRow, now: Date): Unleveled {
  const decl = row.meter;
  switch (decl.source) {
    case "counted": {
      const key = periodKey(decl.period, now);
      if (decl.by === "window") {
        // The stored count is the day's busiest window (a peak, not a sum).
        const current = row.counted !== null && row.counted.periodKey === key;
        const resetsAt = periodResetsAt(decl.period, key);
        return {
          kind: "reading",
          reading: {
            kind: "quota",
            used: current ? row.counted!.units : 0,
            limit: decl.limit,
            unit: decl.unit,
            resetsAt: resetsAt === null ? null : resetsAt.toISOString(),
            // A peak has no pace: the next window can be anything.
            forecastAtReset: null,
          },
          at: current ? row.counted!.updatedAt : null,
          staleSince: null,
        };
      }
      if (decl.by === "client") {
        const current = row.counted !== null && row.counted.periodKey === key;
        return {
          kind: "reading",
          reading: quotaReading(
            decl.period,
            key,
            current ? row.counted!.units : 0,
            decl.limit,
            decl.unit,
            now,
          ),
          at: current ? row.counted!.updatedAt : null,
          staleSince: null,
        };
      }
      const a = row.adapted;
      // The server reads every adapter meter's state (loadMeters throws on
      // one with no adapter), so a row without it is a broken contract.
      if (a === null || a.kind !== decl.kind)
        throw new Error(
          `[billing] ${row.id}: an adapter meter of kind ${decl.kind} came without its adapter's ${decl.kind} state`,
        );
      const current = a.periodKey === key;
      const at = current ? a.at : null;
      // Same kind (checked above): a quota's state for a quota meter.
      if (a.kind === "quota" && decl.kind === "quota")
        return {
          kind: "reading",
          reading: quotaReading(
            decl.period,
            key,
            current ? a.used : 0,
            a.limit,
            decl.unit,
            now,
          ),
          at,
          staleSince: null,
        };
      if (a.kind !== "spend") throw new Error("unreachable: kinds checked");
      return {
        kind: "reading",
        reading: {
          kind: "spend",
          amount: current
            ? a.amount
            : { micros: 0, currency: a.amount.currency },
          budget: a.budget ?? null,
        },
        at,
        staleSince: null,
      };
    }
    case "live": {
      // The user said they do not use it: nothing read is shown, nothing asked.
      if (row.notHeldSince !== null)
        return { kind: "not-held", at: row.notHeldSince };
      const l = row.live;
      if (l === null) return { kind: "not-read-yet" };
      const r = l.latest.result;
      if (r.ok) {
        // A read that threw stores nothing (a 5xx, a timeout: the job
        // retries — one that never reached the provider is stored
        // `unreachable`), so a reading older than two cadences no longer says
        // where the meter stands: it reads stale, never as current.
        const staleAt =
          Date.parse(l.latest.at) +
          LIVE_STALE_CADENCES * decl.everyMinutes * 60_000;
        return {
          kind: "reading",
          reading: r.reading,
          at: l.latest.at,
          staleSince:
            staleAt <= now.getTime() ? new Date(staleAt).toISOString() : null,
        };
      }
      // Never read with a credential: equin is not set up for it. One that
      // read before has lost its credential — a failure, its last reading kept.
      if (r.reason === "no-credential" && l.lastReading === null)
        return { kind: "not-set-up", detail: r.detail, at: l.latest.at };
      return {
        kind: "read-failed",
        reason: r.reason,
        detail: r.detail,
        dial: r.reason === "unreachable" ? r.dial : null,
        at: l.latest.at,
        last: l.lastReading,
      };
    }
    default:
      return decl satisfies never;
  }
}

/** How far into a period a pace says anything: before, one call would forecast a flood. */
const PACE_MIN_ELAPSED = 0.05;

/**
 * Where `used` lands at `resetsAt` if the period goes on at the pace it has
 * had since `startsAt` — a straight line, since a counted meter keeps one
 * count per period. `null` too early in the period to say.
 */
export function paceAtReset(
  used: number,
  startsAt: Date,
  now: Date,
  resetsAt: Date,
): number | null {
  const elapsed = now.getTime() - startsAt.getTime();
  const length = resetsAt.getTime() - startsAt.getTime();
  if (length <= 0 || elapsed / length < PACE_MIN_ELAPSED) return null;
  return Math.round((used * length) / Math.min(elapsed, length));
}

/**
 * Where a meter stands, for the page's tones and the health row: its
 * {@link meterLevel}; `stale` once a live reading is out of date — whatever
 * level it read, since an old reading no longer says where the meter stands —
 * so it reads as attention, never as fine; `failed` while a live meter's
 * newest read failed (a credential refused, an answer it cannot parse) — attention, since what
 * it last read may no longer hold; `not-set-up` for a live meter equin holds
 * no credential for — not attention: a checkout without the key is not
 * failing, and the page offers to set it up or mark it unused; `pending` for
 * a live meter not read yet (its first read is queued); `off` for one the
 * user does not hold.
 */
export type MeterStatus =
  MeterLevel | "stale" | "failed" | "not-set-up" | "pending" | "off";

/** The statuses, worst first. */
export const METER_STATUSES = [
  "limit",
  "warn",
  "stale",
  "failed",
  "ok",
  "not-set-up",
  "pending",
  "off",
] as const satisfies readonly MeterStatus[];

export function meterStatus(state: MeterState): MeterStatus {
  switch (state.kind) {
    case "not-held":
      return "off";
    case "not-read-yet":
      return "pending";
    case "read-failed":
      return "failed";
    case "not-set-up":
      return "not-set-up";
    case "reading":
      return state.staleSince !== null ? "stale" : state.level;
    default:
      return state satisfies never;
  }
}
