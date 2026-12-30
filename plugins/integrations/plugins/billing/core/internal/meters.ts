import { z } from "zod";
import { UnreachableFailureSchema } from "@plugins/packages/plugins/unreachable/core";
import { MoneySchema, type Money } from "./money";
import { periodKey, PeriodSchema, type Period } from "./period";

// ── Declarations ─────────────────────────────────────────────────────────────
//
// A meter is declared once, as plain data, by the plugin of the service that
// draws from it. Four kinds (`plan`, `balance`, `quota`, `spend`), each read
// one of two ways (`source`): `counted` — equin counts its own calls, through
// the service's metered client (`by: "client"`) or in a ledger of its own an
// adapter reads (`by: "adapter"`); `live` — a reader asks the provider. There is
// no third way: a value only a person could type is not a meter (user decision
// 2026-12-30), so a plan or credit nothing reads has no row.

/** The kinds of meter. */
export const METER_KINDS = ["plan", "balance", "quota", "spend"] as const;
export type MeterKind = (typeof METER_KINDS)[number];

/** How a meter's value is known. */
export const METER_SOURCES = ["counted", "live"] as const;
export type MeterSource = (typeof METER_SOURCES)[number];

/**
 * What a counted quota does once it is spent. Required, no default: every
 * quota answers it.
 * - `block`: the call that would pass the limit is refused (typed, never
 *   sent) until the period starts over.
 * - `allow-overage`: it goes through, and the first unit past the limit files
 *   a critical report — a paid overage the user chose to allow.
 * - `overage-budget`: past the limit a call is billed, and goes through while
 *   the month's billed cost stays within a budget the user set
 *   ({@link QuotaOverageSchema}); the call that would pass it is refused
 *   (typed, never sent) until the period starts over.
 */
export const ON_LIMIT = ["block", "allow-overage", "overage-budget"] as const;
export type OnLimit = (typeof ON_LIMIT)[number];

/**
 * What a unit past an `overage-budget` quota costs, and the spend meter of
 * the same service its cost adds up on. Quotas naming one meter share its
 * budget. The price is the provider's own, in the currency it bills: never
 * converted here.
 */
export const QuotaOverageSchema = z.object({
  /** The key of the service's cost meter (`adaptedSpend`) the cost is counted on. */
  meter: z.string().min(1),
  perThousand: MoneySchema,
});
export type QuotaOverage = z.infer<typeof QuotaOverageSchema>;

/** What `units` past the limit cost, rounded up to the micro (the count errs high). */
export function overageCost(overage: QuotaOverage, units: number): Money {
  return {
    micros: Math.ceil((units * overage.perThousand.micros) / 1000),
    currency: overage.perThousand.currency,
  };
}

/** What a meter is called on the page ("Emails this month"). */
const LabelSchema = z.string().trim().min(1);

/**
 * Where a counted quota warns, when its owner acts there: `units` (below the
 * limit) and `why` — what happens from that count on, in words ("callers step
 * down to cheaper calls"). The owner reads the same value to act, so the
 * warning and the action cannot sit at different counts. Without it a quota
 * warns at ⌈`WARN_FRACTION`⌉ of its limit (`quotaWarnLine`).
 */
export const QuotaWarnAtSchema = z.object({
  units: z.number().int().positive(),
  why: z.string().trim().min(1),
});
export type QuotaWarnAt = z.infer<typeof QuotaWarnAtSchema>;

/** A counted quota: `limit` `unit`s per `period`, counted by the metered client. */
export const CountedQuotaDeclSchema = z.object({
  kind: z.literal("quota"),
  source: z.literal("counted"),
  by: z.literal("client"),
  label: LabelSchema,
  unit: z.string().min(1),
  limit: z.number().int().positive(),
  period: PeriodSchema,
  onLimit: z.enum(ON_LIMIT),
  warnAt: QuotaWarnAtSchema.optional(),
  /** Present exactly on an `overage-budget` quota (`quota` takes them together). */
  overage: QuotaOverageSchema.optional(),
});
export type CountedQuotaDecl = z.infer<typeof CountedQuotaDeclSchema>;

/**
 * A rate limit: at most `limit` `unit`s in any `windowSeconds`, `per` what
 * (one Google account, the Cloud project) — a provider's short-window limit,
 * which nothing spends for good: the window slides. Counted by the service's
 * own pacer over the shared sliding window (`createRateWindow`); what is kept
 * is each day's busiest window (`period`, a UTC day), so the page shows how
 * close the day came to the limit. Nothing refuses a call at it through
 * billing — the pacer holds calls until the window has room, and a call the
 * provider refuses anyway files `billing-refused`.
 */
export const RateMeterDeclSchema = z.object({
  kind: z.literal("quota"),
  source: z.literal("counted"),
  by: z.literal("window"),
  label: LabelSchema,
  unit: z.string().min(1),
  limit: z.number().int().positive(),
  windowSeconds: z.number().int().positive(),
  /** What one window is per, in words ("per Google account"). */
  per: z.string().trim().min(1),
  /** The period a peak is kept for: each UTC day. */
  period: PeriodSchema,
});
export type RateMeterDecl = z.infer<typeof RateMeterDeclSchema>;

/** The period a rate meter keeps its busiest window for. */
const RATE_PEAK_PERIOD: Period = { kind: "day", zone: "UTC" };

/** What an adapter meter's own ledger is, in words, shown beside it. */
const LedgerSchema = z.string().trim().min(1);

/**
 * A quota equin counts in a ledger of its own, read by the owning plugin's
 * adapter (`BillingAdapter`): the count AND the limit come from it, so
 * neither is declared here.
 * Nothing refuses a call at the limit through billing — the owner steps down
 * itself (Maps' `budgetRung`).
 */
export const AdaptedQuotaDeclSchema = z.object({
  kind: z.literal("quota"),
  source: z.literal("counted"),
  by: z.literal("adapter"),
  label: LabelSchema,
  unit: z.string().min(1),
  period: PeriodSchema,
  ledger: LedgerSchema,
});
export type AdaptedQuotaDecl = z.infer<typeof AdaptedQuotaDeclSchema>;

/**
 * Spend equin prices from a ledger of its own (Claude Code's tokens at API
 * prices), read by the owning plugin's adapter. `billed: false` is spend a
 * plan already pays for — what it would cost, never added to what is paid.
 */
export const AdaptedSpendDeclSchema = z.object({
  kind: z.literal("spend"),
  source: z.literal("counted"),
  by: z.literal("adapter"),
  label: LabelSchema,
  period: PeriodSchema,
  ledger: LedgerSchema,
  billed: z.boolean(),
});
export type AdaptedSpendDecl = z.infer<typeof AdaptedSpendDeclSchema>;

/** A meter an adapter reads from its owner's ledger. */
export type AdaptedMeterDecl = AdaptedQuotaDecl | AdaptedSpendDecl;

/** The shortest gap between two reads of a live meter: the refresh job runs hourly. */
export const LIVE_MIN_EVERY_MINUTES = 60;

const LiveBase = {
  source: z.literal("live"),
  label: LabelSchema,
  everyMinutes: z.number().int().min(LIVE_MIN_EVERY_MINUTES),
  cadence: z.string().trim().min(1),
};

/**
 * A meter a reader asks the provider for (`BillingReader`, contributed by the
 * plugin owning the credential): a balance, a usage, a cost report. Read every
 * `everyMinutes` by the hourly `billing.refresh` job (providers have no usage
 * webhooks), and on demand (Refresh now). `cadence` says why that often.
 *
 * Each kind carries what its edge needs, since a live value changes with no
 * one watching:
 * - a balance, `lowBelow` — the amount left at which it warns (at zero it is
 *   at its limit). A balance topped up at will has no total (Runware), so
 *   without a floor it could run down to nothing with no report;
 * - a spend, the `period` it adds up over (this UTC month): its level
 *   reports are keyed per period, so next month's crossing files anew.
 */
export const LiveMeterDeclSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("balance"), ...LiveBase, lowBelow: MoneySchema }),
  z.object({ kind: z.literal("spend"), ...LiveBase, period: PeriodSchema }),
  z.object({ kind: z.literal("plan"), ...LiveBase }),
  z.object({ kind: z.literal("quota"), ...LiveBase }),
]);
export type LiveMeterDecl = z.infer<typeof LiveMeterDeclSchema>;

/** A meter's declaration, by how it is read. Live meters come with their readers. */
export const MeterDeclSchema = z.union([
  CountedQuotaDeclSchema,
  RateMeterDeclSchema,
  AdaptedQuotaDeclSchema,
  AdaptedSpendDeclSchema,
  LiveMeterDeclSchema,
]);
export type MeterDecl = z.infer<typeof MeterDeclSchema>;

/**
 * A quota equin counts itself: `limit` `unit`s per `period`. `onLimit` is
 * required — what a call past the limit does. `warnAt` is the line its owner
 * acts at, when it has one (below the limit); else it warns at
 * ⌈`WARN_FRACTION`⌉ of the limit. An `overage-budget` quota says what a unit
 * past the limit costs and which spend meter it adds up on; the budget itself
 * is the service's `overageBudget`, read at each such call.
 */
export function quota(
  spec: {
    label: string;
    unit: string;
    limit: number;
    period: Period;
    warnAt?: QuotaWarnAt;
  } & (
    | { onLimit: Exclude<OnLimit, "overage-budget">; overage?: undefined }
    | { onLimit: "overage-budget"; overage: QuotaOverage }
  ),
): CountedQuotaDecl {
  if (!Number.isSafeInteger(spec.limit) || spec.limit <= 0)
    throw new Error(
      `quota: limit must be a positive whole number of ${spec.unit}, got ${spec.limit}`,
    );
  if (
    spec.warnAt !== undefined &&
    (!Number.isSafeInteger(spec.warnAt.units) ||
      spec.warnAt.units <= 0 ||
      spec.warnAt.units >= spec.limit)
  )
    throw new Error(
      `quota: warnAt must be a positive whole number of ${spec.unit} below the limit (${spec.limit}), got ${spec.warnAt.units}`,
    );
  // A zone Intl does not know throws here, where it is declared — not at the
  // first paid call.
  periodKey(spec.period, new Date(0));
  return {
    kind: "quota",
    source: "counted",
    by: "client",
    label: LabelSchema.parse(spec.label),
    unit: spec.unit,
    limit: spec.limit,
    period: spec.period,
    onLimit: spec.onLimit,
    ...(spec.warnAt === undefined
      ? {}
      : { warnAt: QuotaWarnAtSchema.parse(spec.warnAt) }),
    ...(spec.overage === undefined
      ? {}
      : { overage: QuotaOverageSchema.parse(spec.overage) }),
  };
}

/**
 * A rate limit equin paces itself under: at most `limit` `unit`s in any
 * `windowSeconds`, `per` what. Its client charges it through
 * `service.rate("<meter>")`; the page shows each day's busiest window.
 */
export function rate(spec: {
  label: string;
  unit: string;
  limit: number;
  windowSeconds: number;
  per: string;
}): RateMeterDecl {
  for (const [what, n] of [
    ["limit", spec.limit],
    ["windowSeconds", spec.windowSeconds],
  ] as const)
    if (!Number.isSafeInteger(n) || n <= 0)
      throw new Error(
        `rate: ${what} must be a positive whole number, got ${n}`,
      );
  return RateMeterDeclSchema.parse({
    ...spec,
    kind: "quota",
    source: "counted",
    by: "window",
    period: RATE_PEAK_PERIOD,
  });
}

/**
 * What a service's `cost` meters may be: money — a plan, a balance, a spend.
 * Its `limits` are the caps it calls under — quotas and rate limits — so a
 * service that costs nothing still answers what limits it.
 */
export const COST_KINDS = ["plan", "balance", "spend"] as const;
export type CostKind = (typeof COST_KINDS)[number];
/** The kinds a service's `limits` meters may be. */
export const LIMIT_KINDS = ["quota"] as const;
export type LimitKind = (typeof LIMIT_KINDS)[number];

/** A meter of money: what a service's `cost` declares. */
export type CostMeterDecl = MeterDecl & { kind: CostKind };
/** A cap a service calls under: what a service's `limits` declares. */
export type LimitMeterDecl = MeterDecl & { kind: LimitKind };

/** What {@link live} takes: a live declaration of its kind, less its source. */
export type LiveSpec = LiveMeterDecl extends infer D
  ? D extends LiveMeterDecl
    ? Omit<D, "source">
    : never
  : never;

/**
 * A meter of `kind` a reader asks the provider for, every `everyMinutes` (at
 * least hourly — the refresh job's beat) — `cadence` says why that often. A
 * balance declares its `lowBelow` floor, a spend its `period`.
 */
export function live<K extends MeterKind>(
  // Not a bare type parameter: an object literal keeps its excess-property
  // check, so a floor on a plan does not compile.
  spec: LiveSpec & { kind: K },
): Extract<LiveMeterDecl, { kind: K }> {
  const decl = LiveMeterDeclSchema.parse({ ...spec, source: "live" });
  if (decl.kind === "spend") periodKey(decl.period, new Date(0));
  return decl as Extract<LiveMeterDecl, { kind: K }>;
}

/**
 * A quota counted in the owner's own ledger, its count and limit read by the
 * owner's adapter (`defineBillingAdapter`).
 */
export function adaptedQuota(spec: {
  label: string;
  unit: string;
  period: Period;
  ledger: string;
}): AdaptedQuotaDecl {
  periodKey(spec.period, new Date(0));
  return AdaptedQuotaDeclSchema.parse({
    ...spec,
    kind: "quota",
    source: "counted",
    by: "adapter",
  });
}

/** Spend priced from the owner's own ledger, read by its adapter. */
export function adaptedSpend(spec: {
  label: string;
  period: Period;
  ledger: string;
  billed: boolean;
}): AdaptedSpendDecl {
  periodKey(spec.period, new Date(0));
  return AdaptedSpendDeclSchema.parse({
    ...spec,
    kind: "spend",
    source: "counted",
    by: "adapter",
  });
}

// ── Readings ─────────────────────────────────────────────────────────────────

const Instant = z.string().datetime();

/** A quota's state: `used` of `limit` `unit`s until `resetsAt` (`null`: never resets). */
export const QuotaReadingSchema = z.object({
  kind: z.literal("quota"),
  used: z.number().int().nonnegative(),
  /**
   * `0` is a quota switched off — a budget the user set to nothing, so the
   * owner never calls it: it has no edge ({@link pressure} is `null`).
   */
  limit: z.number().int().nonnegative(),
  unit: z.string().trim().min(1),
  resetsAt: Instant.nullable(),
  /** Where `used` is headed by `resetsAt` at the current pace, when known. */
  forecastAtReset: z.number().nonnegative().nullable(),
});
export type QuotaReading = z.infer<typeof QuotaReadingSchema>;

/** How often a plan bills. */
export const PLAN_CYCLES = ["month", "year"] as const;
export type PlanCycle = (typeof PLAN_CYCLES)[number];

/** A subscription: its price per cycle, when it renews, and a limit it carries. */
export const PlanReadingSchema = z.object({
  kind: z.literal("plan"),
  price: MoneySchema,
  per: z.enum(PLAN_CYCLES),
  renewsAt: Instant.nullable(),
  /** A usage limit the plan carries (Claude Max's weekly limit). */
  extra: QuotaReadingSchema.nullable(),
});
export type PlanReading = z.infer<typeof PlanReadingSchema>;

/**
 * A prepaid credit: `left` of `total`, until it expires. `total` is `null` for
 * a balance topped up at will whose provider tells only what is left
 * (Runware): it has no edge to measure against.
 */
export const BalanceReadingSchema = z
  .object({
    kind: z.literal("balance"),
    left: MoneySchema,
    total: MoneySchema.nullable(),
    expiresAt: Instant.nullable(),
  })
  .refine((b) => b.total === null || b.left.currency === b.total.currency, {
    message: "a balance's left and total are in one currency",
  })
  .refine((b) => b.total === null || b.left.micros <= b.total.micros, {
    message: "a balance cannot have more left than its total",
  });
export type BalanceReading = z.infer<typeof BalanceReadingSchema>;

/** Pay-as-you-go spend this period, against an optional budget. */
export const SpendReadingSchema = z
  .object({
    kind: z.literal("spend"),
    amount: MoneySchema,
    budget: MoneySchema.nullable(),
  })
  .refine((s) => s.budget === null || s.budget.currency === s.amount.currency, {
    message: "a spend and its budget are in one currency",
  });
export type SpendReading = z.infer<typeof SpendReadingSchema>;

/** One meter's reading, of its kind. */
export const ReadingSchema = z.discriminatedUnion("kind", [
  PlanReadingSchema,
  BalanceReadingSchema,
  QuotaReadingSchema,
  SpendReadingSchema,
]);
export type Reading = z.infer<typeof ReadingSchema>;

/** Why a reader's read gave no reading: what a reader answers itself. */
export const READER_FAILURES = [
  "no-credential",
  "refused",
  "unparseable",
] as const;

/**
 * Why a read gave no reading: a reader's own answer, or `unreachable` — the
 * read never reached the provider (the reader threw an `UnreachableError`:
 * the machine offline, the provider's name not resolving). The billing
 * read job records that one; a reader never answers it.
 */
export const READ_FAILURES = [...READER_FAILURES, "unreachable"] as const;
export type ReadFailure = (typeof READ_FAILURES)[number];

/**
 * What one read of a meter answered. A failure is the meter's state
 * ("failed 2 h ago: 401"), never a zero reading. An `unreachable` one keeps
 * the failure's facts (`dial`): the health row reads it as caused by the
 * internet.
 */
const ReadingResultSchema = z.object({
  ok: z.literal(true),
  reading: ReadingSchema,
});
const ReaderFailureSchema = z.object({
  ok: z.literal(false),
  reason: z.enum(READER_FAILURES),
  detail: z.string(),
});

/** What a reader answers: a reading, or one of {@link READER_FAILURES}. */
export const ReaderResultSchema = z.union([
  ReadingResultSchema,
  ReaderFailureSchema,
]);
export type ReaderResult = z.infer<typeof ReaderResultSchema>;

export const ReadResultSchema = z.union([
  ReadingResultSchema,
  ReaderFailureSchema,
  z.object({
    ok: z.literal(false),
    reason: z.literal("unreachable"),
    detail: z.string(),
    dial: UnreachableFailureSchema,
  }),
]);
export type ReadResult = z.infer<typeof ReadResultSchema>;
