import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { HealthReport } from "@plugins/shell/plugins/health-report/web";
import { useAccountsHealth } from "./internal/use-accounts-health";
import {
  AccountsGapDetail,
  AccountsReconnect,
} from "./components/accounts-health-parts";

export default {
  description:
    "The health report's Accounts row: attention while a connected account does not grant what main's features need — declared at push (every enabled Auth.Permission, named by its feature) ∪ asked at runtime as a net (central's `ungranted.main`, named by scope) — or the read-only access agent worktrees are narrowed to, or refused its last refresh, with a Reconnect per account; unknown, never ok, until the declared set is known. Generic over every provider.",
  contributions: [
    HealthReport.Row({
      kind: "status",
      id: "accounts",
      title: "Accounts",
      useStatus: useAccountsHealth,
      component: AccountsGapDetail,
      remedy: AccountsReconnect,
    }),
  ],
} satisfies PluginDefinition;
