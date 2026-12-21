# privileged-access

Main's write gate and who may unlock it. Design:
[`research/2026-11-27-global-main-write-gate-privileged-access.md`](../../../../research/2026-11-27-global-main-write-gate-privileged-access.md).

## The gate (phase 2: enforceable, off by default)

On main's backend `infra/endpoints`' `agentWriteGate` asks
`mainWriteAuthority` (a request sink this plugin handles, `sinkHandlers`)
about every owner-only write no browser of the user's sent (`writeCallerOf`
says `tool` / `unknown`), on a route declaring no `agentWrite`, and about the
agent browser's write when it carries a window token. With no authority
attached the gate refuses (fails closed). `decideMainWrite`
(`server/internal/grants.ts`):

- **A token** (`x-equin-grant`): allowed while its window is open and
  unexpired — `writes` / `lastWriteAt` bumped, a `write.allowed` audit line
  (method, path, caller). A closed, expired or unknown token is refused saying
  why, even in watch mode.
- **No token**: listed in `main_write_watch` (as in phase 1), and refused
  (`403 main-write-refused`, `mainWriteRefusedMessage`) only while
  `main_write_gate.enforce` is on — the switch in Settings → Privileged access
  (`POST /api/privileged-access/enforce`). Off by default.
- `unknown` callers (an `Origin` without `Sec-Fetch-Site`) are treated as
  tools: refused under enforce. None seen in phase 1's four days.

## The reason is one line

Every request tool takes a `reason` of at most `GRANT_REASON_MAX` (80)
characters; `requestGrant` refuses a longer one, saying how to shorten it. It
is what the user reads at a glance before a Touch ID — the health report's row
and the request's card — and what the approval signs, so it is a headline of
what will change; the steps and the detail go in the asking conversation,
which the row links to. There is no second, longer field: the line read is
the whole thing signed. A grant asked before the cap is cut on the row and
said whole in its detail.

## In the health report

`web/components/open-windows-row.tsx`: a waiting grant is a request (the
set's `requests`), so the report draws it first, in its requests card, with
Deny / Approve on the row (`useGrantAnswer`, the ceremony the card shares) and
Deny all once several wait — never an Approve all: each approval is its own
Touch ID. An open grant stays in the list with its time left. Unfolded: who
asked, what it grants, where it is recorded; an open one its time bar and
Close now. A Deny from the row sends no note, and a main window's write list
is not on the row: both stay on the request's card (`GrantCard`, in the
transcript and Settings → Privileged access). Exhibit:
`privileged-access/health-rows` (grants live on main only).

## Windows

- `request_main_write({ reason, minutes? })` (MCP, any agent): one grant per
  conversation at a time (asking again answers the waiting / open one); 60
  min default, 12 h cap. A bell notification and the transcript's card
  (`tool-call/plugins/main-write`, drawing `GrantCard`) show it.
- **Approve** (`machine/`, `POST …/grants/:id/approve`): the browser builds
  the `main.write` statement (`core/internal/statement.ts`, JCS-narrowed
  canonical JSON; challenge = its sha256) and signs it with a primary passkey.
  The server rebuilds the statement from the grant and refuses any difference
  (reason, length, agent, site, a time more than 5 min off). It opens the
  window (only the token's sha256 is stored in the grant), enqueues
  `privileged-access.window-expire` for its expiry, then types the token into
  the conversation that asked (`tellAgent`: only while it is still its task's
  agent). A token that could not be delivered (or a delivery that threw)
  closes the window at once. The window ends at the statement's `expiresAt`
  or `minutes` from the server's own clock, whichever is first.
- **The token is in that conversation's transcript** (an event turn), which
  main's database and the session's JSONL keep: another agent reading main's
  transcripts could use it until the window closes. Accepted under the gate's
  threat model (accidents, not a hostile agent); a window is short and closes
  with its session.
- `request_main_write` answers only on main's backend (a worktree's gate asks
  nothing), and a conversation holds one waiting or open grant at a time (a
  partial unique index, so two racing requests cannot both open one).
- A **plain click** approves only while main has no approver passkey at all
  and the browser has no platform authenticator. Once one passkey exists,
  every approval is a signature (a narrowing of D11's option A: on a Mac
  without Touch ID, Chrome's passkey falls back to the Mac password).
- Closes: `release_main_write` (the agent), the conversation closing
  (`conversation.statusChanged` → `done`), the time running out, the user's
  **Close now** (`…/close`, the agent is told). Deny (`…/deny`) tells the
  agent, with the user's note.
- Approve / Deny / Close, the approvers and the switch answer only the user's
  own browser (`requireUserBrowser`: `Sec-Fetch-Site`, not the agent browser,
  no window token) — so a window never approves the next one.

## Account windows (`account.write`, D16 part B)

An agent checkout only reads the user's real accounts (`auth`'s Checkout
access: narrowed read-only tokens, write-capable providers refused). An
`account.write` window lets ONE checkout write to ONE account for a while,
approved with the same passkey ceremony — no second approval system.

- `request_account_write({ provider, reason, minutes? })` (MCP, on main): the
  checkout is the asking conversation's attempt id (a worktree is named after
  it) — never a parameter, so a window reaches only the copy that asked. One
  waiting or open grant per conversation and kind (a conversation may hold a
  main window and an account window at once). 60 min default, 12 h cap. The
  bell and the transcript's card (`GrantCard`) show it.
- **Approve**: the browser signs the `account.write` statement (its scope:
  `{ checkout, providerId, notAfter }`; `windowStatement` builds every kind,
  the server rebuilds it from the grant). Like a box window, never a click
  (the first Approve makes the passkey); the assertion is kept on the grant.
  Opening mints **no token**: the agent is told the window is open, nothing
  to send.
- **The write path.** A checkout's backend names each write when it asks
  central for a token (`GetAccessTokenArgs.write`: the Gmail transport passes
  `"<method> <what>"` for every non-GET call and every batch holding one).
  Central asks main `POST /api/privileged-access/account-writes`
  (`agentWrite: "privileged-window"`): `decideAccountWrite` allows only while
  an open, unexpired window for that checkout and provider exists, **counts
  and audits the write first** (`write.allowed`), and only then central hands
  a token **narrowed to the scopes that write asked for** (never the grant's
  whole set: a window on Google for Gmail does not hand Drive). Only a provider
  central can narrow, whose tokens expire (`read-only-scopes`, oauth2 with a
  refresh token), can go live: a static key handed out would outlive the
  window. Central refuses everything it can on its own (static credential, no
  scopes named, a scope the grant lacks) before asking main, so main logs only
  writes handed a token. Anything else — no window, another checkout or
  account, main not answering (10 s bound) — is a `checkout-refused` answer
  naming why and how to ask. A read never asks main; a write nobody named gets
  the read-only token, which the provider refuses: no live write goes unlogged.
- **Everything in the copy goes live**, not just what the agent meant: every
  named write of that checkout's app (background jobs too) while the window
  is open. The tool's text and the agent's opened turn say so.
- **The banner.** Every backend's machine half serves `privileged-access.account-windows`
  (its own checkout's open windows, read from main's
  `GET …/account-windows/:checkout`; none on main). Main pings the checkout's
  main-composition backend (`POST …/account-windows/changed`) on every open,
  close and write (`announceAccountWindows`), which re-pushes it.
  `LiveWritesBanner` (`Core.Root`) draws it over the page: account, end time,
  writes so far. Main not running or older than the route reads as "none" —
  true, since central refuses every write main cannot confirm. Declared
  `needsMachine`: the website's in-browser demo host answers it unavailable,
  drawn as nothing.
- **Known limits.** Main pings only the checkout's main-composition backend:
  a tab of another composition of the same checkout (`website.att-…`) that
  subscribed before the window opened shows no banner until it reloads,
  though that backend's writes go live too. The count is per token ask: a
  batch of N writes counts one, and Gmail's 401 retry asks (and counts)
  again. `recordAccountWrite` admits any agent tool on main
  (`privileged-window`): one could add audit lines or counts, never a token —
  accident guard, like the rest.
- **Closes** like any window: `release_account_write`, the session's end, the
  time running out (closed on the next write or by the expiry job), the
  user's Close now. A token central already handed stays valid at the
  provider until its own expiry (Google: ≤ 1 h; an access token cannot be
  revoked alone without revoking main's grant), but the checkout's code asks
  central per request, so its next write is refused. Accident guard, like the
  caller claim it relies on.

## Approvers

`privileged_approvers`: WebAuthn ES256 passkeys (SPKI public key) for this
backend's own host (`expectedSite()`: `http://equin.localhost:<port>` on
main), role `primary` (signs grants) or `recovery` (signs only approver
changes — D6's Proton Pass passkey).

- **The first** is made by the first Approve (`bootstrapApprover`, allowed
  only while none exists; every change of the set holds one advisory lock):
  trusted on first use. Its registration is checked
  (type, origin, rpIdHash, UP/UV) but nothing binds it to the user — the same
  deliberate-fake bar as a tool faking `Sec-Fetch-Site`. Every addition is
  audited and shown.
- **Every later change** (`changeApprovers`): an `approvers.change` statement
  (`uses: "once"`, its `grantId` a nonce refused once seen) signed by an
  existing primary or recovery passkey, plus the new passkey's registration.
  The last primary cannot be removed without adding one; at most
  `APPROVERS_MAX` (20) are kept. A statement may be valid at most
  `APPROVERS_CHANGE_TTL_MS` (1 h; the page signs it for exactly that). Its
  grantId must match `APPROVERS_CHANGE_NONCE_RE` and its credential ids and
  keys `PASSKEY_TOKEN_RE` (the box's gate is generated from the same
  patterns). Adding a passkey main already holds is refused, unless the same
  statement removes it (a role change). A statement issued before the newest
  change already applied is refused: each box applies changes in issue order.
- **Each applied change is stored as signed** (`privileged_approver_changes`:
  the nonce, the statement and the assertion, issued / expires / applied,
  kept 30 days) and emits `privilegedAccess.approversChanged` (`{ nonce }`) in
  the same transaction. `apps/deploy/box-access` binds it to push the change
  to every deployed box (`listDeliverableApproverChanges`: the unexpired ones,
  oldest first), and each box verifies the signature itself. A box main
  cannot reach before the change expires learns it at its next deploy.

## Records

All six tables are main's own and excluded from forks (`machine/internal/fork.ts`):
a worktree starts empty, its passkeys made for its own host.

- `privileged_grants` — `requested → open | denied`, `open → closed`
  (`closeReason`); kind `main.write` or `account.write` (with `checkout` and
  `providerId`). CHECKs hold `closed ⇔ closeReason`, `open ⇒ expiresAt`, an
  open `main.write` has a token, an `account.write` never one, and the scope
  columns are set exactly on `account.write`.
- `privileged_audit` — approvers added / removed, grants requested /
  approved / denied / closed, each write under a window, the switch. Complete,
  not tamper-proof (main's own database). Kept 365 days.
- `main_write_watch` — phase 1's list, kept 30 days by last seen.
- `main_write_gate` — the switch, one row.
- `privileged_approver_changes` — every approvers.change applied, as signed
  (what the boxes are sent). Not served live. Kept 30 days.

## Kinds

- **`main.write`** — the above: a token main's gate checks.
- **`box.window`** (D6 tiers 2 and 3, `apps/deploy/box-access`): asked with
  `request_box_window` (box-access owns the tool, `requestGrant` here records
  it; one per conversation and kind — the live-grant index is on
  `(conversationId, kind)`). Its scope is columns (`boxServerId`, `boxSite`,
  `boxTier`, `boxServerName`; a CHECK holds them iff the kind). A window is
  on a **server**; its site is optional at tier 3 only (a machine that hosts
  no site): `boxSite` is then null, the statement's scope has no `site` key
  (`boxWindowStatement` omits it — canonical JSON holds no null — and the
  schema refuses a tier-2 scope without one, as do `requestGrant`,
  `grantForStatement` and the CHECK), and `boxServerName` (the server's name
  when it was asked) is what `boxWindowPlace` / `grantTitle` /
  `grantSubject` and the card show: "run commands as root on `<server>`".
  Approving needs a passkey
  signature, never a click; main stores the `assertion` beside the
  `statement` (no token) and the box verifies both itself. Every close emits
  `privilegedAccess.grantClosed` (`{ grantId, kind, reason, wasOpen }`), which
  box-access turns into a `close` on the box. `release_main_write` /
  `release_box_window` each close their own kind; the session's end closes all.

Not built yet: `deploy.secret-approve`, the menu-bar panel's
card, and a write's HTTP status in the audit (the gate runs before the
handler).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Settings → Privileged access: main's write gate — the enforce switch (off by default: watch mode), agents' requests to change main and their windows (each a GrantCard: Approve with Touch ID — the first Approve makes the passkey — or Deny, then the window's writes and Close now), the approver passkeys (add a recovery or another approving passkey, remove one: each signed by an existing one), the audit, and the watch list of writes main would refuse; one grant's card as its own pane (privilegedGrantPane, grant/:grantId), what a pgr-… id opens. GrantCard is also what the transcript draws for request_main_write and request_account_write. On an agent checkout, a banner over the whole page while the user let it write to one of their real accounts (privileged-access.account-windows): the account, until when, and how many writes went through. The health report's privileged windows: one row per grant an agent is waiting on (attention, a request: drawn first in the report's requests card, its one-line reason and length on the row with Deny / Approve — one Touch ID each — and Deny all once several wait) or holds open (info, with a shield mark on the dot: a box window, a main write window, live account writes, its one-line reason and time left on the row); expanded, who asked, what it grants and where it is recorded, an open one with its time bar and Close now; nothing while none is asked for or open. Main's write gate, the authority (phase 2): decides every owner-only write on main no browser of the user's sent — allowed with an open window's token (x-equin-grant; counted and audited), else listed in main_write_watch and, once the user switched the gate to enforce (main_write_gate, off by default), refused. The privileged-access primitive: approver passkeys (privileged_approvers: the first trusted on first use, every later change an approvers.change statement signed by an existing primary or recovery passkey), grants (privileged_grants: the request_main_write / release_main_write MCP tools, and request_account_write / release_account_write — live writes to one of the user's real accounts from one agent checkout, each write asked of main by central (POST …/account-writes) and counted and audited before central hands that checkout the account's own token; main announces every change to the checkout's backend (…/account-windows/changed), whose machine half serves its banner's value; a window closes on hand-back, the conversation closing, its time running out or the user's Close now) and the audit (privileged_audit), each served live; the switch and approver endpoints answer only the user's own browser.
- Web:
  - Slots:
    - `privileged-access-pane.actions`
    - `privilegedGrantPane.Actions`
  - Slot contributors:
    - `privileged-access-pane.actions` ← `primitives.pane`
    - `privilegedGrantPane.Actions` ← `primitives.pane`
  - Contributes:
    - `Pane.Register` "privileged-access"
    - `Pane.Register` "privileged-grant"
    - `IdKinds.Kind` "pau"
    - `IdKinds.Kind` "pgr"
    - `Core.Root` → `LiveWritesBanner`
    - `HealthReport.Row` "Privileged windows" → `OpenWindowDetail`
    - `Settings.Sidebar` "Privileged access"
  - Uses: 42 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/pane` ×5
    - `shell/health-report` ×5
    - `primitives/data-view` ×4
    - `primitives/css/ui-kit` ×3
    - `network/live` ×2
    - `primitives/relative-time` ×2
    - `apps/settings/shell.Settings`
    - `auth/privileged-access/noted.NotedView`
    - `fields/date/format.useDateFormatter`
    - `ids.IdKinds`
    - `infra/endpoints.useEndpointMutation`
    - `network/live/live-state.foldResource`
    - `primitives/css/badge.Badge`
    - `primitives/css/fill.Fill`
    - `primitives/css/line.Line`
    - `primitives/css/meter.Meter`
    - `primitives/css/pin.Pin`
    - `primitives/css/placeholder.Placeholder`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/spacing.Stack`
    - `primitives/css/switch.Switch`
    - `primitives/css/text.Text`
    - `primitives/css/viewport-overlay.ViewportOverlay`
    - `primitives/loading.Loading`
    - `primitives/text-editor/inline-chip.renderInlineChip`
    - `shell/notifications.useToast`
    - `ui/icons.Icon`
  - Exports (values):
    - `GrantCard`
    - `privilegedGrantPane`
- Server:
  - Contributes: 25 contributions — full list in [REFERENCE.md](./REFERENCE.md)
    - `resource.declare` ×16
    - `fork-data-exclusion` ×6
    - `ids.kind` ×2
    - `trigger` "privileged-access.session-ended"
  - Uses:
    - `database.db`
    - `ids.IdKinds`
    - `infra/endpoints.callEndpoint`
    - `infra/endpoints.HttpError`
    - `infra/endpoints.implement`
    - `infra/entities.defaultNow`
    - `infra/entities.defineEntity`
    - `infra/events.defineTriggerEvent`
    - `infra/events.Trigger`
    - `infra/jobs.defineJob`
    - `infra/mcp.Mcp`
    - `infra/retention.defineRetention`
    - `network/live.serveCollection`
    - `shell/notifications.recordNotification`
    - `tasks/tasks-core.conversationStatusChanged`
    - `tasks/tasks-core.getAttempt`
    - `tasks/tasks-core.getConversation`
  - DB schema:
    - `plugins/auth/plugins/privileged-access/server/internal/tables-events.ts`
    - `plugins/auth/plugins/privileged-access/server/internal/tables.ts`
  - Exports (types):
    - `ApprovePorts`
    - `ApproversChangedPayload`
    - `DeliverableApproverChange`
    - `GrantAsk`
    - `GrantClosedPayload`
    - `GrantRecord`
    - `OpenedWindow`
    - `RequestOutcome`
  - Exports (values):
    - `announceAccountWindow`
    - `announceAccountWindows`
    - `ApprovalRefused`
    - `approveGrant`
    - `approversChanged`
    - `closeConversationGrants`
    - `closeGrant`
    - `denyGrant`
    - `expectedSite`
    - `expireWindowJob`
    - `grantClosed`
    - `grantSubject`
    - `listApprovers`
    - `listDeliverableApproverChanges`
    - `notifyGrantRequested`
    - `readBoxWindow`
    - `readGrant`
    - `refusedAs409`
    - `requestGrant`
    - `requireUserBrowser`
  - Register:
    - `defineTriggerEvent('privilegedAccess.grantClosed')`
    - `defineTriggerEvent('privilegedAccess.approversChanged')`
    - `mcpTool('request_main_write')`
    - `mcpTool('release_main_write')`
    - `mcpTool('request_account_write')`
    - `mcpTool('release_account_write')`
    - `defineJob('privileged-access.window-expire')`
    - `defineJob('privileged-access.session-ended')`
    - `defineJob('retention.main_write_watch')`
    - `defineJob('retention.privileged_audit')`
    - `defineJob('retention.privileged_approver_changes')`
  - Resources:
    - `privileged-access.account-windows` (push, notified, capped: ACCOUNT_WINDOWS_MAX)
    - `privileged-access.approvers` (keyed, window)
    - `privileged-access.approvers:groups` (push)
    - `privileged-access.approvers:rows` (keyed, point)
    - `privileged-access.audit` (keyed, window)
    - `privileged-access.audit:groups` (push)
    - `privileged-access.audit:rows` (keyed, point)
    - `privileged-access.gate` (keyed, window)
    - `privileged-access.gate:groups` (push)
    - `privileged-access.gate:rows` (keyed, point)
    - `privileged-access.grants` (keyed, window)
    - `privileged-access.grants:groups` (push)
    - `privileged-access.grants:rows` (keyed, point)
    - `privileged-access.main-write-watch` (keyed, window)
    - `privileged-access.main-write-watch:groups` (push)
    - `privileged-access.main-write-watch:rows` (keyed, point)
  - Routes:
    - `POST /api/privileged-access/approvers/bootstrap`
    - `POST /api/privileged-access/approvers/change`
    - `POST /api/privileged-access/enforce`
    - `POST /api/privileged-access/account-writes`
    - `GET /api/privileged-access/account-windows/:checkout`
- Machine:
  - Uses:
    - `infra/endpoints.implementMachine`
    - `network/live.serveValue`
  - Routes:
    - `POST /api/privileged-access/grants/:grantId/approve`
    - `POST /api/privileged-access/grants/:grantId/deny`
    - `POST /api/privileged-access/grants/:grantId/close`
    - `POST /api/privileged-access/account-windows/changed`
- Core:
  - Uses:
    - `fields.FieldsRecord`
    - `fields.nullable`
    - `fields/bool/config.boolField`
    - `fields/date/config.dateField`
    - `fields/int/config.intField`
    - `fields/text/config.enumTextField`
    - `fields/text/config.textField`
    - `ids.defineIdKind`
    - `ids.idKindField`
    - `ids.IdOf`
    - `infra/endpoints.defineEndpoint`
    - `infra/entities.entityRef`
    - `infra/namespace.asNamespace`
    - `infra/namespace.namespaceParts`
    - `network/live.liveCollection`
    - `network/live.LiveRowsCollection`
    - `network/live.liveValue`
    - `packages/list-bound.cappedList`
    - `tasks/task-ids.conversationIdKind`
    - `tasks/task-ids.taskIdKind`
  - Exports (types):
    - `AccountWindow`
    - `AccountWindows`
    - `AccountWriteAnswer`
    - `AccountWriteStatement`
    - `ApproveGrantBody`
    - `ApproverRole`
    - `ApproversChangeStatement`
    - `AuditEvent`
    - `BoxWindowStatement`
    - `BoxWindowTier`
    - `CanonicalValue`
    - `GrantCloseReason`
    - `GrantForStatement`
    - `GrantKind`
    - `GrantState`
    - `MainWriteStatement`
    - `MainWriteWatchEvent`
    - `MainWriteWatchRow`
    - `PasskeyProof`
    - `PrivilegedApproverRow`
    - `PrivilegedGrantId`
    - `PrivilegedGrantRow`
    - `ReadReleaseGrantAnswer`
    - `ReleaseGrantAnswer`
    - `Statement`
    - `WindowStatement`
  - Exports (values):
    - `ACCOUNT_WINDOWS_MAX`
    - `accountWindowsChanged`
    - `AccountWindowSchema`
    - `accountWindowsHere`
    - `AccountWindowsSchema`
    - `AccountWriteAnswerSchema`
    - `accountWriteStatement`
    - `AccountWriteStatementSchema`
    - `APPROVAL_METHODS`
    - `approveGrant`
    - `ApproveGrantBodySchema`
    - `ApproveGrantResponseSchema`
    - `APPROVER_ROLES`
    - `approverChangeFields`
    - `approverFields`
    - `APPROVERS_CHANGE_NONCE_RE`
    - `APPROVERS_CHANGE_TTL_MS`
    - `APPROVERS_MAX`
    - `ApproversChangeStatementSchema`
    - `AUDIT_EVENTS`
    - `auditFields`
    - `bootstrapApprover`
    - `BOX_WINDOW_TIERS`
    - `boxWindowPlace`
    - `BoxWindowStatementSchema`
    - `canonicalJson`
    - `changeApprovers`
    - `checkoutOfNamespace`
    - `closeGrant`
    - `denyGrant`
    - `formatReleaseGrantAnswer`
    - `GATE_ROW_ID`
    - `gateFields`
    - `GRANT_CLOSE_REASONS`
    - `GRANT_DENY_NOTE_MAX`
    - `GRANT_KINDS`
    - `GRANT_REASON_MAX`
    - `GRANT_STATES`
    - `grantFields`
    - `grantForStatement`
    - `grantTitle`
    - `MAIN_WRITE_DEFAULT_MINUTES`
    - `MAIN_WRITE_MAX_MINUTES`
    - `mainWriteGate`
    - `mainWriteGateEntityRef`
    - `MainWriteStatementSchema`
    - `mainWriteWatch`
    - `mainWriteWatchEntityRef`
    - `mainWriteWatchFields`
    - `PASSKEY_TOKEN_RE`
    - `PasskeyProofSchema`
    - `privilegedApproverChangesEntityRef`
    - `privilegedApprovers`
    - `privilegedApproversEntityRef`
    - `privilegedAudit`
    - `privilegedAuditEntityRef`
    - `privilegedAuditIdKind`
    - `privilegedGrantIdKind`
    - `privilegedGrants`
    - `privilegedGrantsEntityRef`
    - `PROVIDER_ID_RE`
    - `readAccountWindows`
    - `readReleaseGrantAnswer`
    - `recordAccountWrite`
    - `setMainWriteEnforce`
    - `statementTime`
    - `USER_AGENT_MAX`
    - `WATCHED_CALLERS`
    - `windowStatement`
    - `WindowStatementSchema`
    - `WRITE_WHAT_MAX`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --border`
    - `ui/tokens/color-palette --muted`
    - `ui/tokens/color-palette --muted-foreground`
    - `ui/tokens/color-palette --warning`
    - `ui/tokens/density --space-md`
    - `ui/tokens/density --space-sm`
    - `ui/tokens/font-family --font-mono`
    - `ui/tokens/shape --spacing`
  - Imported by:
    - `active-data/privileged-grant`
    - `apps/deploy/box-access`
    - `auth`
    - `conversations/conversation-view/jsonl-viewer/tool-call/main-write`
    - `framework/cli/box`
    - `framework/cli/deploy`
- Exemptions:
  - Exempts itself from:
    - `ids:pk-declared` — `server/internal/tables-events.ts` (debt)
    - `page-hosts-on-demand` — `web/index.ts` (sanctioned)
- Sub-plugins:
  - **`noted`** [1 sub-plugin] — The Noted log's list in Settings → Privileged access (NotedView): every guard bypass an agent used — the guard, the call, the agent's reason, the conversation and when — as a bounded live DataView…

<!-- AUTOGENERATED:END -->
