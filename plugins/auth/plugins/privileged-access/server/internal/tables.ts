import { sql } from "drizzle-orm";
import { check, index, uniqueIndex } from "drizzle-orm/pg-core";
import {
  defineEntity,
  defaultNow,
} from "@plugins/infra/plugins/entities/server";
import {
  mainWriteGateEntityRef,
  mainWriteWatchEntityRef,
  privilegedApproverChangesEntityRef,
  privilegedApproversEntityRef,
  privilegedAuditEntityRef,
  privilegedGrantsEntityRef,
  privilegedPermissionLevelsEntityRef,
} from "../../core";

// Main's write-gate watch list (phase 1 of
// research/2026-11-27-global-main-write-gate-privileged-access.md): one row
// per (method, route, caller, user agent), keyed by `watchKey` of those four,
// so the recorder upserts one row with one conflict target. Bounded by what
// keys it: the routes main serves × two callers × the user agents that call
// them (each cut to USER_AGENT_MAX).
const mainWriteWatch = defineEntity(mainWriteWatchEntityRef, {
  primaryKey: "key",
  columns: {
    count: { default: 0 },
    firstSeenAt: { default: defaultNow() },
    lastSeenAt: { default: defaultNow() },
  },
  indexes: (t) => [
    // The list's default order and its keyset pages.
    index("main_write_watch_last_seen_at_idx").on(t.lastSeenAt.desc(), t.key),
  ],
});

// drizzle-kit schema-glob discovery.
export const _mainWriteWatch = mainWriteWatch.table;

// Phase 2: the privileged-access primitive (approvers, grants, audit) and the
// gate's switch. Main's own records: excluded from forks (machine/internal/fork.ts), so
// a worktree starts with none and its passkeys (made for its own host) never
// mix with main's.

const grants = defineEntity(privilegedGrantsEntityRef, {
  primaryKey: "id",
  columns: {
    // No FK to the conversation or task: the record of who held access to
    // main outlives them.
    requestedAt: { default: defaultNow() },
    writes: { default: 0 },
    uses: { default: "window" },
  },
  indexes: (t) => [
    index("privileged_grants_requested_at_idx").on(t.requestedAt.desc(), t.id),
    // The gate finds a window by its token's hash.
    uniqueIndex("privileged_grants_token_idx").on(t.tokenSha256),
    // One live (waiting or open) grant per conversation and permission,
    // even when two requests race past requestGrant's read.
    uniqueIndex("privileged_grants_live_per_conversation_permission_idx")
      .on(t.conversationId, t.permission)
      .where(sql`${t.state} IN ('requested', 'open')`),
    // Whoever enforces a permission elsewhere finds its open grants here
    // (central's question for a checkout's write): few rows are ever open.
    index("privileged_grants_open_by_permission_idx")
      .on(t.permission)
      .where(sql`${t.state} = 'open'`),
    check(
      "privileged_grants_close_reason_iff_closed",
      sql`(${t.state} = 'closed') = (${t.closeReason} IS NOT NULL)`,
    ),
    // An open grant has its end and what proves it. Signed: exactly one of
    // its bearer token's hash (a `credential: "token"` permission) and the
    // assertion as signed (every other). Approved by a click: never an
    // assertion, so no row says it was signed. What its scope holds is its
    // permission's schema's (permissions.ts), not a constraint here: a new
    // permission adds no column.
    check(
      "privileged_grants_open_has_proof",
      sql`${t.state} <> 'open' OR (${t.expiresAt} IS NOT NULL AND CASE WHEN ${t.level} = 'approved' THEN ${t.assertion} IS NULL ELSE num_nonnulls(${t.tokenSha256}, ${t.assertion}) = 1 END)`,
    ),
  ],
});
export const _privilegedGrants = grants.table;

const approvers = defineEntity(privilegedApproversEntityRef, {
  primaryKey: "credentialId",
  columns: { addedAt: { default: defaultNow() } },
});
export const _privilegedApprovers = approvers.table;

const audit = defineEntity(privilegedAuditEntityRef, {
  primaryKey: "id",
  columns: { at: { default: defaultNow() } },
  indexes: (t) => [
    index("privileged_audit_at_idx").on(t.at.desc(), t.id),
    // An approvers.change nonce is used once.
    uniqueIndex("privileged_audit_nonce_idx").on(t.nonce),
  ],
});
export const _privilegedAudit = audit.table;

// Every approvers.change main applied, as signed: pushed to each deployed
// box (apps/deploy/box-access) until it expires; 30 days (jobs.ts).
const approverChanges = defineEntity(privilegedApproverChangesEntityRef, {
  primaryKey: "nonce",
  indexes: (t) => [
    // The push reads the unexpired ones in issue order; retention by appliedAt.
    index("privileged_approver_changes_expires_at_idx").on(t.expiresAt),
    index("privileged_approver_changes_applied_at_idx").on(t.appliedAt),
  ],
});
export const _privilegedApproverChanges = approverChanges.table;

const gate = defineEntity(mainWriteGateEntityRef, {
  primaryKey: "gate",
  columns: { changedAt: { default: defaultNow() } },
  indexes: (t) => [check("main_write_gate_one_row", sql`${t.gate} = 'main'`)],
});
export const _mainWriteGate = gate.table;

// The permissions the user raised to Touch ID (Settings → Permissions): one
// row each, keyed by the declared id.
const permissionLevels = defineEntity(privilegedPermissionLevelsEntityRef, {
  primaryKey: "permission",
  columns: { changedAt: { default: defaultNow() } },
});
export const _privilegedPermissionLevels = permissionLevels.table;
