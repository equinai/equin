import { z } from "zod";
import type { ServerReport } from "@plugins/framework/plugins/server-core/core";
import { ReportKind, type ReportRow } from "@plugins/reports/server";
import { periodKey, day } from "../../core";
import type { ServiceEntry } from "./service";

/**
 * A provider refused a call for rate or quota (a 429, a 403 naming a rate or
 * quota limit) — whatever the service declares. The safety net under the
 * declared limits: the next limit nobody declared shows up here the first
 * day it is hit.
 */
export const BILLING_REFUSED_REPORT_KIND = "billing-refused";

/**
 * The words a provider's 403 body uses when it refuses for rate or quota,
 * not for permission: Google's `rateLimitExceeded` / `userRateLimitExceeded`
 * / `quotaExceeded` / `dailyLimitExceeded` / `RESOURCE_EXHAUSTED` ("User rate
 * limit exceeded"), GitHub's "API rate limit exceeded" / "secondary rate
 * limit". A 429 is a refusal whatever its body says.
 */
const RATE_OR_QUOTA =
  /\brate[ _-]?limit|\bquota[ _-]?exceeded|exceeded.{0,40}quota|RateLimitExceeded|dailyLimitExceeded|RESOURCE_EXHAUSTED|too many requests/i;

/** How much of a refusal's body the report keeps: enough to name the limit. */
const DETAIL_MAX = 300;

/**
 * Whether `response` is its provider refusing for rate or quota, and its
 * body's first words when it is. A 403's body is read from a clone, so the
 * caller still reads the response whole.
 */
export async function refusalOf(
  response: Response,
): Promise<{ status: number; detail: string } | null> {
  if (response.status !== 429 && response.status !== 403) return null;
  const text = await response.clone().text();
  if (response.status === 403 && !RATE_OR_QUOTA.test(text)) return null;
  return {
    status: response.status,
    detail: text.replace(/\s+/g, " ").trim().slice(0, DETAIL_MAX),
  };
}

const RefusedSchema = z.object({
  /**
   * The declared service refused, or `null` on a row filed before the egress
   * audit refused undeclared hosts (2026-12-21): a raw call to a host no
   * service declares is never sent now, so nothing new files one.
   */
  service: z.string().nullable(),
  /** The UTC day it was refused on: one report per service (a host, on legacy rows) and day. */
  day: z.string(),
  status: z.number().int(),
  /** The refused request's host and path (no query: it may carry a key). */
  endpoint: z.string(),
  detail: z.string(),
  /**
   * What the service declares it calls under (its limit meters' labels, or
   * why it has none), or `null` on a legacy row for an undeclared host.
   */
  declared: z.string().nullable(),
  consoleUrl: z.string().nullable(),
  /**
   * Who sent it: `client` (the service's own client), or the module that
   * called `fetch` around every client — the egress audit saw it.
   */
  caller: z.string().default("client"),
});
type RefusedData = z.infer<typeof RefusedSchema>;

const UTC_DAY = day("UTC");

/** What the declared service says it calls under, in words. */
function declaredOf(service: ServiceEntry): string {
  return "none" in service.limits
    ? `no limits: ${service.limits.none}`
    : "uncounted" in service.limits
      ? `limits not counted: ${service.limits.uncounted}`
      : service.limits.meters.map((m) => service.meters[m]!.label).join("; ");
}

/**
 * The report one refused call files. `caller` is `client` for a call its
 * service's client sent, else the module the egress audit named.
 */
export function refusedReport(
  service: ServiceEntry,
  request: { method: string; url: string },
  refusal: { status: number; detail: string },
  now: Date,
  caller = "client",
): ServerReport {
  const url = new URL(request.url);
  const data: RefusedData = {
    service: service.id,
    day: periodKey(UTC_DAY, now),
    status: refusal.status,
    endpoint: `${request.method} ${url.host}${url.pathname}`,
    detail: refusal.detail.slice(0, DETAIL_MAX),
    declared: declaredOf(service),
    consoleUrl: service.consoleUrl,
    caller,
  };
  return {
    kind: BILLING_REFUSED_REPORT_KIND,
    message: headline(data),
    data,
  };
}

/** The service refused, or the undeclared host. */
const subjectOf = (d: RefusedData): string =>
  d.service ?? d.endpoint.split(" ")[1]!.split("/")[0]!.replace(/:\d+$/, "");

const headline = (d: RefusedData): string =>
  `${subjectOf(d)} was refused for rate or quota (${d.status}) on ${d.day}`;

function renderTask(row: ReportRow): { title: string; description: string } {
  const d = RefusedSchema.parse(row.data);
  return {
    title: `[billing] ${headline(d)}`,
    description: [
      d.service === null
        ? `A host no external service declares refused a call for rate or quota: \`${d.endpoint}\` answered ${d.status}.`
        : `The provider of the external service \`${d.service}\` refused a call for rate or quota: \`${d.endpoint}\` answered ${d.status}.`,
      "",
      "```",
      d.detail,
      "```",
      "",
      d.caller === "client"
        ? "- Sent through the service's client."
        : `- Sent by \`${d.caller}\` with a raw \`fetch\`, around every client (seen by the egress audit).`,
      ...(d.service === null
        ? [
            "- No service declares this host: declare it (`defineExternalService`, integrations/billing) with the limits it calls under.",
          ]
        : [
            `- What the service declares it calls under: ${d.declared}`,
            `- Provider console: ${d.consoleUrl}`,
          ]),
      "",
      "Find which limit it hit. One the service does not declare goes into its `limits` (a `rate(…)` or `quota(…)` meter its client counts — a raw caller moves onto the client first), so the next time it shows as pressure before it is a refusal. One it declares and still hit: find what spent it (a burst, a loop, a retry storm, another process on the same account) before raising anything.",
      "",
      `**Refusals that day:** ${row.count}`,
      `**First seen:** ${row.firstSeenAt.toISOString()}`,
      `**Last seen:** ${row.lastSeenAt.toISOString()}`,
    ].join("\n"),
  };
}

/** `billing-refused`: a provider refused a call for rate or quota. */
export const billingRefusedKind = ReportKind({
  kind: BILLING_REFUSED_REPORT_KIND,
  schema: RefusedSchema,
  fingerprint: (d: RefusedData) => `${subjectOf(d)}@${d.day}`,
  meta: {
    tag: "[billing]",
    notif: "A provider refused a call for rate or quota",
    variant: "warning",
    category: "error",
  },
  renderTask,
});
