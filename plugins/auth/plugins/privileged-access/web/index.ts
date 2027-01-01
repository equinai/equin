import {
  Core,
  type PluginDefinition,
} from "@plugins/framework/plugins/web-sdk/core";
import { Pane } from "@plugins/primitives/plugins/pane/web";
import { Settings } from "@plugins/apps/plugins/settings/plugins/shell/web";
import { ConfigV2 } from "@plugins/config_v2/web";
import { IdKinds } from "@plugins/ids/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import {
  permissionPromptsConfig,
  privilegedAuditIdKind,
  privilegedGrantIdKind,
} from "../core";
import { privilegedAccessPane, privilegedGrantPane } from "./panes";
import { PermissionSettings } from "./slots";
import { LiveWritesBanner } from "./components/live-writes-banner";
import { HealthReport } from "@plugins/shell/plugins/health-report/web";
import {
  DenyAllRequests,
  OpenWindowActions,
  OpenWindowDetail,
  requestsTitle,
  useOpenWindowRows,
} from "./components/open-windows-row";

export { GrantCard } from "./components/grant-card";
export { privilegedGrantPane } from "./panes";
export { PermissionSettings } from "./slots";

export default {
  description:
    "Settings → Permissions: what agents may ask the user for. Main's write gate — the enforce switch (off by default: watch mode); every request and grant (each a GrantCard: Approve — a click, or Touch ID for a signed one, whose first Approve makes the passkey — \"Always allow\" where the permission offers it, or Deny, then where it is recorded, each write main counts and Close now); the declared permissions with their level, which the user may raise to Touch ID, never lower; what a permission's plugin adds below them (PermissionSettings.Section: the always-allowed folders); the approver passkeys (add a recovery or another approving passkey, remove one: each signed by an existing one), the audit, and the watch list of writes main would refuse; one grant's card as its own pane (privilegedGrantPane, grant/:grantId), what a pgr-… id opens. GrantCard is also what the transcript draws for a request_permission call. No surface names a permission: its words are the grant's own, the rest is the registry's (privileged-access.permissions). On an agent checkout, a banner over the whole page while the user let it write to one of their real accounts (privileged-access.account-windows): the account, until when, and how many writes went through. The health report's agent permissions: one row per grant an agent is waiting on (attention, a request: drawn first in the report's requests card, its one-line reason and length on the row with Deny / Approve — a plain click, or a fingerprint for one Touch ID — and Deny all once several wait) or holds open (info, with a shield mark on the dot: its one-line reason and time left on the row); expanded, who asked, what it grants and where it is recorded, an open one with its time bar and Close now; nothing while none is asked for or open.",
  slots: { privilegedAccessPane, privilegedGrantPane, ...PermissionSettings },
  contributions: [
    ConfigV2.WebRegister({ descriptor: permissionPromptsConfig }),
    Pane.Register({ pane: privilegedAccessPane }),
    Pane.Register({ pane: privilegedGrantPane }),
    IdKinds.Kind({ kind: privilegedGrantIdKind }),
    IdKinds.Kind({ kind: privilegedAuditIdKind }),
    Core.Root({ component: LiveWritesBanner, scope: "page" }),
    HealthReport.Row({
      kind: "set",
      id: "privileged-windows",
      title: "Agent permissions",
      useRows: useOpenWindowRows,
      actions: OpenWindowActions,
      component: OpenWindowDetail,
      // A grant an agent waits on is a request: drawn first, in one card.
      requests: { title: requestsTitle, actions: DenyAllRequests },
    }),
    Settings.Sidebar({
      id: "privileged-access",
      title: "Permissions",
      icon: symbol("shield"),
      opens: { pane: privilegedAccessPane, params: {} },
    }),
  ],
} satisfies PluginDefinition;
