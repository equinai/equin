import {
  sinkHandler,
  type ServerPluginDefinition,
} from "@plugins/framework/plugins/server-core/core";
import { db } from "@plugins/database/server";
import { mainWriteAuthority } from "@plugins/infra/plugins/endpoints/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { Trigger } from "@plugins/infra/plugins/events/server";
import { IdKinds } from "@plugins/ids/server";
import { conversationStatusChanged } from "@plugins/tasks/plugins/tasks-core/server";
import {
  readAccountWindows,
  recordAccountWrite,
  permissionPromptsConfig,
  bootstrapApprover,
  changeApprovers,
  privilegedAuditIdKind,
  privilegedGrantIdKind,
  setMainWriteEnforce,
  setPermissionLevel,
} from "../core";
import { permissionsSection } from "./internal/system-prompt";
import { recordMainWriteDetached } from "./internal/record";
import { decideMainWrite, mainWrite } from "./internal/main-write";
import { accountWrite } from "./internal/account-write";
import { Permissions } from "./internal/permissions";
import { approversChanged, grantClosed } from "./internal/tables-events";
import {
  mainWriteGateServed,
  mainWriteWatchServed,
  privilegedApproversServed,
  privilegedAuditServed,
  privilegedGrantsServed,
  privilegedPermissionsServed,
} from "./internal/resources";
import {
  handleBootstrapApprover,
  handleChangeApprovers,
  handleSetEnforce,
  handleSetPermissionLevel,
} from "./internal/handlers";
import {
  releasePermissionTool,
  requestPermissionTool,
} from "./internal/mcp-tools";
import {
  handleReadAccountWindows,
  handleRecordAccountWrite,
} from "./internal/account-windows";
import {
  approverChangesRetention,
  auditRetention,
  closeOnSessionEndJob,
  expireWindowJob,
  watchRetention,
} from "./internal/jobs";

export { expireWindowJob } from "./internal/jobs";
export {
  readGrant,
  readLiveGrant,
  closeGrant,
  closeConversationGrants,
  releaseCall,
} from "./internal/grants";
export {
  definePermission,
  findPermission,
  notifyGrantsChanged,
  Permissions,
  type AnyPermission,
  type AtNextStart,
  type GrantRecord,
  type OneAct,
  type OpenedGrant,
  type Permission,
  type PermissionAsker,
  type PermissionDecision,
  type PermissionDeclaration,
  type PermissionLifetime,
  type ResolvedScope,
} from "./internal/permissions";
export { recordAlwaysRemoved } from "./internal/audit";
export { notifyGrantRequested } from "./internal/mcp-tools";
export {
  listApprovers,
  listDeliverableApproverChanges,
  type DeliverableApproverChange,
} from "./internal/approvers";
export {
  approversChanged,
  grantClosed,
  type ApproversChangedPayload,
  type GrantClosedPayload,
} from "./internal/tables-events";
export {
  approveGrant,
  denyGrant,
  type ApprovePorts,
  type OpenedWindow,
} from "./internal/approve";
export { refusedAs409 } from "./internal/handlers";
export { requireUserBrowser } from "./internal/user-browser";
export { expectedSite } from "./internal/site";

export default {
  description:
    "The permission registry: a permission (something an agent cannot do by default) is declared once by the plugin that enforces it (definePermission: its level — noted, approved by a click or signed with Touch ID, which the user may raise to Touch ID in Settings, never lower — its scope schema, the line the user reads, its lifetime, what it signs) and contributed (Permissions.Permission); every agent is told at its start to ask for one rather than hand the user a command (the `permissions` system-prompt section, its words a config); the two MCP tools request_permission / release_permission ask for and hand back any of them, and a grant (privileged_grants: permission, scope, level, one waiting or open per conversation and permission) closes on hand-back, the conversation closing, its time running out or the user's Close now. Approver passkeys (privileged_approvers: the first trusted on first use, every later change an approvers.change statement signed by an existing primary or recovery passkey) sign each signed grant's statement, and the audit (privileged_audit) records every step, each served live; the switch, approver and level endpoints answer only the user's own browser. Declares and enforces two permissions itself. main.write, main's write gate's authority: every owner-only write on main no browser of the user's sent is allowed with an open grant's token (x-equin-grant; counted and audited), else listed in main_write_watch and, once the user switched the gate to enforce (main_write_gate, off by default), refused. account.write, live writes to one of the user's real accounts from one agent checkout: each write asked of main by central (POST …/account-writes) and counted and audited before central hands that checkout the account's own token; main announces every change to the checkout's backend (…/account-windows/changed), whose machine half serves its banner's value.",
  contributions: [
    ConfigV2.Register({ descriptor: permissionPromptsConfig }),
    permissionsSection,
    ...mainWriteWatchServed.declare,
    ...privilegedGrantsServed.declare,
    ...privilegedApproversServed.declare,
    ...privilegedAuditServed.declare,
    ...mainWriteGateServed.declare,
    ...privilegedPermissionsServed.declare,
    IdKinds.Kind({ kind: privilegedGrantIdKind }),
    IdKinds.Kind({ kind: privilegedAuditIdKind }),
    // The two permissions this plugin enforces itself (main's gate, central's
    // question for an account write), declared as any other plugin's are.
    Permissions.Permission(mainWrite),
    Permissions.Permission(accountWrite),
    Trigger({
      on: conversationStatusChanged,
      do: closeOnSessionEndJob,
      with: {},
      oneShot: false,
    }),
  ],
  register: [
    grantClosed,
    approversChanged,
    requestPermissionTool,
    releasePermissionTool,
    expireWindowJob,
    closeOnSessionEndJob,
    watchRetention,
    auditRetention,
    approverChangesRetention,
  ],
  httpRoutes: {
    [bootstrapApprover.route]: handleBootstrapApprover,
    [changeApprovers.route]: handleChangeApprovers,
    [setMainWriteEnforce.route]: handleSetEnforce,
    [setPermissionLevel.route]: handleSetPermissionLevel,
    [recordAccountWrite.route]: handleRecordAccountWrite,
    [readAccountWindows.route]: handleReadAccountWindows,
  },
  // Attached by the framework in every boot mode: with none attached the gate
  // refuses (fails closed).
  sinkHandlers: [
    sinkHandler(
      mainWriteAuthority,
      () => (ask) => decideMainWrite(db, ask, recordMainWriteDetached),
    ),
  ],
} satisfies ServerPluginDefinition;
