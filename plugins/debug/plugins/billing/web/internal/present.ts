import type { UnreachableFailure } from "@plugins/packages/plugins/unreachable/core";
import {
  formatMoney,
  METER_STATUSES,
  meterState,
  meterStatus,
  totalsByCurrency,
  type MeterKind,
  type MeterRow,
  type MeterSource,
  type MeterState,
  type MeterStatus,
  type Money,
  type ReadFailure,
  type Reading,
} from "@plugins/integrations/plugins/billing/core";
import type { StatusTone } from "@plugins/primitives/plugins/css/plugins/badge/core";
import type { DateFormatter } from "@plugins/fields/plugins/date/plugins/format/core";

/** One meter as the page shows it: its row, and where it stands at the page's clock. */
export interface BillingItem {
  row: MeterRow;
  state: MeterState;
  status: MeterStatus;
}

export function billingItems(
  rows: readonly MeterRow[],
  now: Date,
): BillingItem[] {
  return rows.map((row) => {
    const state = meterState(row, now);
    return { row, state, status: meterStatus(state) };
  });
}

/** Each kind's name, as the page's views and rows say it. */
export const KIND_LABEL: Record<MeterKind, string> = {
  plan: "Subscription",
  balance: "Credit",
  quota: "Free tier",
  spend: "Spend",
};

/** How a meter's value is known, in words. */
export const SOURCE_LABEL: Record<MeterSource, string> = {
  counted: "Counted by equin",
  live: "Live",
};

/** Where a meter's value comes from, in words: its own ledger for an adapter meter. */
export function sourceHint(item: BillingItem): string {
  const decl = item.row.meter;
  if (decl.source === "counted" && decl.by === "adapter")
    return `equin counts it itself: ${decl.ledger}.`;
  if (decl.source === "counted" && decl.by === "window")
    return `A rate limit: ${decl.limit.toLocaleString("en-US")} ${decl.unit} in any ${decl.windowSeconds} s, ${decl.per}. equin's own pacer holds calls under it; this is the day's busiest window.`;
  return SOURCE_HINT[decl.source];
}

export const SOURCE_HINT: Record<MeterSource, string> = {
  counted:
    "equin counts its own calls; the provider has no usage API for this.",
  live: "Read from the provider's own API, on a schedule and on Refresh now.",
};

/** A status's words and tone: the row's badge, the health row's state. */
export const STATUS_LABEL: Record<MeterStatus, string> = {
  limit: "At its limit",
  warn: "Near its limit",
  stale: "Out of date",
  failed: "Read failed",
  ok: "Fine",
  "not-set-up": "Not set up",
  pending: "Not read yet",
  off: "Not held",
};

export const STATUS_TONE: Record<MeterStatus, StatusTone> = {
  limit: "failed",
  warn: "attention",
  stale: "attention",
  failed: "attention",
  ok: "success",
  "not-set-up": "neutral",
  pending: "faint",
  off: "neutral",
};

/**
 * What one meter needing a look is, as a stable key: its id, its status, and
 * the period that status belongs to — a quota's (or a plan's carried limit's)
 * reset, when an old reading went out of date, a failed read's reason — so pace wobbling inside one period keeps
 * the same key, and a new period does not.
 */
export function conditionKey(item: BillingItem): string {
  return `${item.row.id}:${item.status}@${epochOf(item.state)}`;
}

function epochOf(state: MeterState): string {
  // A failed live read: its reason (a refused key, an unreadable answer), so
  // a different failure is a new condition — never its time, which moves
  // with every read.
  if (state.kind === "read-failed") return state.reason;
  if (state.kind !== "reading") return "";
  if (state.staleSince !== null) return state.staleSince;
  const r = state.reading;
  const quota = r.kind === "plan" ? r.extra : r.kind === "quota" ? r : null;
  return quota?.resetsAt ?? "";
}

/**
 * Whether a status asks for a look: anything but fine, not held, a live
 * meter whose first read is still queued (nothing the user can do yet), or
 * one equin is not set up for (a checkout without that key is not in trouble:
 * the meter offers to set it up, or to mark it unused).
 */
export const needsLook = (status: MeterStatus): boolean =>
  status !== "ok" &&
  status !== "off" &&
  status !== "pending" &&
  status !== "not-set-up";

/** Why a live read gave no reading, in words (the read's own detail follows it). */
export const FAILURE_LABEL: Record<ReadFailure, string> = {
  "no-credential": "No credential",
  refused: "Refused",
  unparseable: "Unreadable answer",
  unreachable: "Couldn't reach the provider",
};

/** A live meter's read interval in words: `every 60 min`, `every 6 h`. */
export function everyText(minutes: number): string {
  return minutes % 60 === 0 && minutes >= 120
    ? `every ${minutes / 60} h`
    : `every ${minutes} min`;
}

/** The meter bar's tone for a status. */
export function meterTone(
  status: MeterStatus,
): "default" | "warning" | "destructive" {
  return status === "limit"
    ? "destructive"
    : status === "warn"
      ? "warning"
      : "default";
}

export const num = (n: number): string =>
  n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Several amounts in their own currencies: `€31.10 · $428.50`, never converted. */
export function formatTotals(amounts: readonly Money[]): string | null {
  const totals = totalsByCurrency(amounts);
  return totals.length === 0 ? null : totals.map(formatMoney).join(" · ");
}

/** A date the way the page writes when something resets, renews or expires. */
export function formatDay(
  dates: DateFormatter,
  iso: string,
  now: Date,
): string {
  const d = new Date(iso);
  // Within a day and a half, the hour matters (a daily quota's reset).
  const soon = Math.abs(d.getTime() - now.getTime()) < 36 * 3600 * 1000;
  return soon ? dates.dateTime(d, { now }) : dates.date(d, { now });
}

/** The reading in one line, for search and the row's plain value. */
export function readingText(reading: Reading): string {
  switch (reading.kind) {
    case "quota":
      return `${num(reading.used)} / ${num(reading.limit)} ${reading.unit}`;
    case "plan":
      return `${formatMoney(reading.price)} / ${reading.per}`;
    case "balance":
      return reading.total === null
        ? `${formatMoney(reading.left)} left`
        : `${formatMoney(reading.left)} left of ${formatMoney(reading.total)}`;
    case "spend":
      return reading.budget === null
        ? formatMoney(reading.amount)
        : `${formatMoney(reading.amount)} of ${formatMoney(reading.budget)}`;
    default:
      return reading satisfies never;
  }
}

/** When the reading next changes by itself: resets, renews, expires — or `null`. */
export function readingWhen(
  reading: Reading,
): { verb: string; at: string } | null {
  switch (reading.kind) {
    case "quota":
      return reading.resetsAt === null
        ? null
        : { verb: "Resets", at: reading.resetsAt };
    case "plan":
      return reading.renewsAt === null
        ? null
        : { verb: "Renews", at: reading.renewsAt };
    case "balance":
      return reading.expiresAt === null
        ? null
        : { verb: "Expires", at: reading.expiresAt };
    case "spend":
      return null;
    default:
      return reading satisfies never;
  }
}

/** Whether a meter's spend is paid as it goes — not one a plan already covers. */
export function isBilled(item: BillingItem): boolean {
  const decl = item.row.meter;
  return !(
    decl.source === "counted" &&
    decl.by === "adapter" &&
    decl.kind === "spend" &&
    !decl.billed
  );
}

/** A plan's price per month (a yearly plan's twelfth), for the subscriptions total. */
export function monthlyPrice(price: Money, per: "month" | "year"): Money {
  return per === "month"
    ? price
    : { currency: price.currency, micros: Math.round(price.micros / 12) };
}

/** The strip above the list: what the whole set adds up to, per currency. */
export interface BillingSummary {
  /** Subscriptions per month, `null` when none has a value. */
  subscriptions: string | null;
  /** The plan renewing next. */
  nextRenewal: { label: string; at: string } | null;
  credits: string | null;
  creditCount: number;
  spend: string | null;
  /** Items needing a look, worst first. */
  attention: BillingItem[];
}

/** Worst first, as billing's core orders them. */
const STATUS_RANK = Object.fromEntries(
  METER_STATUSES.map((s, i) => [s, i]),
) as Record<MeterStatus, number>;

/** The worst status of a set (`ok` for none). */
export function worstStatus(items: readonly BillingItem[]): MeterStatus {
  return items.reduce<MeterStatus>(
    (w, i) => (STATUS_RANK[i.status] < STATUS_RANK[w] ? i.status : w),
    "ok",
  );
}

export function summarize(
  items: readonly BillingItem[],
  now: Date,
): BillingSummary {
  // Only a current reading counts in a total: a live meter whose read failed
  // adds nothing, even with an older reading — that value may no longer hold,
  // and the meter already shows under Need a look.
  const readings = items.flatMap((i) =>
    i.state.kind === "reading" ? [{ item: i, reading: i.state.reading }] : [],
  );
  const plans = readings.flatMap(({ item, reading }) =>
    reading.kind === "plan" ? [{ item, reading }] : [],
  );
  const credits = readings.flatMap(({ reading }) =>
    reading.kind === "balance" ? [reading.left] : [],
  );
  const next = plans
    // A renewal date already passed is from an old read, never the "next"
    // renewal.
    .filter(
      (p) =>
        p.reading.renewsAt !== null &&
        new Date(p.reading.renewsAt).getTime() > now.getTime(),
    )
    .sort((a, b) => a.reading.renewsAt!.localeCompare(b.reading.renewsAt!))[0];
  return {
    subscriptions: formatTotals(
      plans.map((p) => monthlyPrice(p.reading.price, p.reading.per)),
    ),
    nextRenewal:
      next === undefined
        ? null
        : { label: next.item.row.label, at: next.reading.renewsAt! },
    credits: formatTotals(credits),
    creditCount: credits.length,
    // Only what is billed: spend a plan already pays for (Claude Code at
    // API prices) is what it would cost, never pay-as-you-go.
    spend: formatTotals(
      readings.flatMap(({ item, reading }) =>
        reading.kind === "spend" && isBilled(item) ? [reading.amount] : [],
      ),
    ),
    attention: items
      .filter((i) => needsLook(i.status))
      .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status]),
  };
}

/**
 * The failure that explains every meter needing a look at once — each one's
 * read never reached its provider — as the newest of them (a row has one
 * time to fold by); `null` when one of them needs a look for a reason of
 * its own.
 */
export function newestDial(
  items: readonly BillingItem[],
): UnreachableFailure | null {
  let newest: UnreachableFailure | null = null;
  for (const { state } of items) {
    if (state.kind !== "read-failed" || state.dial === null) return null;
    if (newest === null || state.dial.at > newest.at) newest = state.dial;
  }
  return newest;
}
