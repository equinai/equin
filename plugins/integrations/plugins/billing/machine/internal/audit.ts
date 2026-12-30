import { AsyncLocalStorage } from "node:async_hooks";
import {
  reportServer,
  type ServerReport,
} from "@plugins/framework/plugins/server-core/core";
import {
  contentFetchOf,
  SsrfError,
  type ContentFetch,
} from "@plugins/infra/plugins/safe-fetch/server";
import { installServiceScope } from "../../server/internal/egress-scope";
import {
  callerOf,
  EgressRefusedError,
  egressRefuses,
  egressReport,
  isIpLiteral,
  judgeEgress,
  logicalHost,
} from "../../server/internal/egress";
import { refusalOf, refusedReport } from "../../server/internal/refusals";
import {
  ExternalService,
  type ServiceEntry,
} from "../../server/internal/service";

/** What stands between a caller and the audit: a caller is the first frame outside them. */
const PASS_THROUGH = [
  "billing/machine/internal/audit.ts",
  // A call safeFetch or browserFetch sends is their caller's.
  "infra/plugins/safe-fetch/",
];

/** The service whose client is sending, through every await of its request. */
const clientScope = new AsyncLocalStorage<string>();

let installed = false;

/** The URL of a fetch's first argument, or `null` for one that is not absolute. */
function urlOf(input: unknown): URL | null {
  const href =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input instanceof Request
          ? input.url
          : null;
  if (href === null || !URL.canParse(href)) return null;
  return new URL(href);
}

/** What the audited fetch runs on: the catalogue, the client scope, the reports, the clock. */
export interface AuditDeps {
  catalogue: readonly ServiceEntry[];
  /** The service whose client is sending this call, or `null` outside every client. */
  inScope: () => string | null;
  /** safeFetch's mark on a request it sends for a URL from content, or `null`. */
  contentOf: (init: RequestInit | undefined) => ContentFetch | null;
  report: (report: ServerReport) => void;
  now: () => Date;
}

/** The `Host` header a call carries, or `null`. */
function hostHeaderOf(
  input: unknown,
  init: RequestInit | undefined,
): string | null {
  if (init?.headers !== undefined) return new Headers(init.headers).get("host");
  return input instanceof Request ? input.headers.get("host") : null;
}

/** `url` addressed to `host` (a pinned dial named by its logical host), for the report's endpoint. */
function urlWithHost(url: URL, host: string): string {
  if (url.hostname === host) return url.href;
  const named = new URL(url.href);
  named.hostname = host;
  named.port = "";
  return named.href;
}

/** The method of a fetch's arguments, as the request will send it. */
function methodOf(input: unknown, init: RequestInit | undefined): string {
  return (
    init?.method ?? (input instanceof Request ? input.method : "GET")
  ).toUpperCase();
}

/**
 * `original` wrapped so every outbound call is judged against the catalogue.
 * A call to a host no service declares, or to a paid service's host around
 * its client, is refused: its census report is filed (once per verdict, host
 * and caller in this wrapper) and `EgressRefusedError` is thrown, nothing
 * sent. A raw call to a free declared host goes through, files the
 * `egress-raw` census (once per host and caller) and has its provider refusal
 * recorded: a 429, or a 403 naming a rate or quota limit, files
 * `billing-refused` for the host's service. A call through a client is not
 * read here: its client records its refusal, so each refusal is filed once.
 * A call safeFetch sends is for a URL that came from content: to a free host
 * it goes through, unrecorded; to a paid or metered one it is refused as
 * an `SsrfError`. Its caller is whoever called safeFetch.
 */
export function createAuditedFetch(
  original: typeof fetch,
  deps: AuditDeps,
): (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
) => ReturnType<typeof fetch> {
  const seen = new Set<string>();
  return async (input, init) => {
    const url = urlOf(input);
    // Bun's `unix` option dials a socket on this machine: the URL's host is
    // only a label (`http://agent-browser`), nothing leaves the machine.
    const viaSocket =
      typeof (init as { unix?: unknown } | undefined)?.unix === "string";
    if (
      viaSocket ||
      url === null ||
      (url.protocol !== "https:" && url.protocol !== "http:")
    )
      return original(input, init);
    const content = deps.contentOf(init);
    const host = logicalHost(
      deps.catalogue,
      url.hostname,
      // Only a pinned dial's Host header can name another host.
      isIpLiteral(url.hostname) ? hostHeaderOf(input, init) : null,
    );
    const verdict = judgeEgress(
      deps.catalogue,
      host,
      deps.inScope(),
      content?.by ?? null,
    );
    // Content on a free host is nobody's bypass, and a rate refusal it meets is
    // about whoever hosts that content, not about a limit equin calls under.
    if (
      verdict.kind === "internal" ||
      verdict.kind === "through-client" ||
      verdict.kind === "content"
    )
      return original(input, init);
    // The stack is only readable now, before the first await; it is read
    // into a caller only when a report needs one. safeFetch awaits a DNS
    // lookup before it calls fetch, so it brings the one it took on entry.
    const at = content?.askedAt ?? new Error();
    let caller: string | null = null;
    const callerNow = (): string =>
      (caller ??= callerOf(at.stack ?? "", PASS_THROUGH));
    // The census report is filed once per verdict, host and caller in this
    // process: egress-undeclared-host / egress-bypass for a refused call,
    // egress-raw for a raw call to a free host (still sent).
    // For content, once per service: a sender picks the subdomains.
    const subject =
      content !== null && verdict.kind === "bypass" ? verdict.service : host;
    const key = `${verdict.kind}|${subject}|${content !== null}|${callerNow()}`;
    if (!seen.has(key)) {
      seen.add(key);
      const report = egressReport(verdict, host, callerNow(), content !== null);
      if (report !== null) deps.report(report);
    }
    // Refused before anything is sent, every time. To safeFetch's callers it
    // is one more URL that may not be fetched, which they all answer already:
    // content someone sent must not crash the reader.
    if (egressRefuses(verdict)) {
      if (content !== null)
        throw new SsrfError(
          `URL host is not allowed: ${host} belongs to a paid or metered service`,
        );
      throw new EgressRefusedError(verdict, host, callerNow());
    }
    // judgeEgress found this service in this catalogue.
    const service = deps.catalogue.find((s) => s.id === verdict.service)!;
    const response = await original(input, init);
    const refusal = await refusalOf(response);
    if (refusal !== null) {
      deps.report(
        refusedReport(
          service,
          { method: methodOf(input, init), url: urlWithHost(url, host) },
          refusal,
          deps.now(),
          callerNow(),
        ),
      );
    }
    return response;
  };
}

/**
 * The egress audit — the guarantee that the backend calls no third party the
 * catalogue does not account for (`billing:no-undeclared-host` is only the
 * early, static convenience): wraps `globalThis.fetch` in this process (the
 * desktop backend: server and machine halves alike) so every outbound call
 * is judged against the external-service catalogue. A host no service
 * declares is refused and files `egress-undeclared-host`; a paid service's
 * host reached outside its client is refused and files `egress-bypass` —
 * each report once per host and caller in this process (the reports'
 * fingerprint keeps repeats on one row across processes). A raw call to a
 * free declared host is sent and files `egress-raw` (the census before it is
 * refused too, task-1797819360-akxy2z); its provider refusal files
 * `billing-refused`. A call safeFetch sends for a URL from content goes
 * through to a free service's host and is refused (`SsrfError`) to a paid one.
 *
 * Not covered: `node:http` / `node:https` used directly (an SDK with its own
 * transport), subprocesses, and a redirect `fetch` follows (only the first
 * URL is judged) — the audit sees only what goes through `fetch`.
 */
export function installEgressAudit(): void {
  if (installed) return;
  installed = true;
  installServiceScope({
    run: (service, fn) => clientScope.run(service, fn),
  });
  const original = globalThis.fetch;
  const audited = createAuditedFetch(original, {
    catalogue: ExternalService.getContributions(),
    inScope: () => clientScope.getStore() ?? null,
    contentOf: contentFetchOf,
    report: reportServer,
    now: () => new Date(),
  });
  globalThis.fetch = Object.assign(audited, original);
}
