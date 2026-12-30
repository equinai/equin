import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import {
  BillingReader,
  ExternalService,
} from "@plugins/integrations/plugins/billing/server";
import { anthropicApi, anthropicApiCostReader } from "./internal/api-cost";

export default {
  description:
    "What the Claude API costs the Anthropic Console organization (service anthropic-api, api.anthropic.com): its cost this UTC month, a live meter read every 6 h from the Admin API's cost report (GET /v1/organizations/cost_report, daily buckets, amounts in cents) with the Anthropic Admin key (auth/anthropic-admin) — no key is no-credential, a refused key refused.",
  contributions: [
    ExternalService(anthropicApi),
    BillingReader(anthropicApiCostReader),
  ],
} satisfies ServerPluginDefinition;
