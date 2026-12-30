import {
  COST_KINDS,
  LIMIT_KINDS,
  type CostMeterDecl,
  type LimitMeterDecl,
  type MeterDecl,
} from "./meters";

// ── The catalogue ────────────────────────────────────────────────────────────

/**
 * What a service costs: the money meters it draws from (plans, balances,
 * spend), or — for a service that costs nothing — why. Required, no default.
 */
export type Cost<C> =
  | { readonly meters: C }
  /**
   * It is billed, and no meter here counts it yet (Places past each SKU's
   * free cap, billed to the Cloud billing account): what it costs and where
   * the bill shows, in words.
   */
  | { readonly uncounted: string }
  | { readonly free: string };

/**
 * What limits a service's calls. Required, no default, and asked apart from
 * its cost — a service that costs nothing still has limits (Gmail's units
 * per user per minute), so `free` can never stand in for `unlimited`:
 * - `{ meters }`: the caps it calls under, as meters equin keeps (quotas its
 *   client counts, rate limits its pacer charges, quotas read live or by an
 *   adapter);
 * - `{ uncounted: "<the limit, and why equin does not count it>" }`: the
 *   provider limits it, and no meter keeps it yet (its callers do not go
 *   through the client, or equin's use never comes near) — said, so the gap
 *   is written down; a refusal for it still files `billing-refused`;
 * - `{ none: "<why>" }`: nothing limits it that equin could hit.
 */
export type Limits<L> =
  | { readonly meters: L }
  | { readonly uncounted: string }
  | { readonly none: string };

/** A service's cost meters, by meter key. */
export type CostMeters = Readonly<Record<string, CostMeterDecl>>;
/** A service's limit meters, by meter key. */
export type LimitMeters = Readonly<Record<string, LimitMeterDecl>>;

/** One external service as the catalogue lists it — plain data (a type, so it is `ListData`). */
export type ServiceEntry = {
  /** The service's id, the first half of each of its meters' ids. */
  readonly id: string;
  /** Who bills it (`resend`, `google`). */
  readonly provider: string;
  /** Which of the provider's billing accounts it draws from. */
  readonly account: string;
  /**
   * How equin reaches it: `http` through its metered client (`hosts` the
   * hosts that client may call), `download` — pinned files equin's
   * dependency installer fetches with curl (`infra/deps`' `download`), its
   * `hosts` the hosts those downloads start at — `browser` — a page's code
   * loads from it (a map's script and tiles, a prototype's CDN scripts), its
   * `hosts` the hosts the page reaches — `subprocess` through a program equin
   * runs (the Claude CLI), or `none` — equin never calls it, it only bills (a
   * plan, a credit). Only `http` has a client; only `http`, `download` and
   * `browser` have hosts.
   */
  readonly transport: ServiceTransport;
  /**
   * Every host its client calls (a request to any other is refused), that
   * its downloads start at, or that a page loads from. Empty unless `http`,
   * `download` or `browser`.
   */
  readonly hosts: readonly string[];
  /**
   * Hosts no build can name — the user's own, known only at run time (their
   * deployed sites' domains) — in words; present only on such a service,
   * whose `hosts` is then empty. Its client asks the declaring plugin, per
   * call, whether the host is one of them (`RuntimeHosts.allows`).
   */
  readonly runtimeHosts?: string;
  /** The provider's billing page for this account. */
  readonly consoleUrl: string;
  /** Its cost answer: the keys of its cost meters, or why it costs nothing. */
  readonly cost:
    | { readonly meters: readonly string[] }
    | { readonly uncounted: string }
    | { readonly free: string };
  /** Its limits answer: the keys of its limit meters, or why it has none. */
  readonly limits:
    | { readonly meters: readonly string[] }
    | { readonly uncounted: string }
    | { readonly none: string };
  /** Every meter it declares — its cost and its limit meters — by key. */
  readonly meters: Readonly<Record<string, MeterDecl>>;
  /**
   * The kinds of call the provider neither bills nor caps, each with why
   * (Places' IDs-only SKUs) — present only on a service whose client counts
   * its calls: what such a call sends instead of a charge.
   */
  readonly freeCalls?: Readonly<Record<string, string>>;
};

/** How equin reaches a service. */
export type ServiceTransport =
  "http" | "download" | "browser" | "subprocess" | "none";

/** Any service handle, as the catalogue takes it. */
export interface AnyExternalService {
  readonly entry: ServiceEntry;
}

/**
 * The hosts of a service whose hosts are the user's own data, known only at
 * run time (their deployed sites' domains): what they are, in words (the
 * catalogue's `runtimeHosts`), and whether a host is one of them now —
 * asked before every call, so the client still refuses any other host.
 */
export interface RuntimeHosts {
  readonly runtime: string;
  readonly allows: (host: string) => Promise<boolean>;
}

export interface ServiceSpec {
  id: string;
  provider: string;
  account: string;
  hosts: readonly string[] | RuntimeHosts;
  consoleUrl: string;
  /**
   * The kinds of call the provider neither bills nor caps, each with why it
   * costs nothing — for a service whose client counts its calls, whose
   * other calls all charge a meter.
   */
  freeCalls?: Readonly<Record<string, string>>;
}

/** A declared host: `api.example.com`, or `*.example.com` (any subdomain). */
export const HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** A service or meter id: it is spelled into `<service>.<meter>@<period>`, so no `.` or `@`. */
export const ID = /^[a-z0-9-]+$/;

/**
 * Declare a service equin pays for but never calls over HTTP: one it runs as
 * a program (`transport: "subprocess"` — the Claude CLI, its spend read by an
 * adapter over its own ledger), or one it only bills (`"none"` — a plan, a
 * credit). It has no client, so it takes no hosts and no client-counted
 * meter: its meters are read by an adapter or a reader. The owning plugin lists
 * `ExternalService(handle)` like any other.
 */
export function declareExternalService<
  const S extends Omit<ServiceSpec, "hosts" | "freeCalls"> & {
    transport: "subprocess" | "none";
    cost: Cost<CostMeters>;
    limits: Limits<Readonly<Record<string, NoClientLimitDecl>>>;
  },
>(spec: S): DeclaredService<MetersOf<S["cost"]> & MetersOf<S["limits"]>> {
  type C = MetersOf<S["cost"]>;
  type L = MetersOf<S["limits"]>;
  const entry = serviceEntryOf({ ...spec, hosts: [] }, spec.transport);
  for (const [key, m] of Object.entries(entry.meters))
    if (m.source === "counted" && (m.by === "client" || m.by === "window"))
      throw new Error(
        `[billing] ${spec.id}: meter "${key}" is counted by a ${m.by === "client" ? "client" : "pacer"}, and a ${spec.transport} service has none`,
      );
  // entryOf copies the meters as given: the set is C & L.
  return { id: spec.id, entry: entry as MeteredEntry<C & L> };
}

/**
 * The brand only `declareDownloadService` puts on a download service (a type,
 * never exported): an API that takes one (`infra/deps`' `download`) cannot be
 * handed a look-alike object naming hosts no catalogue service declares.
 */
declare const DOWNLOAD_SERVICE: unique symbol;

/**
 * A service equin downloads pinned files from with a program of its own (the
 * dependency installer's curl), never through a client: its `hosts` are
 * literal types, which every download URL under it is typed against.
 */
export interface DownloadService<
  H extends string = string,
> extends AnyExternalService {
  readonly [DOWNLOAD_SERVICE]: true;
  readonly id: string;
  readonly entry: MeteredEntry<Record<never, never>>;
  /** The exact hosts its downloads start at, each a literal type. */
  readonly hosts: readonly H[];
}

/**
 * Declare a service equin downloads pinned files from (`transport:
 * "download"`): a model, a binary, a dataset its dependency installer
 * (`infra/deps`' `download`) fetches once with curl and checks against a
 * sha256. The installer runs no client — the bytes are pinned, so nothing is
 * charged per call — and every download URL is typed against the hosts
 * declared here, so a download cannot name a host no service declares.
 * `hosts` are exact (a download starts at one host; where it redirects is
 * the provider's). It declares no meters: what it costs and limits is said
 * in words. The owning plugin lists `ExternalService(handle)` in a server
 * (or machine) barrel, like any other.
 */
export function declareDownloadService<
  const S extends Omit<ServiceSpec, "hosts" | "freeCalls"> & {
    hosts: readonly string[];
    cost: { readonly uncounted: string } | { readonly free: string };
    limits: { readonly uncounted: string } | { readonly none: string };
  },
>(spec: S): DownloadService<HostsOf<S>> {
  const entry = serviceEntryOf(spec, "download");
  for (const host of entry.hosts)
    if (host.startsWith("*."))
      throw new Error(
        `[billing] ${spec.id}: a download service names the exact hosts its downloads start at, not "${host}"`,
      );
  return {
    id: spec.id,
    entry: entry as MeteredEntry<Record<never, never>>,
    hosts: entry.hosts as readonly HostsOf<S>[],
  } as DownloadService<HostsOf<S>>;
}

/**
 * The brand only `declareBrowserService` puts on a browser service (a type,
 * never exported): an API that takes one (`framework/browser-server`'s
 * `ExternalHosts.Declare`) cannot be handed a look-alike object naming hosts
 * no catalogue service declares.
 */
declare const BROWSER_SERVICE: unique symbol;

/**
 * A service only a page's code reaches (`transport: "browser"`): a script,
 * tiles, fonts or samples the browser loads from the provider itself, never
 * through a backend client. Its `hosts` are exact literal types.
 */
export interface BrowserService<
  H extends string = string,
> extends AnyExternalService {
  readonly [BROWSER_SERVICE]: true;
  readonly id: string;
  readonly entry: MeteredEntry<Record<never, never>>;
  /** The exact hosts the page loads from, each a literal type. */
  readonly hosts: readonly H[];
}

/**
 * Declare a service a page's code loads from (`transport: "browser"`): the
 * Maps JavaScript API's script and tiles, a prototype frame's CDN scripts and
 * web fonts. No backend calls it, so it has no client and no meters (what it
 * costs and limits is said in words), and neither the egress audit nor
 * `billing:no-undeclared-host` counts its hosts as callable from the backend.
 * `hosts` are exact (what a browser host's no-leak test holds the page to).
 * The page's plugin names it in `ExternalHosts.Declare({ service, reason })`
 * (`framework/browser-server`); the owning plugin lists
 * `ExternalService(handle)` in a server barrel, like any other.
 */
export function declareBrowserService<
  const S extends Omit<ServiceSpec, "hosts" | "freeCalls"> & {
    hosts: readonly string[];
    cost: { readonly uncounted: string } | { readonly free: string };
    limits: { readonly uncounted: string } | { readonly none: string };
  },
>(spec: S): BrowserService<HostsOf<S>> {
  const entry = serviceEntryOf(spec, "browser");
  for (const host of entry.hosts)
    if (host.startsWith("*."))
      throw new Error(
        `[billing] ${spec.id}: a browser service names the exact hosts the page loads from, not "${host}"`,
      );
  return {
    id: spec.id,
    entry: entry as MeteredEntry<Record<never, never>>,
    hosts: entry.hosts as readonly HostsOf<S>[],
  } as BrowserService<HostsOf<S>>;
}

/**
 * A service a page's code may reach: one only the page loads from
 * (`declareBrowserService`), or an http service whose spec the page names too
 * (`externalServiceSpec`: a browser host's asset mirror fetches the remote the
 * server's mirror downloads through its client). Both carry `id` and `hosts`
 * as plain data, and only their declaring functions make one.
 */
export type PageService = BrowserService | ExternalServiceSpec;

/**
 * An https URL on one of a service's declared hosts: `https://<host>/<path>`.
 * A host the service does not declare has no spelling.
 */
export type ServiceUrl<H extends string> = `https://${H}/${string}`;

/**
 * Whether `host` is one of `patterns`: an exact host, or `*.domain` — any
 * subdomain of `domain` (a provider's per-object hosts, `im.runware.ai`).
 */
export function hostMatches(
  patterns: readonly string[],
  host: string,
): boolean {
  const h = host.toLowerCase();
  return patterns.some((p) =>
    p.startsWith("*.") ? h.endsWith(p.slice(1)) : h === p,
  );
}

/**
 * The brand only `externalServiceSpec` puts on a spec (a type, never
 * exported): an API that takes one (an auth provider's OAuth config) cannot
 * be handed an object literal of its own. A spread copy keeps a type brand,
 * so the objects it made are also kept (`SPECS`), and an API that relies on
 * the hosts asks `isExternalServiceSpec` at run time.
 */
declare const SERVICE_SPEC: unique symbol;

/** An http service's spec, checked, as `externalServiceSpec` hands it out. */
export type ExternalServiceSpec<
  S extends ServiceSpec & { readonly hosts: readonly string[] } =
    ServiceSpec & {
      readonly hosts: readonly string[];
    },
> = S & { readonly [SERVICE_SPEC]: true };

/**
 * An http service's spec as plain data, for a service whose hosts a runtime
 * that cannot import its client must name too: central's OAuth flow calls the
 * sign-in hosts a server-side client is declared over. The owner keeps the
 * spec where both halves import it (its `shared/` or `core/`), the server
 * builds the client from it (`defineExternalService(spec)`, the same id and
 * hosts by construction), and the other half types its URLs against it
 * (`ServiceUrl<HostsOf<typeof spec>>`). Checked here as the client would
 * check it, so a bad spec fails where it is written. Its hosts are literal —
 * runtime hosts (the user's own) cannot be named by a build.
 */
export function externalServiceSpec<
  const S extends ServiceSpec & {
    hosts: readonly string[];
    cost: Cost<CostMeters>;
    limits: Limits<LimitMeters>;
  },
>(spec: S): ExternalServiceSpec<S> {
  serviceEntryOf(spec);
  Object.freeze(spec.hosts);
  Object.freeze(spec);
  SPECS.add(spec);
  return spec as ExternalServiceSpec<S>;
}

/** Every spec `externalServiceSpec` made (frozen, so its hosts stay as checked). */
const SPECS = new WeakSet<object>();

/**
 * Whether `spec` is one `externalServiceSpec` made — not a copy (`{ ...spec,
 * hosts }` keeps the type brand) or a cast: what an API that trusts a spec's
 * hosts asserts at run time.
 */
export function isExternalServiceSpec(spec: object): boolean {
  return SPECS.has(spec);
}

/** A meter set with no meter a client or pacer counts (a service with no client). */
export type NoClientLimitDecl = Exclude<
  LimitMeterDecl,
  { source: "counted"; by: "client" | "window" }
>;

/** The free-call kinds a service declares, or none. */
export type FreeCallsOf<S> = S extends {
  readonly freeCalls: Readonly<Record<infer K extends string, string>>;
}
  ? K
  : never;

/** The literal hosts a service declares, or none (runtime hosts are the user's data). */
export type HostsOf<S> = S extends {
  readonly hosts: readonly (infer H extends string)[];
}
  ? H
  : never;

/** The meter set of a cost or limits answer: its `meters`, or none. */
export type MetersOf<A> = A extends { readonly meters: infer M }
  ? M
  : Record<never, never>;

/** A service with no client: its meters are read by an adapter or a reader. */
export interface DeclaredService<
  M extends Readonly<Record<string, MeterDecl>>,
> extends AnyExternalService {
  readonly id: string;
  readonly entry: MeteredEntry<M>;
}

/** A service's entry, its meter set typed (what an adapter or a reader is typed against). */
export type MeteredEntry<M> = Omit<ServiceEntry, "meters"> & {
  readonly meters: M;
};

export function serviceEntryOf(
  spec: ServiceSpec & {
    cost: Cost<Readonly<Record<string, MeterDecl>>>;
    limits: Limits<Readonly<Record<string, MeterDecl>>>;
  },
  transport: ServiceTransport = "http",
): ServiceEntry {
  if (!ID.test(spec.id))
    throw new Error(
      `[billing] service id "${spec.id}" must be lowercase letters, digits and dashes`,
    );
  const runtime = Array.isArray(spec.hosts)
    ? null
    : (spec.hosts as RuntimeHosts).runtime;
  const hosts: readonly string[] = Array.isArray(spec.hosts) ? spec.hosts : [];
  if (runtime !== null && runtime.trim() === "")
    throw new Error(
      `[billing] ${spec.id}: runtime hosts say, in words, which hosts they are`,
    );
  if (
    (transport === "http" ||
      transport === "download" ||
      transport === "browser") &&
    hosts.length === 0 &&
    runtime === null
  )
    throw new Error(`[billing] ${spec.id}: a service calls at least one host`);
  for (const host of hosts)
    if (!HOST.test(host))
      throw new Error(
        `[billing] ${spec.id}: host "${host}" must be a lowercase host name, or *.<domain> for its subdomains (no scheme, port or path)`,
      );
  const meters: Record<string, MeterDecl> = {};
  const answer = (
    side: "cost" | "limits",
    set: Readonly<Record<string, MeterDecl>>,
    kinds: readonly string[],
  ): readonly string[] => {
    const keys = Object.keys(set);
    if (keys.length === 0)
      throw new Error(
        side === "cost"
          ? `[billing] ${spec.id}: cost { meters } names at least one meter (a service that costs nothing is { free: "<why>" })`
          : `[billing] ${spec.id}: limits { meters } names at least one meter (a service nothing limits is { none: "<why>" })`,
      );
    for (const key of keys) {
      const m = set[key]!;
      if (!ID.test(key))
        throw new Error(
          `[billing] ${spec.id}: meter "${key}" must be lowercase letters, digits and dashes (it is part of "<service>.<meter>" and the count key)`,
        );
      if (key in meters)
        throw new Error(
          `[billing] ${spec.id}: meter "${key}" is declared both as a cost and as a limit`,
        );
      // The types admit only these kinds; a cast past them lands here.
      if (!kinds.includes(m.kind))
        throw new Error(
          `[billing] ${spec.id}: meter "${key}" is a ${m.kind}, and a service's ${side} are ${kinds.join(" / ")} meters`,
        );
      meters[key] = m;
    }
    return keys;
  };
  const why = (side: string, text: string): string => {
    if (text.trim() === "")
      throw new Error(`[billing] ${spec.id}: its ${side} answer says why`);
    return text;
  };
  const cost: ServiceEntry["cost"] =
    "free" in spec.cost
      ? { free: why("cost", spec.cost.free) }
      : "uncounted" in spec.cost
        ? { uncounted: why("cost", spec.cost.uncounted) }
        : { meters: answer("cost", spec.cost.meters, COST_KINDS) };
  const limits: ServiceEntry["limits"] =
    "none" in spec.limits
      ? { none: why("limits", spec.limits.none) }
      : "uncounted" in spec.limits
        ? { uncounted: why("limits", spec.limits.uncounted) }
        : { meters: answer("limits", spec.limits.meters, LIMIT_KINDS) };
  for (const [key, m] of Object.entries(meters)) {
    if (m.source !== "counted" || m.by !== "client" || m.overage === undefined)
      continue;
    const spend = meters[m.overage.meter];
    if (
      spend === undefined ||
      spend.source !== "counted" ||
      spend.by !== "adapter" ||
      spend.kind !== "spend"
    )
      throw new Error(
        `[billing] ${spec.id}: quota "${key}" counts its overage on "${m.overage.meter}", which is not one of its adaptedSpend cost meters`,
      );
    if (JSON.stringify(spend.period) !== JSON.stringify(m.period))
      throw new Error(
        `[billing] ${spec.id}: quota "${key}" and its overage meter "${m.overage.meter}" must have the same period`,
      );
  }
  const freeCalls =
    spec.freeCalls === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(spec.freeCalls).map(([key, text]) => {
            if (!ID.test(key))
              throw new Error(
                `[billing] ${spec.id}: free call "${key}" must be lowercase letters, digits and dashes`,
              );
            if (key in meters)
              throw new Error(
                `[billing] ${spec.id}: "${key}" is both a meter and a free call`,
              );
            return [key, why(`free call "${key}"`, text)];
          }),
        );
  if (freeCalls !== undefined && Object.keys(freeCalls).length === 0)
    throw new Error(
      `[billing] ${spec.id}: freeCalls names at least one kind of call (or is left out)`,
    );
  return {
    id: spec.id,
    provider: spec.provider,
    account: spec.account,
    transport,
    hosts: [...hosts],
    ...(runtime === null ? {} : { runtimeHosts: runtime }),
    consoleUrl: spec.consoleUrl,
    cost,
    limits,
    meters,
    ...(freeCalls === undefined ? {} : { freeCalls }),
  };
}
