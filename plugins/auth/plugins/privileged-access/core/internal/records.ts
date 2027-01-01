import { z } from "zod";
import { nullable, type FieldsRecord } from "@plugins/fields/core";
import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";
import { dateField } from "@plugins/fields/plugins/date/plugins/config/core";
import { intField } from "@plugins/fields/plugins/int/plugins/config/core";
import {
  enumTextField,
  textField,
} from "@plugins/fields/plugins/text/plugins/config/core";
import { defineIdKind, idKindField, type IdOf } from "@plugins/ids/core";
import { entityRef } from "@plugins/infra/plugins/entities/core";
import { defineEndpoint } from "@plugins/infra/plugins/endpoints/core";
import {
  liveCollection,
  liveValue,
  type LiveRowsCollection,
} from "@plugins/network/plugins/live/core";
import {
  cappedList,
  cappedRecord,
  wholeList,
} from "@plugins/packages/plugins/list-bound/core";
import { jsonField } from "@plugins/fields/plugins/json/plugins/config/core";
import { GRANT_USES, SignedScopeSchema } from "./statement";
import {
  conversationIdKind,
  taskIdKind,
} from "@plugins/tasks/plugins/task-ids/core";

/** A privileged grant (`privileged_grants.id`), minted by `request_permission`. */
export const privilegedGrantIdKind = defineIdKind({
  prefix: "pgr",
  label: "Privileged grant",
});
export type PrivilegedGrantId = IdOf<typeof privilegedGrantIdKind>;

/** One line of the privileged-access audit (`privileged_audit.id`). */
export const privilegedAuditIdKind = defineIdKind({
  prefix: "pau",
  label: "Privileged audit entry",
});

/**
 * The window every permission declared so far uses: the default an agent asks
 * for, and the most it may ask for. A permission declares its own
 * (`lifetime`); these are the values main, account and box windows share.
 */
export const WINDOW_DEFAULT_MINUTES = 60;
export const WINDOW_MAX_MINUTES = 12 * 60;
/** Approver passkeys main holds at most: the live list is read whole under it. */
export const APPROVERS_MAX = 20;
/**
 * How long a signed `approvers.change` may be applied: main applies it at
 * once, and each deployed box when main pushes it there
 * (apps/deploy/box-access's approvers push). A box main cannot reach within
 * it learns the change at its next deploy (converge rewrites its approvers).
 */
export const APPROVERS_CHANGE_TTL_MS = 60 * 60_000;
/**
 * The longest reason an agent may give: ONE short line. It is what the user
 * reads before a Touch ID (the health report's row, the request's card) and
 * what the approval signs, so it must read at a glance — the steps and the
 * detail belong in the conversation that asks. A longer one is refused.
 */
export const GRANT_REASON_MAX = 80;
/** The longest note the user may send the agent with a Deny. */
export const GRANT_DENY_NOTE_MAX = 2000;

/**
 * A permission's id: dotted lowercase, `<area>.<name>` (`main.write`,
 * `box.window`, `folder.write`, `guard.rg-replace`). It is a grant's
 * `permission`, and the `kind` of the statement a signed one signs.
 */
export const PERMISSION_ID_RE = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;

/**
 * How much of the user a permission asks for:
 * - `noted` — the agent states a reason and proceeds; nobody is asked (a
 *   guard bypass). Never a grant: a record of its own.
 * - `approved` — the user clicks Approve in their own browser. Stops an
 *   accident, not an agent that forges the click.
 * - `signed` — the user approves with a passkey's signature over the exact
 *   statement; whoever enforces it checks the token or the signature itself.
 */
export const PERMISSION_LEVELS = ["noted", "approved", "signed"] as const;
export type PermissionLevel = (typeof PERMISSION_LEVELS)[number];

/** The levels a grant can have: a noted permission waits on nobody, so it is never one. */
export const GRANT_LEVELS = ["approved", "signed"] as const;
export type GrantLevel = (typeof GRANT_LEVELS)[number];

/**
 * The levels the user may raise a permission to (Settings → Permissions):
 * only Touch ID. Lowering has no spelling: taking the raise back leaves the
 * permission's own level.
 */
export const RAISED_LEVELS = ["signed"] as const;
export type RaisedLevel = (typeof RAISED_LEVELS)[number];

/** How many keys a grant's scope may hold. */
export const GRANT_SCOPE_KEYS_MAX = 16;

/** A grant's scope as stored: its permission's schema says what it holds. */
export const GrantScopeSchema = cappedRecord(z.unknown(), {
  max: GRANT_SCOPE_KEYS_MAX,
});
export type GrantScope = z.infer<typeof GrantScopeSchema>;

/** An auth provider id, as an account window names it (`google`). */
export const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** The longest description of one write (`POST threads.modify 18c…`) the audit keeps. */
export const WRITE_WHAT_MAX = 300;

/**
 * Where a grant stands:
 * - `requested` — the agent asked; waiting on the user;
 * - `open` — approved: its token writes to main until `expiresAt`, unless closed first;
 * - `denied` — the user said no;
 * - `closed` — it was open (or requested) and ended: see `closeReason`.
 */
export const GRANT_STATES = ["requested", "open", "denied", "closed"] as const;
export type GrantState = (typeof GRANT_STATES)[number];

/**
 * Why a grant closed:
 * - `released` — the agent handed it back (`release_permission`);
 * - `session-ended` — its conversation closed;
 * - `expired` — its time ran out;
 * - `user` — the user clicked Close now;
 * - `not-delivered` — approved, but the agent could not be told (its token
 *   or, for an account window, that it is open);
 * - `always` — the user answered "Always allow": nothing is left to ask for,
 *   nor to hand back (a permission whose `atNextStart.always` offers it);
 * - `used` — what was approved once is done, or failed: its `result` says.
 */
export const GRANT_CLOSE_REASONS = [
  "released",
  "session-ended",
  "expired",
  "user",
  "not-delivered",
  "always",
  "used",
] as const;
export type GrantCloseReason = (typeof GRANT_CLOSE_REASONS)[number];

/** How an approval was made: a passkey's signature, or a plain click (an `approved` grant; a signed one only where its permission allows a click while main has no passkey). */
export const APPROVAL_METHODS = ["passkey", "click"] as const;

export const grantFields = {
  id: idKindField(privilegedGrantIdKind),
  conversationId: idKindField(conversationIdKind, { label: "Conversation" }),
  taskId: idKindField(taskIdKind, { label: "Task" }),
  reason: textField({ label: "Reason", primary: true }),
  minutes: intField({ label: "Minutes", filterable: false }),
  state: enumTextField(GRANT_STATES, {
    label: "State",
    options: {
      requested: { label: "Waiting for you" },
      open: { label: "Open" },
      denied: { label: "Denied" },
      closed: { label: "Closed" },
    },
  }),
  closeReason: nullable(
    enumTextField(GRANT_CLOSE_REASONS, {
      label: "Closed because",
      options: {
        released: { label: "Handed back" },
        "session-ended": { label: "Session ended" },
        expired: { label: "Time ran out" },
        user: { label: "Closed by you" },
        "not-delivered": { label: "Not delivered" },
        always: { label: "Always allowed" },
        used: { label: "Done" },
      },
    }),
  ),
  requestedAt: dateField({ label: "Asked", filterable: false }),
  decidedAt: nullable(dateField({ label: "Decided", filterable: false })),
  expiresAt: nullable(dateField({ label: "Expires", filterable: false })),
  closedAt: nullable(dateField({ label: "Closed", filterable: false })),
  approval: nullable(enumTextField(APPROVAL_METHODS, { label: "Approved by" })),
  /** The passkey that signed the approval. */
  approverCredentialId: nullable(textField({ label: "Passkey" })),
  denyNote: nullable(textField({ label: "Note" })),
  /**
   * The approval as signed, kept on a grant that hands no token: the passkey
   * assertion (credential, client data, authenticator data, signature) of
   * `statement`, JSON — what a verifier elsewhere checks (the box, for a box
   * window). Not a secret: it opens nothing by itself.
   */
  assertion: nullable(textField()),
  /** sha256 (hex) of the window's token: the token itself is never stored. */
  tokenSha256: nullable(textField()),
  /** The canonical statement the approval signed (or the click recorded). */
  statement: nullable(textField({ label: "Statement" })),
  writes: intField({ label: "Writes", filterable: false }),
  lastWriteAt: nullable(dateField({ label: "Last write", filterable: false })),
  // Field order is column order: what the registry added comes last.
  /** The permission it grants: its declared id (`main.write`, `box.window`, …). */
  permission: textField({ label: "Permission" }),
  /**
   * What it is granted for, as the permission's `scope` schema holds it
   * (validated when asked and on every typed read: `permission.scopeOf`).
   */
  scope: jsonField({ schema: GrantScopeSchema }),
  /** Who decides it: the permission's level for this scope, or the user's raise, fixed when asked (a raise moves the waiting ones up). */
  level: enumTextField(GRANT_LEVELS, {
    label: "Level",
    options: {
      approved: { label: "A click" },
      signed: { label: "Touch ID" },
    },
  }),
  /** The grant in a few words, as its id chip reads it ("Write to main"): the permission's `title` for this scope, written when asked. */
  title: textField({ label: "What" }),
  /** What it lets the agent do, as a sentence's end ("change main"): the permission's `subject` for this scope, written when asked. */
  subject: textField({ label: "Lets the agent" }),
  /**
   * What its statement signs about the scope (the statement's `scope` minus
   * `notAfter`), written when asked at either level: the browser builds the
   * statement from the row alone. A click records the statement unsigned.
   */
  signedScope: jsonField({ schema: SignedScopeSchema }),
  /** What the approval is good for: a stretch of time, or one act. */
  uses: enumTextField(GRANT_USES, {
    label: "Good for",
    options: {
      window: { label: "A stretch of time" },
      once: { label: "Once" },
    },
  }),
  /**
   * The exact text the user approves (a command, the processes to stop), as
   * the permission's `verbatim` wrote it when asked. Shown whole wherever the
   * grant can be approved; null when its `subject` says everything.
   */
  verbatim: nullable(textField({ label: "Exactly" })),
  /** What came of a `once` grant, as its agent was told; null until it ends. */
  result: nullable(textField({ label: "Result" })),
} satisfies FieldsRecord;

export const privilegedGrantsEntityRef = entityRef(
  "privileged_grants",
  grantFields,
);

/** Every grant, newest first; one by id for its card. Main-only (excluded from forks). */
export const privilegedGrants = liveCollection("privileged-access.grants", {
  // Its list's DataView surface: custom columns sort and filter in SQL.
  scopedColumns: true,
  from: privilegedGrantsEntityRef,
  pick: [
    "permission",
    "level",
    "title",
    "subject",
    "conversationId",
    "taskId",
    "reason",
    "minutes",
    "state",
    "closeReason",
    "requestedAt",
    "decidedAt",
    "expiresAt",
    "closedAt",
    "approval",
    "denyNote",
    "writes",
    "lastWriteAt",
    "uses",
  ],
  carry: {
    pick: [
      "id",
      "statement",
      "approverCredentialId",
      "scope",
      "signedScope",
      "verbatim",
      "result",
    ],
  },
  id: "id",
  sortable: ["requestedAt"],
  default: { orderBy: [["requestedAt", "desc"]], limit: 50 },
  maxLimit: 500,
});
export type PrivilegedGrantRow =
  typeof privilegedGrants extends LiveRowsCollection<infer R> ? R : never;

/** What an approver may sign: a `primary` signs grants and approver changes; a `recovery` one only approver changes. */
export const APPROVER_ROLES = ["primary", "recovery"] as const;
export type ApproverRole = (typeof APPROVER_ROLES)[number];

export const approverFields = {
  /** The WebAuthn credential id, base64url. */
  credentialId: textField({ label: "Credential" }),
  /** The credential's public key: SubjectPublicKeyInfo DER, base64url (ES256). */
  publicKey: textField(),
  role: enumTextField(APPROVER_ROLES, {
    label: "Role",
    options: {
      primary: { label: "Approves" },
      recovery: { label: "Recovery only" },
    },
  }),
  /** The relying party the passkey was made for (the host it lives on). */
  rpId: textField({ label: "Site" }),
  label: textField({ label: "Name", primary: true }),
  addedAt: dateField({ label: "Added", filterable: false }),
  lastUsedAt: nullable(dateField({ label: "Last used", filterable: false })),
} satisfies FieldsRecord;

export const privilegedApproversEntityRef = entityRef(
  "privileged_approvers",
  approverFields,
);

/** Every approver passkey (a handful). */
export const privilegedApprovers = liveCollection(
  "privileged-access.approvers",
  {
    // Its list's DataView surface: custom columns sort and filter in SQL.
    scopedColumns: true,
    from: privilegedApproversEntityRef,
    pick: ["role", "rpId", "label", "addedAt", "lastUsedAt"],
    carry: { pick: ["credentialId"] },
    id: "credentialId",
    sortable: ["addedAt"],
    default: { orderBy: [["addedAt", "asc"]], limit: 20 },
    maxLimit: 40,
  },
);
export type PrivilegedApproverRow =
  typeof privilegedApprovers extends LiveRowsCollection<infer R> ? R : never;

export const AUDIT_EVENTS = [
  "approver.added",
  "approver.removed",
  "grant.requested",
  "grant.approved",
  "grant.denied",
  "grant.closed",
  "write.allowed",
  "write.refused",
  "enforce.changed",
  "level.changed",
  "always.removed",
] as const;
export type AuditEvent = (typeof AUDIT_EVENTS)[number];

export const auditFields = {
  id: idKindField(privilegedAuditIdKind),
  at: dateField({ label: "When", filterable: false }),
  event: enumTextField(AUDIT_EVENTS, { label: "Event" }),
  grantId: nullable(idKindField(privilegedGrantIdKind, { label: "Grant" })),
  /** One line saying what happened (a route, a passkey's name, a reason). */
  detail: textField({ label: "Detail", primary: true }),
  /** An approvers.change nonce, refused once seen. */
  nonce: nullable(textField()),
} satisfies FieldsRecord;

export const privilegedAuditEntityRef = entityRef(
  "privileged_audit",
  auditFields,
);

/** The audit, newest first. */
export const privilegedAudit = liveCollection("privileged-access.audit", {
  // Its list's DataView surface: custom columns sort and filter in SQL.
  scopedColumns: true,
  from: privilegedAuditEntityRef,
  pick: ["at", "event", "grantId", "detail"],
  carry: { pick: ["id"] },
  id: "id",
  sortable: ["at"],
  default: { orderBy: [["at", "desc"]], limit: 100 },
  maxLimit: 500,
});

/**
 * Every approvers.change main applied, as signed: what main pushes to each
 * deployed box (apps/deploy/box-access), which verifies the signature itself.
 * Kept 30 days, past any change's {@link APPROVERS_CHANGE_TTL_MS}; not served
 * live. Not a secret: a signed change only does what it says.
 */
export const approverChangeFields = {
  /** The statement's grantId: `nonce-<32 hex>`. */
  nonce: textField(),
  /** The canonical statement the passkey signed. */
  statement: textField(),
  /** The signing passkey's assertion, each binary part base64url. */
  credentialId: textField(),
  clientDataJSON: textField(),
  authenticatorData: textField(),
  signature: textField(),
  issuedAt: dateField({ filterable: false }),
  expiresAt: dateField({ filterable: false }),
  appliedAt: dateField({ filterable: false }),
} satisfies FieldsRecord;

export const privilegedApproverChangesEntityRef = entityRef(
  "privileged_approver_changes",
  approverChangeFields,
);

/**
 * The one row of the gate's switch (`gate = "main"`): a name, not a record id —
 * the switch is a singleton, never minted.
 */
export const GATE_ROW_ID = "main";

export const gateFields = {
  gate: textField(),
  /** Refuse (true) or only list (false) a tool's write on main without an open window. */
  enforce: boolField({ label: "Enforce" }),
  changedAt: dateField({ label: "Changed", filterable: false }),
} satisfies FieldsRecord;

export const mainWriteGateEntityRef = entityRef("main_write_gate", gateFields);

/** The gate's switch, one row (absent = never switched: watch mode). */
export const mainWriteGate = liveCollection("privileged-access.gate", {
  from: mainWriteGateEntityRef,
  pick: ["enforce", "changedAt"],
  carry: { pick: ["gate"] },
  id: "gate",
  sortable: ["changedAt"],
  default: { orderBy: [["changedAt", "desc"]], limit: 1 },
  maxLimit: 2,
});

// ── The registry, as the web reads it ──────────────────────────────────────

/**
 * The permissions whose level the user raised, by id. No row: the permission's
 * own level. Main's own, like every record here.
 */
export const permissionLevelFields = {
  permission: textField({ label: "Permission" }),
  level: enumTextField(RAISED_LEVELS, { label: "Raised to" }),
  changedAt: dateField({ label: "Changed", filterable: false }),
} satisfies FieldsRecord;

export const privilegedPermissionLevelsEntityRef = entityRef(
  "privileged_permission_levels",
  permissionLevelFields,
);

/** One declared permission, as Settings lists it and a grant's card reads it. */
export const PermissionInfoSchema = z.object({
  id: z.string(),
  /** What it unlocks, in one line for the user. */
  summary: z.string(),
  /** Its declared level; `by-scope` when it depends on what is asked. */
  declared: z.enum([...PERMISSION_LEVELS, "by-scope"]),
  /** The user's raise, or null. */
  raised: z.enum(RAISED_LEVELS).nullable(),
  /** Whether the user may raise it: it is not always signed already, and never noted. */
  raisable: z.boolean(),
  /**
   * Where what happens under a grant is kept: `writes` (main counts and audits
   * each one), a sentence naming somewhere else, or null (only its request and
   * its answer are recorded).
   */
  recorded: z
    .union([z.literal("writes"), z.object({ elsewhere: z.string() })])
    .nullable(),
  /** A signed permission a click may still approve while main has no passkey (the server decides). */
  clickWhileNoPasskey: z.boolean(),
  /** Whether a click may answer a request of it for good: "Always allow". */
  always: z.boolean(),
  /** The launcher applies it as the agent starts, so a turn already running keeps it past its close. */
  atNextStart: z.boolean(),
});
export type PermissionInfo = z.infer<typeof PermissionInfoSchema>;

/** Every permission this build declares, with the user's raise: the registry the card, the health report and Settings read. */
export const privilegedPermissions = liveValue(
  "privileged-access.permissions",
  {
    schema: wholeList(PermissionInfoSchema, {
      reason: "one entry per permission the code declares",
    }),
  },
);

/** Raise a permission to Touch ID, or take the raise back (null). */
export const setPermissionLevel = defineEndpoint({
  route: "POST /api/privileged-access/permissions/:permission/level",
  body: z.object({ level: z.enum(RAISED_LEVELS).nullable() }),
});

// ── Writes ─────────────────────────────────────────────────────────────────

/** A WebAuthn assertion, each binary part base64url. */
export const PasskeyProofSchema = z.object({
  kind: z.literal("passkey"),
  credentialId: z.string().min(1),
  clientDataJSON: z.string().min(1),
  authenticatorData: z.string().min(1),
  signature: z.string().min(1),
});
export type PasskeyProof = z.infer<typeof PasskeyProofSchema>;

export const ApproveGrantBodySchema = z.object({
  /** The canonical statement the browser built (and signed). */
  statement: z.string().min(1),
  proof: z.discriminatedUnion("kind", [
    PasskeyProofSchema,
    z.object({
      kind: z.literal("click"),
      /** "Always allow": for every agent, until the user takes it back. A passkey signs one window, never this. */
      always: z.literal(true).optional(),
    }),
  ]),
});
export type ApproveGrantBody = z.infer<typeof ApproveGrantBodySchema>;

/** What an approval did. */
export const ApproveGrantResponseSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("opened"), expiresAt: z.string() }),
  /** Allowed for good: nothing is open, the agents simply may. */
  z.object({ kind: z.literal("always") }),
  /** Approved, but the agent could not be told: the window is closed again. */
  z.object({ kind: z.literal("not-delivered"), message: z.string() }),
]);

/**
 * Approve a requested grant: the browser's statement and its proof. Delivers
 * the window's token to the agent (an event turn), so it needs the computer.
 */
export const approveGrant = defineEndpoint({
  route: "POST /api/privileged-access/grants/:grantId/approve",
  body: ApproveGrantBodySchema,
  response: ApproveGrantResponseSchema,
  needsMachine: { feature: "Approving an agent's request" },
});

/** Deny a requested grant (with an optional note the agent reads). */
export const denyGrant = defineEndpoint({
  route: "POST /api/privileged-access/grants/:grantId/deny",
  body: z.object({ note: z.string().max(GRANT_DENY_NOTE_MAX).optional() }),
  needsMachine: { feature: "Answering an agent's request" },
});

/** Close an open window now (the user's Close now). The agent is told. */
export const closeGrant = defineEndpoint({
  route: "POST /api/privileged-access/grants/:grantId/close",
  needsMachine: { feature: "Closing an agent's permission" },
});

/**
 * Register the FIRST approver passkey (`navigator.credentials.create`), only
 * while none exists: every later change is an `approvers.change` statement
 * signed by an existing one.
 */
export const bootstrapApprover = defineEndpoint({
  route: "POST /api/privileged-access/approvers/bootstrap",
  body: z.object({
    credentialId: z.string().min(1),
    publicKey: z.string().min(1),
    clientDataJSON: z.string().min(1),
    authenticatorData: z.string().min(1),
    label: z.string().min(1).max(200),
  }),
});

/** Add or remove an approver: an `approvers.change` statement signed by an existing approver. */
export const changeApprovers = defineEndpoint({
  route: "POST /api/privileged-access/approvers/change",
  body: z.object({
    statement: z.string().min(1),
    /** The new passkey's name and its registration, when the statement adds one. */
    added: z
      .object({
        label: z.string().min(1).max(200),
        clientDataJSON: z.string().min(1),
        authenticatorData: z.string().min(1),
      })
      .optional(),
    proof: PasskeyProofSchema,
  }),
});

// ── Account windows (account.write) ────────────────────────────────────────

/** Central's question for a checkout's write to an account: its window's answer. */
export const AccountWriteAnswerSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("allow"),
    grantId: z.string(),
    expiresAt: z.string(),
  }),
  z.object({ kind: z.literal("refuse"), message: z.string() }),
]);
export type AccountWriteAnswer = z.infer<typeof AccountWriteAnswerSchema>;

/**
 * Central asks main, before it hands an agent checkout an account's own token
 * for one write: allowed only while the user's `account.write` window for that
 * checkout and provider is open — and then the write is counted and audited
 * here, before the token leaves central. So every live write is logged, and a
 * write nobody named never gets a write-capable token.
 */
export const recordAccountWrite = defineEndpoint({
  route: "POST /api/privileged-access/account-writes",
  body: z.object({
    checkout: z.string().min(1).max(200),
    providerId: z.string().regex(PROVIDER_ID_RE),
    what: z.string().min(1).max(WRITE_WHAT_MAX),
  }),
  response: AccountWriteAnswerSchema,
  internal: { why: "central → main: no browser asks for an account window" },
  agentWrite: "privileged-window",
});

/** One open account window, as the checkout it is for shows it. */
export const AccountWindowSchema = z.object({
  grantId: z.string(),
  providerId: z.string(),
  reason: z.string(),
  expiresAt: z.string(),
  writes: z.number().int(),
});
export type AccountWindow = z.infer<typeof AccountWindowSchema>;

/** At most one waiting or open grant per conversation and permission: a checkout's open windows stay few. */
export const ACCOUNT_WINDOWS_MAX = 20;

export const AccountWindowsSchema = z.object({
  windows: cappedList(AccountWindowSchema, { max: ACCOUNT_WINDOWS_MAX }),
});
export type AccountWindows = z.infer<typeof AccountWindowsSchema>;

/** The open account windows of one checkout (main's answer; read by that checkout's backend). */
export const readAccountWindows = defineEndpoint({
  route: "GET /api/privileged-access/account-windows/:checkout",
  response: AccountWindowsSchema,
});

/**
 * Main tells a checkout's backend that one of its account windows opened,
 * closed or wrote: it reads them again (its banner is live from that).
 */
export const accountWindowsChanged = defineEndpoint({
  route: "POST /api/privileged-access/account-windows/changed",
  internal: { why: "main → an agent checkout's backend: no browser sends it" },
  needsMachine: { feature: "Showing live writes to your real accounts" },
});

/**
 * THIS backend's open account windows — the banner an agent checkout's app
 * shows while live writes to a real account are on. Empty on main (main is
 * the user's own app: no window applies to it).
 */
export const accountWindowsHere = liveValue(
  "privileged-access.account-windows",
  {
    schema: AccountWindowsSchema,
    // Main's records, read across the gateway: a host with no computer (the
    // website's in-browser demo) has no real account to write to and no main
    // to ask — it answers unavailable, which the banner draws as nothing.
    needsMachine: { feature: "Showing live writes to your real accounts" },
  },
);

/** Switch the gate between watch (false) and enforce (true). */
export const setMainWriteEnforce = defineEndpoint({
  route: "POST /api/privileged-access/enforce",
  body: z.object({ enforce: z.boolean() }),
});
