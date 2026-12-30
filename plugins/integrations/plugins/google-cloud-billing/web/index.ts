import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Auth } from "@plugins/auth/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { CloudSpendSetup } from "./internal/cloud-spend-setup";
import { useCloudSpendStatus } from "./internal/cloud-spend-status";

export default {
  description:
    "Google Cloud spend's setup in Settings → Accounts (an Auth.Integration under Google): grant read-only BigQuery access, and turn on the Cloud Billing export to BigQuery, where equin can read what Cloud costs. No meter reads it yet.",
  contributions: [
    // An integration, not an Auth.ScopeRequirement: a requirement would put
    // every install with a Google account and no Cloud billing on attention.
    Auth.Integration({
      id: "google-cloud-spend",
      name: "Google Cloud spend",
      icon: symbol("payments"),
      service: "Google",
      description:
        "Lets equin read your Cloud billing export in BigQuery. The spend is not shown yet.",
      setup: CloudSpendSetup,
      useStatus: useCloudSpendStatus,
    }),
  ],
} satisfies PluginDefinition;
