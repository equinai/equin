import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import {
  BillingAdapter,
  ExternalService,
} from "@plugins/integrations/plugins/billing/server";
import { mapsBudgetConfig } from "../core";
import {
  mapsMonthUsageServed,
  placesOverageAdapter,
} from "./internal/resource";
import { placesService } from "./internal/billing";

export {
  mapsBudgetFor,
  mapsBudgetNow,
  mapsBudgetReads,
} from "./internal/resource";

export { sendPlacesRequest } from "./internal/billing";

export default {
  description:
    "Declares the Places API as the billing external service google-maps-places — one counted quota per billed SKU (its calls this Pacific-time month against Google's free allowance, allow-overage, warning at the SKU's declared step-down line) and Google's IDs-only SKUs as free calls — and owns its only client: sendPlacesRequest(request, sku), the send every server-side PlacesClient carries, charges the SKU's meter in billing_counts before the call is sent (or sends an IDs-only call as a free call). Autocomplete and Place Details Pro, with nothing cheaper to step down to, are billed past the allowance up to a monthly overage budget the user sets (google-maps-budget config, shared, at Google's euro list prices, counted on the overage meter), then refused unsent with a PlacesLimitReachedError. Serves this month's counts live (google-maps.usage, read from billing_counts), which a caller holds against each SKU's declared step-down line (PLACES_SKU_BUDGETS: Google's free allowance minus a margin — the same count its meter warns at) to step down to a cheaper call before it is billed; mapsBudgetNow is the same check read on the server (for a caller with no live value, an agent's tool).",
  contributions: [
    ...mapsMonthUsageServed.declare,
    // The Places SKUs on the billing page (Debug → Subscriptions & quotas).
    ExternalService(placesService),
    BillingAdapter(placesOverageAdapter),
    ConfigV2.Register({ descriptor: mapsBudgetConfig }),
  ],
} satisfies ServerPluginDefinition;
