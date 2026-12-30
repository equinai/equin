import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Pane } from "@plugins/primitives/plugins/pane/web";
import { DebugApp } from "@plugins/apps/plugins/debug/plugins/shell/web";
import { HealthReport } from "@plugins/shell/plugins/health-report/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { billingPane, meterPane } from "./panes";
import { OpenBillingAction } from "./components/open-billing-action";
import { useBillingHealth } from "./internal/health";

export default {
  description:
    "Debug → Subscriptions & quotas: every meter of billing.meters (integrations/billing) — per-currency totals (subscriptions a month when a meter reads one, credits left, pay-as-you-go spend, how many need a look, opening the worst), then a DataView whose views slice the one collection (Needs attention — the default —, All by provider, Credits, Free tiers, Spend), and a detail pane per meter: the reading, a counted quota's period against its cap with its pace to the reset and its earlier periods, where the value comes from (a live meter: when it was read and how often, or why its read failed with its last reading marked old — never a zero), Open provider billing, Refresh now and I don't use this / I use this for a live meter (one equin holds no credential for reads Not set up, with the setup step). No value is ever typed in. Plus the health report's Billing row: the worst meter's status (a failed live read is attention; one not read yet or not set up is not). A pure consumer of the generic collection: it never names a provider.",
  contributions: [
    Pane.Register({ pane: billingPane }),
    Pane.Register({ pane: meterPane }),
    DebugApp.Sidebar({
      id: "billing",
      title: "Subscriptions & quotas",
      icon: symbol("payments"),
      opens: { pane: billingPane, params: {} },
    }),
    HealthReport.Row({
      kind: "status",
      id: "billing",
      title: "Billing",
      useStatus: useBillingHealth,
      actions: OpenBillingAction,
    }),
  ],
  slots: {
    billing: billingPane,
    meter: meterPane,
  },
} satisfies PluginDefinition;
