import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Auth } from "@plugins/auth/web";
import { ConfigV2 } from "@plugins/config_v2/web";
import { mapsBudgetConfig } from "../core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { UsageReadout } from "./components/usage-readout";
import { useUsageStatus } from "./internal/use-usage-rows";

export { useMapsBudget } from "./internal/use-maps-budget";

export default {
  description:
    "Reads this month's live Places counts against each SKU's declared step-down line (useMapsBudget). Contributes the Google Maps 'Usage this month' row of Settings → Accounts: every billed Places SKU's calls against its step-down line and Google's free allowance, live, with the month's reset. Registers the monthly overage budget setting (Settings → Config).",
  contributions: [
    ConfigV2.WebRegister({ descriptor: mapsBudgetConfig }),
    Auth.Integration({
      id: "google-maps-usage",
      name: "Usage this month",
      icon: symbol("speed"),
      service: "Google Maps",
      description:
        "Places calls against Google's free monthly allowance; past a budget, calls step down, or stop at the monthly overage budget.",
      setup: UsageReadout,
      useStatus: useUsageStatus,
    }),
  ],
} satisfies PluginDefinition;
