import { z } from "zod";
import type { ServerReport } from "@plugins/framework/plugins/server-core/core";
import { ReportKind, type ReportRow } from "@plugins/reports/server";
import {
  formatMoney,
  MoneySchema,
  ON_LIMIT,
  periodResetsAt,
  quotaCrossings,
  type OnLimit,
} from "../../core";
import type { CountedMove, RefusedCharge } from "./count";
import type { ServiceEntry } from "./service";

/** A counted quota crossed its warn line or its limit, or spent its overage budget. */
export const BILLING_QUOTA_REPORT_KIND = "billing-quota";
/** A counted `allow-overage` or `overage-budget` quota went past its limit: calls are now billed. */
export const BILLING_OVERAGE_REPORT_KIND = "billing-overage";

const CrossingSchema = z.object({
  meter: z.string(),
  service: z.string(),
  crossing: z.enum(["warn", "limit", "overage", "budget"]),
  periodKey: z.string(),
  used: z.number().int(),
  limit: z.number().int(),
  unit: z.string(),
  resetsAt: z.string().nullable(),
  onLimit: z.enum(ON_LIMIT),
  consoleUrl: z.string(),
  /** A declared warn line's meaning (`warnAt.why`); absent: the default 80% line. Rows filed before it existed have none. */
  warnWhy: z.string().optional(),
  /** The overage budget a refused call would have passed (`budget` only). */
  budget: MoneySchema.optional(),
});
type CrossingData = z.infer<typeof CrossingSchema>;

/**
 * The reports one call's counts file: one per line an increment crossed
 * (`quotaCrossings`), at the increment that crossed it — so each line of each
 * meter files once per period, and the fingerprint (meter × period × line)
 * keeps a repeat on the same row.
 */
export function crossingReports(
  service: ServiceEntry,
  moves: readonly CountedMove[],
): ServerReport[] {
  return moves.flatMap((m) =>
    quotaCrossings(m.decl, m.before, m.after).map((crossing) => {
      const resetsAt = periodResetsAt(m.decl.period, m.periodKey);
      const data: CrossingData = {
        meter: m.meter,
        service: service.id,
        crossing,
        periodKey: m.periodKey,
        used: m.after,
        limit: m.decl.limit,
        unit: m.decl.unit,
        resetsAt: resetsAt === null ? null : resetsAt.toISOString(),
        onLimit: m.decl.onLimit,
        consoleUrl: service.consoleUrl,
        ...(m.decl.warnAt === undefined ? {} : { warnWhy: m.decl.warnAt.why }),
      };
      return {
        kind:
          crossing === "overage"
            ? BILLING_OVERAGE_REPORT_KIND
            : BILLING_QUOTA_REPORT_KIND,
        message: headline(data),
        data,
      };
    }),
  );
}

/**
 * The report a refused call files: the quota's `limit` line, on the same
 * fingerprint as its crossing — so a quota a multi-unit charge can no longer
 * take (refused before the count ever reached the limit line) is reported
 * too, and refusals after the crossing count on that one row. A call refused
 * by its quota's overage budget files the `budget` line instead: one row per
 * period, counting every refusal.
 */
export function refusalReport(
  service: ServiceEntry,
  r: RefusedCharge,
): ServerReport {
  const data: CrossingData = {
    meter: r.meter,
    service: service.id,
    crossing: r.budget === null ? "limit" : "budget",
    periodKey: r.periodKey,
    used: r.used,
    limit: r.decl.limit,
    unit: r.decl.unit,
    resetsAt: r.resetsAt,
    onLimit: r.decl.onLimit,
    consoleUrl: service.consoleUrl,
    ...(r.budget === null ? {} : { budget: r.budget }),
  };
  return { kind: BILLING_QUOTA_REPORT_KIND, message: headline(data), data };
}

function headline(d: CrossingData): string {
  const what: Record<CrossingData["crossing"], string> = {
    warn:
      d.warnWhy === undefined
        ? `is at ${d.used} of ${d.limit} ${d.unit}`
        : `is at ${d.used} of ${d.limit} ${d.unit}: ${d.warnWhy}`,
    limit:
      d.onLimit === "block"
        ? `is at ${d.used} of ${d.limit} ${d.unit}: calls past the limit are refused`
        : d.onLimit === "overage-budget"
          ? `used all ${d.limit} ${d.unit}: further calls go through only within the overage budget`
          : `used all ${d.limit} ${d.unit}: further calls are billed`,
    overage:
      d.onLimit === "overage-budget"
        ? `went past its ${d.limit} ${d.unit}: calls are now billed, up to the overage budget`
        : `went past its ${d.limit} ${d.unit}: calls are now billed`,
    budget: `has no overage budget left${d.budget === undefined ? "" : ` (${formatMoney(d.budget)})`}: calls are refused`,
  };
  return `${d.meter} ${what[d.crossing]} (${d.periodKey})`;
}

const AT_LIMIT: Record<OnLimit, string> = {
  block: "calls are refused (block)",
  "allow-overage": "calls go through and are billed (allow-overage)",
  "overage-budget":
    "calls are billed only within the overage budget, else refused (overage-budget)",
};

const fingerprint = (d: CrossingData): string =>
  `${d.meter}@${d.periodKey}:${d.crossing}`;

function renderTask(row: ReportRow): { title: string; description: string } {
  const d = CrossingSchema.parse(row.data);
  return {
    title: `[billing] ${headline(d)}`,
    description: [
      `The counted meter \`${d.meter}\` of the external service \`${d.service}\` ${headline(d).slice(d.meter.length + 1)}.`,
      "",
      `- Used: ${d.used} of ${d.limit} ${d.unit} in period ${d.periodKey}`,
      `- Starts over: ${d.resetsAt ?? "never"}`,
      `- At the limit: ${AT_LIMIT[d.onLimit]}`,
      `- Provider billing: ${d.consoleUrl}`,
      "",
      "Find out what drove the use (a loop, a burst of visitors, a job retrying) before raising the limit — the declared limit is the provider's free tier or the budget the user set.",
      "",
      `**Occurrences:** ${row.count}`,
      `**First seen:** ${row.firstSeenAt.toISOString()}`,
      `**Last seen:** ${row.lastSeenAt.toISOString()}`,
    ].join("\n"),
  };
}

/** `billing-quota`: a counted quota at its warn line or its limit. */
export const billingQuotaKind = ReportKind({
  kind: BILLING_QUOTA_REPORT_KIND,
  schema: CrossingSchema,
  fingerprint,
  meta: {
    tag: "[billing]",
    notif: "A service is near or at its quota",
    variant: "warning",
    category: "error",
  },
  renderTask,
});

/** `billing-overage`: a counted `allow-overage` or `overage-budget` quota past its limit. */
export const billingOverageKind = ReportKind({
  kind: BILLING_OVERAGE_REPORT_KIND,
  schema: CrossingSchema,
  fingerprint,
  meta: {
    tag: "[billing]",
    notif: "A service went past its free quota: calls are billed",
    variant: "error",
    category: "error",
  },
  renderTask,
});
