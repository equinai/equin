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
  hostMatches,
  serviceEntryOf,
  type AnyExternalService,
  type Cost,
  type CostMeters,
  type FreeCallsOf,
  type HostsOf,
  type Limits,
  type LimitMeters,
  type MeteredEntry,
  type MetersOf,
  type Money,
  type RuntimeHosts,
  type ServiceEntry,
  type ServiceSpec,
} from "../../core";
import { emitServiceCall } from "./call-outcomes";
import { chargeMeters, type CountedCharge } from "./count";
import { inServiceScope } from "./egress-scope";
import { rateMeter, type RateMeter } from "./rate";
import { refusalOf, refusedReport } from "./refusals";
import { crossingReports, refusalReport } from "./reports";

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
 * anything was sent — a blocking quota, or a quota's overage budget, spent
 * until `resetsAt`.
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
 * A service with an `overage-budget` quota also gives `overageBudget`: the
 * most its billed calls may cost per period, read at each billed call (a
 * setting the user edits).
 *
 * `deps` is for tests (a throwaway database, a fake network, a catalogue).
 */
export function defineExternalService<
  const S extends ServiceSpec & {
    cost: Cost<CostMeters>;
    limits: Limits<LimitMeters>;
    overageBudget?: () => Money;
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
  const entry = serviceEntryOf(spec);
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
      d.report(refusedReport(entry, request, refusal, d.now()));
    return response;
  };
  const refused = (
    request: Request,
    refusal: { status: number; detail: string },
  ): void => {
    const d = run();
    d.report(refusedReport(entry, request, refusal, d.now()));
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
  const overageBudget = spec.overageBudget ?? null;
  const budgeted = Object.values(meters).some(
    (m) =>
      m.source === "counted" && m.by === "client" && m.overage !== undefined,
  );
  if (budgeted !== (overageBudget !== null))
    throw new Error(
      `[billing] ${entry.id}: overageBudget goes with an "overage-budget" quota — declare both or neither`,
    );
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
        return {
          meter: `${entry.id}.${c.meter}`,
          decl,
          units: c.units,
          overageMeter:
            decl.overage === undefined
              ? null
              : `${entry.id}.${decl.overage.meter}`,
        };
      });
      const outcome = await chargeMeters(d.db, charges, now, overageBudget);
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

// The catalogue's data half (entries, answers, services with no client) is
// pure and lives in core, where a host-only declaration with no server half
// (a dependency download) builds its entry too.
export {
  declareExternalService,
  type AnyExternalService,
  type Cost,
  type CostMeters,
  type DeclaredService,
  type Limits,
  type LimitMeters,
  type MeteredEntry,
  type RuntimeHosts,
  type ServiceEntry,
  type ServiceTransport,
} from "../../core";
