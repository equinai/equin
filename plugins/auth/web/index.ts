import { accountsPane, accountPane } from "./panes";
import { Auth } from "./slots";
import { Core } from "@plugins/framework/plugins/web-sdk/core";
import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { PermissionProbes } from "./components/permission-probes";

export { Auth } from "./slots";
export type {
  AuthProviderContribution,
  AuthIntegrationContribution,
  AuthPermissionContribution,
  IntegrationStatus,
} from "./slots";
export { accountsPane, accountPane, useAccountName } from "./panes";
export { useAuthState, useAccountStatus, useScopeAccess } from "./hooks";
export type { ScopeAccess } from "./hooks";
export { ConnectButton } from "./components/connect-button";
export { GrantAccessButton } from "./components/grant-access-button";
export type { ConnectButtonProps } from "./components/connect-button";
export { startConnectFlow, disconnect, currentWorktreeName } from "./connect";
export type { ConnectArgs, ConnectResult } from "./connect";
export { useDeclaredPermissions } from "./components/permission-probes";
export type { DeclaredPermissions } from "./internal/declared-permissions";

export default {
  collapsed: true,
  description:
    "Shared authentication infrastructure (OAuth 2.0, API keys, password sign-in). Exposes the Accounts pane — a DataView of every provider (Auth.Provider) and non-provider setup surface (Auth.Integration), grouped by service, each row opening one account pane to the right (header, account, and the row's setup inline — a provider's setup wizard, OAuth client steps or sign-in form; an integration's own setup) — and the Settings app surfaces the Account entry. Features define the OAuth permissions they use (defineOAuthPermission, contributed as Auth.Permission, read as the enabled set by useDeclaredPermissions through one always-mounted probe per gated permission at Core.Root): a need is known the build it lands in, not when it first asks for a token — and no access read, grant button or scoped token takes bare scopes.",
  loadBearing: true,
  contributions: [
    // "each": wherever auth is held — the page root and every plugin scope —
    // so the declared set is never left pending for want of its probes.
    Core.Root({ component: PermissionProbes, scope: "each" }),
  ],
  slots: {
    ...Auth,
    accounts: accountsPane,
    "accounts-account": accountPane,
  },
} satisfies PluginDefinition;
