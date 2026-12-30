import { z } from "zod";
import type { ServerReport } from "@plugins/framework/plugins/server-core/core";
import { ReportKind, type ReportRow } from "@plugins/reports/server";
import { hostMatches } from "../../core";
import type { ServiceEntry } from "./service";

// What the egress audit decides about one outbound call, the two reports it
// files and the error it refuses a call with. Pure, so the audit (machine/)
// and its tests share it. The audit reported only from 2026-12-11 (user
// decision 2026-12-10: report first, block once the census is clean); its
// census was clean by 2026-12-21 (every egress report fixed), so it now
// refuses a call to an undeclared host and a paid service's host reached
// around its client (phase 3, task-1796948357-bkoda6). A raw call to a free
// declared host is still sent, and files egress-raw: the census for moving
// those callers onto their clients and then refusing them too
// (task-1797819360-akxy2z) — the same report-first order.

/** A host no declared service calls: an integration nobody accounted for. */
export const EGRESS_UNDECLARED_REPORT_KIND = "egress-undeclared-host";
/** A paid service's host reached around its metered client. */
export const EGRESS_BYPASS_REPORT_KIND = "egress-bypass";
/**
 * A free service's host reached around its client: still sent (report only,
 * the census before the audit refuses these too, task-1797819360-akxy2z).
 */
export const EGRESS_RAW_REPORT_KIND = "egress-raw";

/** What one outbound call is, to the audit. */
export type EgressVerdict =
  | { kind: "internal" }
  | { kind: "through-client" }
  | { kind: "free"; service: string }
  /** safeFetch reaching a free service's host for a URL that came from content: sent, never reported. */
  | { kind: "content"; service: string }
  | { kind: "bypass"; service: string }
  | { kind: "undeclared" };

/**
 * A host that is not a third party: this machine, a private address, an IP
 * literal (a dial safeFetch pinned to a user-given URL it already checked),
 * a `.localhost` / `.local` / `.internal` name, a single-label name.
 */
export function isInternalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "") return true;
  if (/\.(localhost|local|internal)$/.test(h)) return true;
  // A single-label name (`agent-browser`) resolves only through this machine's
  // own resolver (hosts file, a container network): never the public DNS.
  if (!h.includes(".") && !h.includes(":")) return true;
  return isIpLiteral(h);
}

/** Whether `host` is an IPv4 or IPv6 literal (brackets allowed). */
export function isIpLiteral(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":");
}

/**
 * The host a call is really for, to judge it by: its URL's host — or, for a
 * dial pinned to an IP literal that names its host in a `Host` header
 * (safeFetch's SSRF-guarded dials), that host when a declared service owns
 * it, so a declared service's host is judged there too (as content, when
 * safeFetch sent the call: see {@link judgeEgress}). A pinned dial to a host no service
 * declares stays judged by its IP (internal): those are user-given URLs
 * (bookmarks, mail images), not integrations, and stay out of the census.
 */
export function logicalHost(
  catalogue: readonly ServiceEntry[],
  urlHost: string,
  hostHeader: string | null,
): string {
  if (hostHeader === null || !isIpLiteral(urlHost)) return urlHost;
  const named = hostHeader
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
  return catalogue.some((s) => hostMatches(s.hosts, named)) ? named : urlHost;
}

/**
 * Judge one call to `host`, made inside the client scope of `inScope` (the
 * service whose client sends it) or outside every client (`null`).
 * `content`: safeFetch sent it, for a URL that came from content (an image
 * in a mail, a pasted link). Anyone's content may sit on a declared service's
 * host (GitHub, Discord and Google serve public images), so on a free one that
 * is no bypass. On a paid or metered one it stays a bypass, refused: a mistake
 * there costs money, and a broken image does not. A service only a page or
 * the installer calls (transport `browser` / `download`) answers for its hosts
 * here too, or safeFetch could spend equin's own Maps key unseen. A request a
 * rendered page made for itself (`page`) may reach a `browser` one: a venue's
 * page loads its map with the venue's key, and is incomplete without it.
 */
export function judgeEgress(
  catalogue: readonly ServiceEntry[],
  host: string,
  inScope: string | null,
  content: "url" | "page" | null,
): EgressVerdict {
  if (isInternalHost(host)) return { kind: "internal" };
  if (inScope !== null) {
    const own = catalogue.find((s) => s.id === inScope);
    // The client itself refuses a host it does not declare — a runtime-hosts
    // client by asking its plugin before every call.
    if (
      own !== undefined &&
      (own.runtimeHosts !== undefined || hostMatches(own.hosts, host))
    )
      return { kind: "through-client" };
  }
  const owner = catalogue.find(
    (s) =>
      (s.transport === "http" || content !== null) &&
      hostMatches(s.hosts, host),
  );
  if (owner === undefined) return { kind: "undeclared" };
  if (content === "page" && owner.transport === "browser")
    return { kind: "content", service: owner.id };
  // A call around the client is a bypass when the service has something to
  // count: money it costs, or a limit equin counts itself (by its client, its
  // pacer or an owner's ledger). A free service whose limits nobody counts
  // loses nothing to it yet: the audit records its refusals as it does a
  // client's, lets it through and files the egress-raw census (moving those
  // raw callers onto their clients, then refusing them too, is
  // task-1797819360-akxy2z).
  const counts =
    !("free" in owner.cost) ||
    Object.values(owner.meters).some((m) => m.source === "counted");
  if (counts) return { kind: "bypass", service: owner.id };
  return { kind: content !== null ? "content" : "free", service: owner.id };
}

/**
 * The module that made a call, from a stack taken inside the fetch wrapper:
 * the first frame outside `skip` (path fragments: the audit, safeFetch), as a repo path
 * (`plugins/…/x.ts`), or an npm package (`npm:octokit`) — the second half of
 * the reports' fingerprint, so each caller of a host is one row.
 */
export function callerOf(stack: string, skip: readonly string[]): string {
  for (const line of stack.split("\n").slice(1)) {
    const m = /\(?((?:\/|[A-Za-z]:\\)[^():]+):\d+:\d+\)?\s*$/.exec(line);
    if (m === null) continue;
    const file = m[1]!;
    if (skip.some((f) => file.includes(f))) continue;
    const npm = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file);
    if (npm !== null) return `npm:${npm[1]}`;
    const start = file.indexOf("/plugins/");
    return start === -1 ? file : file.slice(start + 1);
  }
  return "unknown";
}

/**
 * Why the egress audit refused a call before sending it: its host is one no
 * external service declares, or a paid service's host reached around that
 * service's client (its meters would never see the call). Thrown from
 * `fetch` itself, so the caller fails where it called; the census report is
 * filed beside it. Never a network failure: it carries no `code`, so
 * `unreachableCodeOf` reads it as a bug, never as the machine being offline.
 */
export class EgressRefusedError extends Error {
  override readonly name = "EgressRefusedError";
  constructor(
    readonly verdict: Extract<EgressVerdict, { kind: "undeclared" | "bypass" }>,
    readonly host: string,
    readonly caller: string,
  ) {
    super(
      verdict.kind === "undeclared"
        ? `egress refused: ${caller} called ${host}, which no external service declares. Declare it where its client lives (defineExternalService, integrations/billing) and send the call through the service's fetch.`
        : `egress refused: ${caller} called ${host}, a host of ${verdict.service}, around its metered client. Send the call through ${verdict.service}'s fetch (pass it where the code takes a fetch).`,
    );
  }
}

/** Whether the audit refuses a call it judged so: an undeclared host, or a bypass. */
export function egressRefuses(
  verdict: EgressVerdict,
): verdict is Extract<EgressVerdict, { kind: "undeclared" | "bypass" }> {
  return verdict.kind === "undeclared" || verdict.kind === "bypass";
}

const EgressSchema = z.object({
  host: z.string(),
  caller: z.string(),
  /** The service whose host was reached around its client (bypass and raw; null when undeclared). */
  service: z.string().nullable(),
  /** safeFetch sent it, for a URL that came from content (absent on older rows). */
  content: z.boolean().default(false),
});
type EgressData = z.infer<typeof EgressSchema>;

/** The report one judged call files, or `null` when it is fine. */
export function egressReport(
  verdict: EgressVerdict,
  host: string,
  caller: string,
  fromContent: boolean,
): ServerReport | null {
  switch (verdict.kind) {
    case "internal":
    case "through-client":
    case "content":
      return null;
    case "free":
      return {
        kind: EGRESS_RAW_REPORT_KIND,
        message: `${caller} calls ${host} (${verdict.service}) around its client`,
        data: {
          host,
          caller,
          service: verdict.service,
          content: fromContent,
        } satisfies EgressData,
      };
    case "undeclared":
      return {
        kind: EGRESS_UNDECLARED_REPORT_KIND,
        message: `${caller} calls ${host}, which no external service declares`,
        data: {
          host,
          caller,
          service: null,
          content: fromContent,
        } satisfies EgressData,
      };
    case "bypass":
      return {
        kind: EGRESS_BYPASS_REPORT_KIND,
        message: `${caller} calls ${host} (${verdict.service}) ${fromContent ? "for a URL from content" : "around its metered client"}`,
        data: {
          host,
          caller,
          service: verdict.service,
          content: fromContent,
        } satisfies EgressData,
      };
    default:
      return verdict satisfies never;
  }
}

function renderUndeclared(row: ReportRow): {
  title: string;
  description: string;
} {
  const d = EgressSchema.parse(row.data);
  return {
    title: `[egress] ${d.caller} calls undeclared host ${d.host}`,
    description: [
      `\`${d.caller}\` made an HTTP call to **${d.host}**, which no external service in the catalogue declares (integrations/billing).`,
      "",
      'Declare it where its client lives: `defineExternalService({ id, provider, account, hosts: [host], consoleUrl, cost, limits })` and list `ExternalService(handle)` in the plugin\'s contributions — `cost: { meters }` if it costs money, `{ free: "<why it costs nothing>" }` if not; `limits: { meters }` for the quotas and rate limits it calls under, `{ none: "<why>" }` if nothing limits it — then send its calls through the handle\'s `fetch`.',
      "",
      "The audit refused the call (it threw `EgressRefusedError` from `fetch`): whatever made it failed until the host is declared.",
      "",
      `**Occurrences:** ${row.count}`,
      `**First seen:** ${row.firstSeenAt.toISOString()}`,
    ].join("\n"),
  };
}

function renderBypass(row: ReportRow): { title: string; description: string } {
  const d = EgressSchema.parse(row.data);
  return {
    title: `[egress] ${d.caller} reaches ${d.service ?? d.host} ${d.content ? "for a URL from content" : "around its client"}`,
    description: [
      `\`${d.caller}\` called **${d.host}**, a host of the paid service \`${d.service}\`, without going through that service's client — so its meters would never see the call.`,
      "",
      d.content
        ? `It went through \`safeFetch\`, which is for URLs that come from content (an image in a mail, a pasted link). The audit refused it (safeFetch threw \`SsrfError\`). First find who chose the URL. If this code did, send it through the service handle's \`fetch\`. If content did (a sender's image on that host), the refusal is the intended answer and the caller shows it as a blocked URL; should such content have to load, narrow the hosts the service declares to those its client calls.`
        : `The audit refused the call (it threw \`EgressRefusedError\` from \`fetch\`). Send it through the service handle's \`fetch\` (pass the handle's \`fetch\` where the code takes a fetch function).`,
      "",
      `**Occurrences:** ${row.count}`,
      `**First seen:** ${row.firstSeenAt.toISOString()}`,
    ].join("\n"),
  };
}

function renderRaw(row: ReportRow): { title: string; description: string } {
  const d = EgressSchema.parse(row.data);
  return {
    title: `[egress] ${d.caller} calls ${d.service ?? d.host} around its client`,
    description: [
      `\`${d.caller}\` called **${d.host}**, a host of the free service \`${d.service}\`, with a raw \`fetch\` instead of that service's client.`,
      "",
      "The call was sent: nothing is counted for a free service today. But a refusal inside a 200 is never recorded for it, and a meter or limit added to the service later would never see the call. This report is the census before the audit refuses such calls too (task-1797819360-akxy2z).",
      "",
      `Send the call through the service handle's \`fetch\` (pass it where the code takes a fetch function; import the handle from the plugin that declares \`${d.service}\`, or ask that plugin for a function that makes the call).`,
      "",
      `**Occurrences:** ${row.count}`,
      `**First seen:** ${row.firstSeenAt.toISOString()}`,
    ].join("\n"),
  };
}

export const egressUndeclaredKind = ReportKind({
  kind: EGRESS_UNDECLARED_REPORT_KIND,
  schema: EgressSchema,
  fingerprint: (d: EgressData) => `${d.host}|${d.caller}`,
  meta: {
    tag: "[egress]",
    notif: "A call to a host no service declares",
    variant: "warning",
    category: "error",
  },
  renderTask: renderUndeclared,
});

export const egressBypassKind = ReportKind({
  kind: EGRESS_BYPASS_REPORT_KIND,
  schema: EgressSchema,
  // A sender picks the hosts of their content: one row per service, not one
  // per subdomain they name.
  fingerprint: (d: EgressData) =>
    d.content ? `${d.service}|${d.caller}|content` : `${d.host}|${d.caller}`,
  meta: {
    tag: "[egress]",
    notif: "A call to a paid service's host outside its client was refused",
    variant: "warning",
    category: "error",
  },
  renderTask: renderBypass,
});

export const egressRawKind = ReportKind({
  kind: EGRESS_RAW_REPORT_KIND,
  schema: EgressSchema,
  fingerprint: (d: EgressData) => `${d.host}|${d.caller}`,
  meta: {
    tag: "[egress]",
    notif: "A free service called around its client",
    variant: "warning",
    category: "error",
  },
  renderTask: renderRaw,
});
