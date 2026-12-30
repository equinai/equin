import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import {
  addCustomItem,
  deleteCustomItem,
  refreshMeter,
  setLiveMeterHeld,
  setManualEntry,
} from "../core";
import {
  egressBypassKind,
  egressRawKind,
  egressUndeclaredKind,
} from "./internal/egress";
import {
  handleAddCustomItem,
  handleDeleteCustomItem,
  handleSetManualEntry,
} from "./internal/manual";
import {
  billingLevelKind,
  billingReadFailedKind,
  billingReadMeterJob,
  billingRefreshJob,
  handleRefreshMeter,
  handleSetLiveMeterHeld,
} from "./internal/readers";
import { billingOverageKind, billingQuotaKind } from "./internal/reports";
import { billingRefusedKind } from "./internal/refusals";
import {
  billingUnconfirmedJob,
  billingUnconfirmedKind,
} from "./internal/unconfirmed";
export {
  watchServiceCalls,
  type ServiceCallOutcome,
} from "./internal/call-outcomes";
import {
  billingMeterHistoryServed,
  billingMetersServed,
} from "./internal/served";

export {
  CallNotSentError,
  ServiceUnreachable,
  declareExternalService,
  defineExternalService,
  ExternalService,
  type AnyExternalService,
  type DeclaredService,
  type MeteredEntry,
  type ServiceTransport,
  type Cost,
  type CostMeters,
  type Limits,
  type LimitMeters,
  type Charge,
  type RuntimeHosts,
  type CountedMeterId,
  type RateMeterId,
  type ExternalServiceClient,
  type MeteredFetchResult,
  type MeteringDeps,
  type ServiceEntry,
} from "./internal/service";
export {
  BillingAdapter,
  defineBillingAdapter,
  type AdaptedMeterId,
  type AdaptedStates,
  type BillingAdapterEntry,
} from "./internal/adapters";
export {
  BILLING_LEVEL_REPORT_KIND,
  BILLING_READ_FAILED_REPORT_KIND,
  BillingReader,
  defineBillingReader,
  type BillingReaderEntry,
  type LiveMeterId,
  type ReadContext,
} from "./internal/readers";
export {
  EGRESS_BYPASS_REPORT_KIND,
  EGRESS_RAW_REPORT_KIND,
  EGRESS_UNDECLARED_REPORT_KIND,
} from "./internal/egress";
export { BILLING_UNCONFIRMED_REPORT_KIND } from "./internal/unconfirmed";
export { BILLING_REFUSED_REPORT_KIND } from "./internal/refusals";
export type { RateMeter } from "./internal/rate";
export {
  BILLING_OVERAGE_REPORT_KIND,
  BILLING_QUOTA_REPORT_KIND,
} from "./internal/reports";
export {
  _billingCounts,
  _billingCustomMeters,
  _billingManualEntries,
  _billingReadings,
} from "./internal/tables";

export default {
  description:
    "The external-service catalogue (ExternalService, a data list every paid or free integration declares into) and its only client: defineExternalService({ id, provider, account, hosts, consoleUrl, cost, limits }) with both answers required and asked apart — cost { meters } (plans, balances, spend) or { free: why }, limits { meters } (quotas, rate limits) or { none: why }, so a free service still declares what limits it — whose fetch(req, { charge }) counts each call on its counted meters before sending it (billing_counts, one atomic upsert per meter and period), refuses a call a blocking quota cannot take (typed, nothing sent) and files a billing-quota report at the increment that crosses a quota's warn line or limit (billing-overage past an allow-overage limit). A call the provider neither bills nor caps is fetch(req, { free: <kind> }), typed against the kinds the service declares as freeCalls (each with why): sent, never counted. Manual meters (manual({ kind, label, why }): plans, credits, spend no API tells) read the newest value the user typed (billing_manual_entries, append-only, written through POST /api/billing/manual-entries); custom items the user adds on the page are manual meters of the reserved custom service (billing_custom_meters, POST / DELETE /api/billing/custom-items). Live meters (live({ kind, label, everyMinutes, cadence }) — a balance also declares its lowBelow floor, a spend its period) are read by readers their plugins contribute (BillingReader(defineBillingReader(service, meter, read)), answering a reading or why there is none): the hourly billing.refresh job queues one billing.read-meter per due meter, POST /api/billing/refresh reads one now, each read is stored in billing_readings (newest plus one a day, a year) and files billing-read-failed (never for a missing credential: that meter reads not set up) or billing-level (a spend keyed per period); POST /api/billing/live-held marks a live meter not used (never read) or takes it back. A service whose meters are all live, adapter-read, typed or rate meters gets a client with no charge. Rate meters (rate({ label, unit, limit, windowSeconds, per })) are charged by the service's own pacer through service.rate(meter).observe(windowUnits) over the shared sliding window (core createRateWindow), keeping each UTC day's busiest window in billing_counts. billing-refused (one report per service and UTC day) is filed when a provider refuses a call for rate or quota (a 429, a 403 naming a rate or quota limit), declared limit or not: by the service's client, or by the egress audit (desktop backend) for a raw fetch to a free declared host (the audit refuses, unsent, a call to an undeclared host or to a paid host around its client, and files egress-raw for a raw call to a free declared host — the census before refusing those too; a safeFetch call for a URL from content is sent to a free service's host with nothing filed, and refused on a paid one's). The egress audit's verdicts and reports (egress-undeclared-host, egress-bypass, egress-raw) live here; its machine half wraps fetch. Serves billing.meters — every declared meter and custom item with its newest count, entry or live read — and billing.meter-history (one meter's counts per period).",
  httpRoutes: {
    [setManualEntry.route]: handleSetManualEntry,
    [addCustomItem.route]: handleAddCustomItem,
    [deleteCustomItem.route]: handleDeleteCustomItem,
    [refreshMeter.route]: handleRefreshMeter,
    [setLiveMeterHeld.route]: handleSetLiveMeterHeld,
  },
  register: [billingUnconfirmedJob, billingRefreshJob, billingReadMeterJob],
  contributions: [
    billingQuotaKind,
    billingOverageKind,
    billingRefusedKind,
    billingUnconfirmedKind,
    billingReadFailedKind,
    billingLevelKind,
    egressUndeclaredKind,
    egressBypassKind,
    egressRawKind,
    ...billingMetersServed.declare,
    ...billingMeterHistoryServed.declare,
  ],
} satisfies ServerPluginDefinition;
