import { db as appDb, type Db } from "@plugins/database/server";
import {
  UnreachableError,
  unreachableCodeOf,
  type UnreachableCode,
} from "@plugins/packages/plugins/unreachable/core";
import {
  defineServerContribution,
  reportServer,
  type ServerReport,
} from "@plugins/framework/plugins/server-core/core";
import {
  COST_KINDS,
  CUSTOM_SERVICE,
  LIMIT_KINDS,
  type CostMeterDecl,
  type LimitMeterDecl,
  type MeterDecl,
} from "../../core";
import { emitServiceCall } from "./call-outcomes";
import { chargeMeters, type CountedCharge } from "./count";
import { hostMatches, inServiceScope } from "./egress-scope";
import { rateMeter, type RateMeter } from "./rate";
import { refusalOf, refusedReport } from "./refusals";
import { crossingReports, refusalReport } from "./reports";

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
   * hosts that client may call), `subprocess` through a program equin runs
   * (the Claude CLI), or `none` — equin never calls it, it only bills (a
   * plan, a credit). Only `http` has a client and hosts.
   */
  readonly transport: ServiceTransport;
  /** Every host its client calls: a request to any other is refused. Empty unless `http`. */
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
export type ServiceTransport = "http" | "subprocess" | "none";

/** Any service handle, as the catalogue takes it. */
export interface AnyExternalService {
  readonly entry: ServiceEntry;
}

/**
 * The external-service catalogue: every service equin calls, contributed by
 * the plugin owning its client (`ExternalService(resend)` in its server
 * barrel). A data list, so every host reads it whole without starting a
 * contributor — the meters collection and the metered client's own check.
 */
export const ExternalService = defineServerContribution<
  ServiceEntry,
  AnyExternalService
>("external-services", {
  data: true,
  project: (service) => service.entry,
  docLabel: (entry) => entry.id,
});

// ── The handles ──────────────────────────────────────────────────────────────

/** The ids of a meter set's counted meters — what a call may charge. */
export type CountedMeterId<M> = {
  [K in keyof M & string]: M[K] extends { source: "counted"; by: "client" }
    ? K
    : never;
}[keyof M & string];

/** Units one call draws from one counted meter. */
export interface Charge<Id extends string> {
  meter: Id;
  units: number;
}

/**
 * What a metered call answered: the provider's response, or a refusal before
 * anything was sent — a blocking quota spent until `resetsAt`.
 */
export type MeteredFetchResult =
  | { ok: true; response: Response }
  | {
      ok: false;
      refused: "quota";
      /** The spent meter's id (`<service>.<meter>`). */
      meter: string;
      resetsAt: string | null;
    };

/** The ids of a meter set's rate meters — what a pacer charges through `rate`. */
export type RateMeterId<M> = {
  [K in keyof M & string]: M[K] extends { source: "counted"; by: "window" }
    ? K
    : never;
}[keyof M & string];

/**
 * A service's only client. When its limits have client-counted quotas, every
 * call charges them; otherwise (it costs nothing, or its meters are read some
 * other way — a live reader, an adapter, a user's entry) its `fetch` takes no
 * charge. Either way the client sends inside the service's egress scope and
 * files `billing-refused` when the provider refuses a call for rate or quota.
 * `rate(meter)` is the handle its pacer charges a rate meter through.
 */
/**
 * The brand only `defineExternalService` puts on a client (a type, never
 * exported): an API that takes a client (an asset mirror) cannot be handed a
 * look-alike object naming hosts no catalogue service declares.
 */
declare const SERVICE_CLIENT: unique symbol;

// Not `AnyExternalService &`: intersecting its `entry: ServiceEntry` would
// give `meters` a string index, and every meter-id type over it would be
// `never`. The handle still is one (its entry is a ServiceEntry).
export type ExternalServiceClient<
  C,
  L,
  F extends string = never,
  H extends string = string,
> = {
  readonly [SERVICE_CLIENT]: true;
  readonly id: string;
  readonly entry: MeteredEntry<C & L>;
  /**
   * The hosts it declares, each a literal type — what an API that names a
   * remote under this service (an asset mirror's base URL) is typed against,
   * so a host the service does not declare has no spelling there. Empty for
   * a runtime-hosts service (its hosts are the user's data).
   */
  readonly hosts: readonly H[];
  /** The handle a pacer charges `meter` (a `rate(…)` limit) through. */
  rate(meter: RateMeterId<L>): RateMeter;
  /**
   * Record a refusal for rate or quota the provider answered inside a
   * response its `fetch` passed as fine (one part of a batch answered 200):
   * the same `billing-refused` a refused call files.
   */
  refused(request: Request, refusal: { status: number; detail: string }): void;
} & ([CountedMeterId<L>] extends [never]
    ? {
        /** Send `request` to one of the service's hosts. */
        fetch(request: Request): Promise<Response>;
      }
    : {
        /**
         * Send `request`, counting `charge` first (so counts err high, never
         * low). `charge` names at least one of the service's counted meters:
       * a call with no meter has no spelling. A blocking quota the charge
       * would pass refuses it, typed — nothing is sent and nothing counted.
       * A call the provider neither bills nor caps names its declared kind
       * instead (`{ free: "<one of its freeCalls>" }`): sent, not counted.
         */
        fetch(
          request: Request,
        opts:
          | {
              charge: readonly [
                Charge<CountedMeterId<L>>,
                ...Charge<CountedMeterId<L>>[],
              ];
            }
          | { free: F },
        ): Promise<MeteredFetchResult>;
      });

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

interface ServiceSpec {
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

/** What a metered call runs on: the database, the network, the clock, the reports, the catalogue. */
export interface MeteringDeps {
  db: Db;
  fetch: (request: Request) => Promise<Response>;
  now: () => Date;
  report: (report: ServerReport) => void;
  /**
   * The catalogue's service ids. Read from the build's list entries, which
   * every boot installs; a process that installed none throws here (loud,
   * never a skipped check).
   */
  catalogue: () => readonly string[];
}

const defaultDeps = (): MeteringDeps => ({
  db: appDb,
  fetch: (request) => fetch(request),
  now: () => new Date(),
  report: reportServer,
  catalogue: () => ExternalService.getContributions().map((e) => e.id),
});

/**
 * Declare an external service and get its only client. Both answers are
 * required: `cost` — `{ meters }` (plans, balances, spend) or `{ free: why }`
 * — and `limits` — `{ meters }` (quotas its client counts, rate limits its
 * pacer charges, quotas read live or by an adapter) or `{ none: why }`. The
 * owning plugin also lists `ExternalService(handle)` in its server
 * contributions — the catalogue.
 *
 * `deps` is for tests (a throwaway database, a fake network, a catalogue).
 */
export function defineExternalService<
  const S extends ServiceSpec & {
    cost: Cost<CostMeters>;
    limits: Limits<LimitMeters>;
  },
>(
  spec: S,
  deps: Partial<MeteringDeps> = {},
): ExternalServiceClient<
  MetersOf<S["cost"]>,
  MetersOf<S["limits"]>,
  FreeCallsOf<S>,
  HostsOf<S>
> {
  type C = MetersOf<S["cost"]>;
  type L = MetersOf<S["limits"]>;
  type F = FreeCallsOf<S>;
  type H = HostsOf<S>;
  const entry = entryOf(spec);
  const allows = Array.isArray(spec.hosts)
    ? null
    : (spec.hosts as RuntimeHosts).allows;
  const run = (): MeteringDeps => ({ ...defaultDeps(), ...deps });
  const send = async (request: Request, d: MeteringDeps): Promise<Response> => {
    const host = new URL(request.url).hostname;
    const response = await inServiceScope(entry.id, () =>
      d.fetch(request),
    ).catch((err: unknown) => {
      const code = unreachableCodeOf(err);
      if (code === null) throw err;
      const error = new ServiceUnreachable({
        service: entry.id,
        host,
        code,
        at: d.now().getTime(),
        cause: err,
      });
      emitServiceCall({ kind: "unreachable", error });
      throw error;
    });
    emitServiceCall({
      kind: "reached",
      service: entry.id,
      host,
      at: d.now().getTime(),
    });
    const refusal = await refusalOf(response);
    if (refusal !== null)
      d.report(refusedReport({ service: entry }, request, refusal, d.now()));
    return response;
  };
  const refused = (
    request: Request,
    refusal: { status: number; detail: string },
  ): void => {
    const d = run();
    d.report(refusedReport({ service: entry }, request, refusal, d.now()));
  };
  const rates = new Map<string, RateMeter>();
  const rate = (meter: string): RateMeter => {
    const decl = entry.meters[meter];
    if (decl === undefined || decl.source !== "counted" || decl.by !== "window")
      throw new Error(
        `[billing] ${entry.id}: "${meter}" is not one of its rate meters`,
      );
    let handle = rates.get(meter);
    if (handle === undefined) {
      handle = rateMeter(`${entry.id}.${meter}`, decl, run);
      rates.set(meter, handle);
    }
    return handle;
  };
  const meters = entry.meters;
  const counted = Object.values(meters).some(
    (m) => m.source === "counted" && m.by === "client",
  );
  // The overloads of the client's fetch are told apart by the declared meter
  // types (ExternalServiceClient); the runtime follows the same rule.
  type Client = ExternalServiceClient<C, L, F, H>;
  const freeCalls = entry.freeCalls ?? {};
  if (!counted && entry.freeCalls !== undefined)
    throw new Error(
      `[billing] ${entry.id}: freeCalls are for a service whose client counts its calls — this one's fetch takes no charge, so every call is already sent as is`,
    );
  if (!counted)
    return {
      id: entry.id,
      entry: entry as MeteredEntry<C & L>,
      hosts: entry.hosts,
      rate,
      refused,
      fetch: async (request: Request) => {
        const d = run();
        await assertCallable(entry, allows, request, d);
        return send(request, d);
      },
    } as unknown as Client;
  return {
    id: entry.id,
    entry: entry as MeteredEntry<C & L>,
    hosts: entry.hosts,
    rate,
    refused,
    fetch: async (
      request: Request,
      opts:
        { charge: readonly Charge<string>[] } | { free: string } | undefined,
    ): Promise<MeteredFetchResult> => {
      if (opts !== undefined && "free" in opts) {
        // Typed against the declared kinds; a cast past them lands here.
        if (!Object.hasOwn(freeCalls, opts.free))
          throw new Error(
            `[billing] ${entry.id}: no free call "${opts.free}" — declared: ${Object.keys(freeCalls).join(", ") || "none"}`,
          );
        const d = run();
        await assertCallable(entry, allows, request, d);
        return { ok: true, response: await send(request, d) };
      }
      // The type offers a charge-less fetch only for a service with no
      // client-counted meter; a meter set typed wider than its literal
      // declarations can still land a call here without one.
      if (opts === undefined || opts.charge.length === 0)
        throw new Error(
          `[billing] ${entry.id} has client-counted meters: a call charges at least one of them`,
        );
      const { charge } = opts;
      const d = run();
      await assertCallable(entry, allows, request, d);
      const now = d.now();
      const charges: CountedCharge[] = charge.map((c) => {
        const decl = meters[c.meter];
        if (decl === undefined)
          throw new Error(
            `[billing] ${entry.id}: no meter "${c.meter}" — declared: ${Object.keys(meters).join(", ")}`,
          );
        // The charge's type admits counted meters only; a cast past it lands here.
        if (decl.source !== "counted" || decl.by !== "client")
          throw new Error(
            `[billing] ${entry.id}: meter "${c.meter}" is ${decl.source === "counted" ? `counted by its ${decl.by}` : decl.source}, not counted by this client — a call cannot charge it`,
          );
        return { meter: `${entry.id}.${c.meter}`, decl, units: c.units };
      });
      const outcome = await chargeMeters(d.db, charges, now);
      if (!outcome.ok) {
        d.report(refusalReport(entry, outcome.refused));
        return {
          ok: false,
          refused: "quota",
          meter: outcome.refused.meter,
          resetsAt: outcome.refused.resetsAt,
        };
      }
      for (const report of crossingReports(entry, outcome.counted))
        d.report(report);
      return { ok: true, response: await send(request, d) };
    },
  } as unknown as Client;
}

/** A declared host: `api.example.com`, or `*.example.com` (any subdomain). */
const HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** A service or meter id: it is spelled into `<service>.<meter>@<period>`, so no `.` or `@`. */
const ID = /^[a-z0-9-]+$/;

/**
 * Declare a service equin pays for but never calls over HTTP: one it runs as
 * a program (`transport: "subprocess"` — the Claude CLI, its spend read by an
 * adapter over its own ledger), or one it only bills (`"none"` — a plan, a
 * credit). It has no client, so it takes no hosts and no client-counted
 * meter: its meters are adapter or manual ones. The owning plugin lists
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
  const entry = entryOf({ ...spec, hosts: [] }, spec.transport);
  for (const [key, m] of Object.entries(entry.meters))
    if (m.source === "counted" && (m.by === "client" || m.by === "window"))
      throw new Error(
        `[billing] ${spec.id}: meter "${key}" is counted by a ${m.by === "client" ? "client" : "pacer"}, and a ${spec.transport} service has none`,
      );
  // entryOf copies the meters as given: the set is C & L.
  return { id: spec.id, entry: entry as MeteredEntry<C & L> };
}

/** A meter set with no meter a client or pacer counts (a service with no client). */
type NoClientLimitDecl = Exclude<
  LimitMeterDecl,
  { source: "counted"; by: "client" | "window" }
>;

/** The free-call kinds a service declares, or none. */
type FreeCallsOf<S> = S extends {
  readonly freeCalls: Readonly<Record<infer K extends string, string>>;
}
  ? K
  : never;

/** The literal hosts a service declares, or none (runtime hosts are the user's data). */
type HostsOf<S> = S extends {
  readonly hosts: readonly (infer H extends string)[];
}
  ? H
  : never;

/** The meter set of a cost or limits answer: its `meters`, or none. */
type MetersOf<A> = A extends { readonly meters: infer M }
  ? M
  : Record<never, never>;

/** A service with no client: its meters are read by an adapter or a reader, or typed by the user. */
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

function entryOf(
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
  if (spec.id === CUSTOM_SERVICE)
    throw new Error(
      `[billing] service id "${CUSTOM_SERVICE}" is reserved for the items the user adds on the page`,
    );
  const runtime = Array.isArray(spec.hosts)
    ? null
    : (spec.hosts as RuntimeHosts).runtime;
  const hosts: readonly string[] = Array.isArray(spec.hosts) ? spec.hosts : [];
  if (runtime !== null && runtime.trim() === "")
    throw new Error(
      `[billing] ${spec.id}: runtime hosts say, in words, which hosts they are`,
    );
  if (transport === "http" && hosts.length === 0 && runtime === null)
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

/**
 * A call this client may make: to one of its declared hosts, from a service
 * the catalogue lists (a handle no plugin contributes would be paid for and
 * never shown).
 */
/**
 * A call its client refused, or could not judge, before sending anything (a
 * host it does not declare, a service the catalogue lacks, a runtime-hosts
 * check that threw): a bug of the caller's, never the provider's answer — so
 * a caller that reads a failed request as a verdict on the provider (a probe)
 * rethrows this one.
 */
export class CallNotSentError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CallNotSentError";
  }
}

/**
 * A call its client sent that never reached the provider's host: the name did
 * not resolve, nothing answered, no route (the machine offline, the host
 * gone). Not a bug and not the provider's answer — told apart from both so a
 * caller (a health row, a meter read) can say so. Not a promise the request
 * was never sent (a route lost mid-request reads the same): a call that must
 * not run twice treats it as maybe-sent. `cause` is fetch's own error; every
 * other fetch failure is thrown as fetch threw it.
 */
export class ServiceUnreachable extends UnreachableError {
  /** The catalogue id of the service whose call failed. */
  readonly service: string;

  constructor(fields: {
    service: string;
    host: string;
    code: UnreachableCode;
    at: number;
    cause: unknown;
  }) {
    super(
      fields,
      `[billing] ${fields.service}: could not reach ${fields.host} (${fields.code})`,
    );
    this.name = "ServiceUnreachable";
    this.service = fields.service;
  }
}

async function assertCallable(
  entry: ServiceEntry,
  allows: RuntimeHosts["allows"] | null,
  request: Request,
  deps: MeteringDeps,
): Promise<void> {
  const host = new URL(request.url).hostname;
  let allowed: boolean;
  try {
    allowed =
      allows === null ? hostMatches(entry.hosts, host) : await allows(host);
  } catch (err) {
    throw new CallNotSentError(
      `[billing] ${entry.id}: could not check whether it may call ${host}`,
      { cause: err },
    );
  }
  if (!allowed)
    throw new CallNotSentError(
      `[billing] ${entry.id} calls ${host}, which it does not declare (hosts: ${entry.runtimeHosts ?? entry.hosts.join(", ")})`,
    );
  if (!deps.catalogue().includes(entry.id))
    throw new CallNotSentError(
      `[billing] ${entry.id} is called but no plugin contributes it to the catalogue: list ExternalService(<its handle>) in the owning plugin's server contributions`,
    );
}
