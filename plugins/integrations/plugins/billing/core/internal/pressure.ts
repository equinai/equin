import type { CountedQuotaDecl, MeterDecl, Reading } from "./meters";

// How close a meter is to its edge — one pure reading shared by the server
// (the reports a crossing files) and the browser (the page's tones), so the
// two can never disagree.

/** The share of a quota at which it warns, unless it declares its own line (`warnAt`). */
export const WARN_FRACTION = 0.8;

/**
 * The count at which a counted quota warns: its declared `warnAt` (the line
 * its owner acts at), else ⌈{@link WARN_FRACTION}⌉ of its limit. The one
 * reading of it — the level the page draws and the line a report files at.
 */
export function quotaWarnLine(
  decl: Pick<CountedQuotaDecl, "limit" | "warnAt">,
): number {
  return decl.warnAt?.units ?? Math.ceil(decl.limit * WARN_FRACTION);
}

/**
 * How used up a reading is, 0 = untouched, 1 = at its edge (past 1: over).
 * A quota's used / limit, a balance's spent share, a spend's share of its
 * budget, a plan's carried limit. `null` when the reading has no edge (a
 * spend with no budget, a plan with no limit, a credit of zero, a quota
 * switched off).
 */
export function pressure(reading: Reading): number | null {
  switch (reading.kind) {
    case "quota":
      // A quota switched off (limit 0) is never called: it has no edge.
      return reading.limit > 0 ? reading.used / reading.limit : null;
    case "balance":
      return reading.total !== null && reading.total.micros > 0
        ? 1 - reading.left.micros / reading.total.micros
        : null;
    case "spend":
      if (reading.budget === null) return null;
      if (reading.budget.micros > 0)
        return reading.amount.micros / reading.budget.micros;
      // A budget lowered to 0 after some was spent: spent whole.
      return reading.amount.micros > 0 ? 1 : null;
    case "plan":
      return reading.extra === null ? null : pressure(reading.extra);
    default:
      return reading satisfies never;
  }
}

/** Where a meter stands: fine, near its edge, or at it. */
export const METER_LEVELS = ["ok", "warn", "limit"] as const;
export type MeterLevel = (typeof METER_LEVELS)[number];

/**
 * A meter's level at `reading`: `limit` at or past its edge, `warn` from
 * {@link WARN_FRACTION} (a client quota: from {@link quotaWarnLine}, its
 * declared `warnAt` if any), else `ok` — read from what is used, never from a
 * quota's forecast: use comes in bursts (a few busy days of Place Photos put
 * a straight line past the cap on Dec 10 at 38% used, in a month that, like
 * the two before it, ended near 60%), so a forecast warned of a limit that
 * was not coming and held the health row amber all month. The forecast is
 * the page's dashed pace line only; a runaway still warns at the 80% line. A live balance is also judged against its declared
 * floor (`lowBelow`): `warn` once what is left is at or below it, `limit` at
 * nothing left — so a balance with no total (topped up at will) still has an
 * edge. The declaration is required: the floor is the meter's, not the
 * reading's. A rate meter (its day's busiest window) warns only at its
 * limit, and never reads `limit`: the window slides, nothing is spent.
 */
export function meterLevel(decl: MeterDecl, reading: Reading): MeterLevel {
  const p = pressure(reading);
  // A rate meter's reading is the day's busiest window: at the limit, calls
  // waited for the window to slide (the pacer holds them) — worth a look,
  // never "spent". A call the provider refused files its own report.
  if (decl.source === "counted" && decl.by === "window")
    return p !== null && p >= 1 ? "warn" : "ok";
  const floor = floorLevel(decl, reading);
  if ((p !== null && p >= 1) || floor === "limit") return "limit";
  if (floor === "warn") return "warn";
  // A client-counted quota warns at its warn line — a declared one is where
  // its owner acts, so the page and the owner agree.
  if (
    decl.source === "counted" &&
    decl.by === "client" &&
    reading.kind === "quota"
  )
    return reading.limit > 0 && reading.used >= quotaWarnLine(decl)
      ? "warn"
      : "ok";
  return p !== null && p >= WARN_FRACTION ? "warn" : "ok";
}

/** Where a balance stands against its meter's declared floor, if it declares one. */
function floorLevel(decl: MeterDecl, reading: Reading): MeterLevel {
  if (
    reading.kind !== "balance" ||
    decl.source !== "live" ||
    decl.kind !== "balance"
  )
    return "ok";
  const { left } = reading;
  if (left.currency !== decl.lowBelow.currency)
    throw new Error(
      `[billing] a ${left.currency} balance cannot be judged against a ${decl.lowBelow.currency} floor (${decl.label})`,
    );
  if (left.micros <= 0) return "limit";
  return left.micros <= decl.lowBelow.micros ? "warn" : "ok";
}

/**
 * The lines a counted quota can cross within one period, in count units:
 * `warn` at its warn line ({@link quotaWarnLine}), `limit` once it is all used,
 * `overage` at the first unit past it (never reached by a `block` quota).
 */
export const QUOTA_CROSSINGS = ["warn", "limit", "overage"] as const;
export type QuotaCrossing = (typeof QUOTA_CROSSINGS)[number];

type QuotaLines = Pick<CountedQuotaDecl, "limit" | "warnAt">;

function threshold(crossing: QuotaCrossing, quota: QuotaLines): number {
  switch (crossing) {
    case "warn":
      return quotaWarnLine(quota);
    case "limit":
      return quota.limit;
    case "overage":
      return quota.limit + 1;
    default:
      return crossing satisfies never;
  }
}

/**
 * The lines one increment crossed, going from `before` to `after` units: a
 * line `t` is crossed when `before < t ≤ after`. Counts only grow within a
 * period, so each line is crossed by exactly one increment per period — the
 * one that files its report.
 */
export function quotaCrossings(
  quota: QuotaLines,
  before: number,
  after: number,
): QuotaCrossing[] {
  return QUOTA_CROSSINGS.filter((c) => {
    const t = threshold(c, quota);
    return before < t && t <= after;
  });
}
