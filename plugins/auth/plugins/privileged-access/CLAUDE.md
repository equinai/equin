# privileged-access

Agent permissions: what an agent cannot do by default, who decides, and the
record of it. Main's write gate is one of them. Design:
[`research/2026-12-20-global-agent-permissions-one-system.md`](../../../../research/2026-12-20-global-agent-permissions-one-system.md)
(the registry is its step 2,
[`part 1`](../../../../research/2026-12-21-auth-permission-registry-part-1.md),
[`part 2`](../../../../research/2026-12-21-auth-permission-registry-part-2.md));
the gate and the passkeys:
[`research/2026-11-27-global-main-write-gate-privileged-access.md`](../../../../research/2026-11-27-global-main-write-gate-privileged-access.md).

**An agent asks with one tool: `request_permission({ permission, scope, reason, minutes? })`,
and hands back with `release_permission({ permission })`.** Its description
lists every declared permission (`liveDescription`, read from the registry).

**An agent always has something to ask for, and never hands the user a command
to run.** Every agent is told so at its start (the `permissions` system-prompt
section, its words `permissionPromptsConfig`), a refused sandboxed call names
the permission to ask for (`launcher/agent-sandbox`), and `host.run` covers
whatever no narrower permission does. Design:
[`research/2027-01-01-auth-agent-escape-hatch.md`](../../../../research/2027-01-01-auth-agent-escape-hatch.md).

## A permission is declared once, by the plugin that enforces it

```ts
// plugins/<the enforcer>/server/internal/<name>.ts
export const boxWindow = definePermission({
  id: "box.window",                 // <area>.<name>; a signed statement's `kind`
  summary: "Run commands that change one of your servers", // Settings → Permissions
  level: "signed",                  // "noted" | "approved" | "signed", or (scope) => level
  scope: BoxWindowScopeSchema,      // what a grant stores, validated on every write and typed read
  ask: { input, resolve },          // optional: what the agent may NOT choose
  title: (scope) => "Root on ms-a2",
  subject: (scope) => "run commands as root on ms-a2 (tier 3)",   // "An agent asks to …"
  lifetime: { kind: "window", defaultMinutes: 60, maxMinutes: 720 },
  guidance: "…",                    // its paragraph of request_permission's description
  signedScope: (scope, asker) => ({ server, site, tier, taskId }), // approved too
  recorded: { elsewhere: "Every command, in the box's journal" }, // or "writes"
  opened: (grant, scope, { until, token }) => "…how to use it now…",
  afterClose: () => "The box is told to close it: it runs no more commands.",
});
// its server barrel
contributions: [Permissions.Permission(boxWindow)],
```

`server/internal/permissions.ts` is the whole API (`PermissionDeclaration`).
Nothing else is edited: the tool, the record, the approval, what the agent is
told, the bell, the card, the health report and Settings read the declaration,
and no engine or web code names a permission. Declared today: `main.write` and `account.write`
(`server/internal/main-write.ts`, `account-write.ts`: main enforces both),
`box.window` (`apps/deploy/box-access`), `folder.write` (the `folder-write`
child plugin; the launcher enforces it), and two whose act equin does itself:
`host.run` (`host-run`) and `process.stop` (`process-stop`).

| Field | What it says |
|---|---|
| `level` | Who decides: `noted` (nobody is asked: the agent states a reason and proceeds, the user reads it after), `approved` (a click), `signed` (Touch ID over the exact request). The permission's, never the request's. A function when it depends on the scope; fixed on the grant (`level`) when it is asked. The user may raise it (below). |
| `scope` | A zod schema. `requestGrant` refuses a scope it does not parse; `permission.scopeOf(grant)` is the typed read (throws on another permission's grant or a broken row). Stored as `scope` (jsonb, at most `GRANT_SCOPE_KEYS_MAX` keys): no per-permission column. |
| `summary` | What it unlocks, one line for the user (Settings → Permissions). |
| `ask` | `input`: what the agent passes as `scope`; `resolve(input, asker)`: the stored scope, filled from who asks (`PermissionAsker`: conversation, task, checkout) and main's own records, a refusal in words, or `held`: the user already allows it for good, so nobody is asked. Absent: the agent passes the scope itself. |
| `title` / `subject` | Written on the grant when it is asked, so a row reads the same after its plugin left the build, and the web reads them without the registry. |
| `verbatim` | The exact text the approval is for, when one line cannot say it (a command, the processes to stop). Shown whole on every surface; the health row then offers **Review**, and Approve is under the text. |
| `lifetime` | `window` (minutes: a default and a cap), `once` (one act equin does itself: below), `call` (one exact call), `task` (until the task settles). |
| `signedScope` | Every level but `noted`: what the statement signs about the scope (an approved one too: the user may raise it, and it tells one request from another). A wire format (see Signed bytes). Flat: strings, whole numbers, booleans, at most `SIGNED_SCOPE_KEYS_MAX` keys. |
| `signedFallback: "click-while-no-passkey"` | A plain click approves while main has no approver passkey at all. Only for a permission main itself enforces (`main.write`). |
| `recorded` | Where what happens under a grant is kept, as its card says it: `"writes"` (main counts and audits each, and the card lists them) or `{ elsewhere: "…" }`. Absent: only its request and its answer. |
| `credential: "token"` | Opening mints a bearer token (only its sha256 is stored), handed to the agent once (`main.write`). Absent: the grant keeps the signed `assertion`, and its enforcer asks main or verifies the signature itself. |
| `atNextStart` | The launcher applies it as an agent's process starts (a folder on its write list). `open` makes it real before the agent is told; `always` offers "Always allow" (below). Never with `credential: "token"`. |
| `noteWith` | Noted only: the command the agent runs instead of asking. `request_permission` answers a noted permission with it. |
| `opened` / `afterClose` | The body of the agent's wake-up turn, and the sentence `release_permission` answers with. |
| `onChange` | A grant opened, closed or was written under (`notifyGrantsChanged`): tell whoever shows it elsewhere (`account.write` pings the checkout's banner). |

What a level needs is a union (`PermissionDecision`), so tsc refuses a
permission that could not be asked: a signed or approved one that says nothing
to sign, a noted one (or a level function that may answer `noted`) with no
`noteWith`, a click fallback on one that is not always signed.
`definePermission` itself refuses a malformed id. Two declarations of one id
throw when the registry is read.

**What is granted today.** `approved` and `signed` permissions with a `window`
or a `once` lifetime; `requestGrant` refuses a `call` / `task` one.

## Done once, by equin

With `lifetime: { kind: "once", defaultMinutes, maxMinutes, start, stop }`
(`OneAct`) the agent gets nothing to use: the approval starts the act, and the
agent is told once, when it ended.

- **`start(grant, scope)`** runs as the grant opens: it enqueues a job and
  returns. A throw closes the grant and shows the user why. The job reads its
  grant first and does nothing unless it is still `open`.
- **The act ends by calling `finishOnce(grantId, { result, stoppedByUser? })`**
  (`machine` barrel), on every path, failure and loss included: one
  transaction closes the grant (`used`, or `user` when they stopped it), keeps
  `result`, and queues the turn that hands it to the agent. The first end
  wins.
- **`minutes` is the longest the act may take**, which the act enforces. No
  expiry is scheduled, and neither the session's end nor a release closes one
  that runs: its end does.
- **Stop it** (the same button as Close now) calls `stop`: `stopping` leaves
  the closing to the act's end, `not-running` closes the grant at once.
- The statement says `uses: "once"`; a window's bytes are unchanged.

## Applied by the launcher, and "Always allow"

A permission with `atNextStart` reaches an agent only through a restart:

- **`open` runs before the agent is told**: a throw closes the grant and shows
  the user why, so no agent is told of a grant that is not real.
- **The agent is told once its turn is over** (`privileged-access.tell-after-turn`):
  the turn that tells it is what restarts it (`runtime-sdk`'s
  `moveToNextLaunch`), and one typed into a running turn restarts nothing. The
  message says its background work was ended. An agent that cannot be reached
  closes the grant as `not-delivered`.
- **Close now** is applied first (`closeByUser`), then recorded, then told the
  same way, after the running turn: that turn restarts the agent without the
  grant, over any background work.
- **"Always allow"** (`atNextStart.always`): the click's proof carries
  `always: true`. The permission's `allow` hands the scope to every agent, and
  the request closes at once with `closeReason: "always"` (nothing left to
  hand back). Refused on a signed grant, so also once the
  user raised the permission to Touch ID: a passkey signs one window. What was
  allowed before a raise stays until it is taken back in Settings.
- **It is asked of the backend that launched the agent**, a worktree's build
  included, since that one computes its launches. Every other permission is
  still main's alone.
- What a permission lets the user take back goes in Settings → Permissions
  through `PermissionSettings.Section`.

## Approved, signed, and the user's raise

- **An `approved` grant opens on the user's click**, and only a click
  (`approveGrant`): the same request, wait, wake-up, close and audit as a signed
  one, with no passkey. The click carries the same statement, so it binds what
  the user was shown; nothing is signed, and the grant holds no assertion. It
  stops an accident, not an agent that forges the click.
- **A `signed` grant never opens on a click**, but for `signedFallback`
  (`main.write`, while main has no passkey).
- **The user may raise a permission to Touch ID** in Settings → Permissions
  (`POST …/permissions/:permission/level`, `raisePermission`,
  `privileged_permission_levels`), and take the raise back. There is no way to
  write a lower level: `RAISED_LEVELS` holds only `signed`. A raise moves the
  permission's waiting requests up in the same transaction. One that is
  always signed, or that may be noted, cannot be raised.
- **The level is read twice** (`currentLevel`): when it is asked (fixed on the
  row) and, for a row that says `approved`, again as the click opens it — a
  permission raised or declared signed since refuses the click. Asking,
  raising and a click's opening hold one advisory lock (`lockLevels`), so no
  raise lands in between.
- Taking a raise back is a click too, checked like the gate's switch
  (`requireUserBrowser`) and audited (`level.changed`): a raise on an approved
  permission holds against accidents and is no stronger than the click it
  replaces against an agent forging the user's browser. A permission that must
  hold against that is declared `signed`.

The declaration step 4 is expected to write:

```ts
// A guard's level (step 4): one permission per guard, noted by default, one call.
definePermission({
  id: "guard.bare-tsc",
  level: "noted",
  scope: z.strictObject({ call: z.string() }),
  summary: "Run the TypeScript compiler directly",
  title: () => "Bypass bare-tsc",
  subject: (s) => `run ${s.call} past the bare-tsc guard`,
  lifetime: { kind: "call" },
  noteWith: (s) => bypassCommand("bare-tsc", s.call),   // the guard's own bypass spelling
  opened: () => "",
  afterClose: () => "",
  guidance: "…",
});
```

A noted bypass is recorded by the `noted` child plugin (`privileged_noted`,
its own table: nobody waits on it), not as a grant.

## Signed bytes

A signed grant's statement is ONE envelope for every permission
(`grantStatement`, `GrantStatementSchema`, `core/internal/statement.ts`):
`{ v, kind: <permission id>, uses: "window" | "once", grantId, issuedAt, expiresAt,
origin, rpId, reason, requestedBy: { conversationId, taskId }, scope: {
…signedScope, notAfter } }`, as JCS-narrowed canonical JSON (`canonicalJson`);
the passkey's challenge is its sha256. The grant row holds `signedScope`
(written by `requestGrant` from the declaration), so the browser builds the
statement from the row alone and the server rebuilds it to compare.

**The bytes of the three permissions are pinned**, against fixtures captured
from the per-kind code that preceded the registry (33 cases each: reasons with
quotes, unicode and control characters, times, lengths, sites):

- `server/internal/statement-golden.test.ts` — `main.write`, `account.write`;
- box-access `server/internal/box-window-golden.test.ts` — `box.window`, and
  the sha256 and length of the box's generated gate (`windowGateScript()`);
- box-access `window-gate.test.ts` — statements built this way, really signed,
  through the real gate.

A permission's `signedScope` keys and the envelope are what the box's gate
(and any future verifier) reads: changing either changes what a passkey signs
and what a deployed box accepts. A golden test that fails is fixed in the
code, never in the fixture.

## The reason is one line

`request_permission` takes a `reason` of at most `GRANT_REASON_MAX` (80)
characters; `requestGrant` refuses a longer one, saying how to shorten it. It
is what the user reads at a glance before a Touch ID — the health report's row
and the request's card — and what the approval signs, so it is a headline of
what will change; the steps and the detail go in the asking conversation,
which the row links to. There is no second, longer field: the line read is
the whole thing signed. A grant asked before the cap is cut on the row and
said whole in its detail.

## A grant's life

- **Ask** (`requestGrant`, `server/internal/grants.ts`; the tool answers only
  on main's backend, but for a permission the launcher applies): one waiting or open grant per conversation and
  permission (a partial unique index, so two racing requests cannot both open
  one). Asking again for the same thing (the same signed scope) answers that
  one; anything else is refused until the first is handed back. A bell notification and the
  transcript's card (`tool-call/plugins/main-write`, drawing `GrantCard`)
  show it.
- **Approve** (`machine/`, `POST …/grants/:id/approve`, `approveGrant`): the
  browser builds the statement and signs it with a primary passkey. The
  server rebuilds it from the grant and refuses any difference (reason,
  length, agent, scope, site, a time more than 5 min off), a permission no
  plugin of this build declares, and a click on a signed grant unless the permission declares
  the fallback and main has no passkey (see Approved, signed).  It stores the statement, and the
  token's sha256 or the assertion; enqueues `privileged-access.window-expire`;
  then tells the conversation that asked (`tellAgent`, one
  `<permission-grant …>` turn whose body is the permission's `opened`). A
  grant that could not be delivered closes at once. It ends at the
  statement's `expiresAt` or `minutes` from the server's own clock, whichever
  is first.
- **Close**: `release_permission` (the agent), the conversation closing
  (`conversation.statusChanged` → `done`), the time running out, the user's
  **Close now** (`…/close`, the agent is told). Deny (`…/deny`) tells the
  agent, with the user's note. Every close emits
  `privilegedAccess.grantClosed` (`{ grantId, permission, reason, wasOpen }`),
  which an enforcer elsewhere binds (box-access closes the window on the box).
- Approve / Deny / Close, the approvers, the switch and a permission's level
  answer only the user's own browser (`requireUserBrowser`: `Sec-Fetch-Site`, not the agent browser,
  no window token) — so a window never approves the next one.

## `main.write`: the gate (enforceable, off by default)

On main's backend `infra/endpoints`' `agentWriteGate` asks
`mainWriteAuthority` (a request sink this plugin handles, `sinkHandlers`)
about every owner-only write no browser of the user's sent (`writeCallerOf`
says `tool` / `unknown`), on a route declaring no `agentWrite`, and about the
agent browser's write when it carries a window token. With no authority
attached the gate refuses (fails closed). `decideMainWrite`
(`server/internal/main-write.ts`):

- **A token** (`x-equin-grant`): allowed while its window is open and
  unexpired — `writes` / `lastWriteAt` bumped, a `write.allowed` audit line
  (method, path, caller). A closed, expired or unknown token is refused saying
  why, even in watch mode.
- **No token**: listed in `main_write_watch`, and refused
  (`403 main-write-refused`, `mainWriteRefusedMessage`) only while
  `main_write_gate.enforce` is on — the switch in Settings → Permissions
  (`POST /api/privileged-access/enforce`). Off by default.
- `unknown` callers (an `Origin` without `Sec-Fetch-Site`) are treated as
  tools: refused under enforce.

Its scope is `{}`; it signs `{ conversationId }`. **The token is in the asking
conversation's transcript** (an event turn), which main's database and the
session's JSONL keep: another agent reading main's transcripts could use it
until the window closes. Accepted under the gate's threat model (accidents,
not a hostile agent); a window is short and closes with its session. A
**plain click** approves it only while main has no approver passkey at all and
the browser has no platform authenticator; once one passkey exists, every
approval is a signature.

## `account.write`: account windows (D16 part B)

An agent checkout only reads the user's real accounts (`auth`'s Checkout
access: narrowed read-only tokens, write-capable providers refused). An
`account.write` window lets ONE checkout write to ONE account for a while.

- `request_permission({ permission: "account.write", scope: { provider }, reason })`:
  the checkout is the asking conversation's attempt id (`ask.resolve`, a
  worktree is named after it) — never a parameter, so a window reaches only
  the copy that asked. Its stored scope and what it signs are
  `{ checkout, providerId }`. Never a click (the first Approve makes the
  passkey); the assertion is kept on the grant. Opening mints **no token**:
  the agent is told the window is open, nothing to send.
- **The write path.** A checkout's backend names each write when it asks
  central for a token (`GetAccessTokenArgs.write`: the Gmail transport passes
  `"<method> <what>"` for every non-GET call and every batch holding one).
  Central asks main `POST /api/privileged-access/account-writes`
  (`agentWrite: "privileged-window"`): `decideAccountWrite`
  (`server/internal/account-write.ts`) allows only while an open, unexpired
  window for that checkout and provider exists, **counts and audits the write
  first** (`write.allowed`), and only then central hands a token **narrowed to
  the scopes that write asked for** (never the grant's whole set: a window on
  Google for Gmail does not hand Drive). Only a provider central can narrow,
  whose tokens expire (`read-only-scopes`, oauth2 with a refresh token), can
  go live: a static key handed out would outlive the window. Central refuses
  everything it can on its own (static credential, no scopes named, a scope
  the grant lacks) before asking main, so main logs only writes handed a
  token. Anything else — no window, another checkout or account, main not
  answering (10 s bound) — is a `checkout-refused` answer naming why and how
  to ask. A read never asks main; a write nobody named gets the read-only
  token, which the provider refuses: no live write goes unlogged.
- **Everything in the copy goes live**, not just what the agent meant: every
  named write of that checkout's app (background jobs too) while the window
  is open. The permission's guidance and the agent's opened turn say so.
- **The banner.** Every backend's machine half serves `privileged-access.account-windows`
  (its own checkout's open windows, read from main's
  `GET …/account-windows/:checkout`; none on main). Main pings the checkout's
  main-composition backend (`POST …/account-windows/changed`) on every open,
  close and write (the permission's `onChange` → `announceAccountWindow`),
  which re-pushes it. `LiveWritesBanner` (`Core.Root`) draws it over the page:
  account, end time, writes so far. Main not running or older than the route
  reads as "none" — true, since central refuses every write main cannot
  confirm. Declared `needsMachine`: the website's in-browser demo host answers
  it unavailable, drawn as nothing.
- **Known limits.** Main pings only the checkout's main-composition backend:
  a tab of another composition of the same checkout (`website.att-…`) that
  subscribed before the window opened shows no banner until it reloads,
  though that backend's writes go live too. The count is per token ask: a
  batch of N writes counts one, and Gmail's 401 retry asks (and counts)
  again. `recordAccountWrite` admits any agent tool on main
  (`privileged-window`): one could add audit lines or counts, never a token —
  accident guard, like the rest.
- A token central already handed stays valid at the provider until its own
  expiry (Google: ≤ 1 h; an access token cannot be revoked alone without
  revoking main's grant), but the checkout's code asks central per request,
  so its next write after the close is refused.

## In the health report

`web/components/open-windows-row.tsx`: a waiting grant is a request (the
set's `requests`), so the report draws it first, in its requests card, with
Deny / Approve on the row (`useGrantAnswer`, the ceremony the card shares) and
Deny all once several wait — never an Approve all: each request is its own
answer. An approved one's button is a plain Approve; a signed one's wears a
fingerprint and takes Touch ID. An open grant stays in the list with its time left. Unfolded: who
asked, what it grants, where it is recorded; an open one its time bar and
Close now. A Deny from the row sends no note, and a main window's write list
is not on the row: both stay on the request's card (`GrantCard`, in the
transcript and Settings → Permissions). Exhibit:
`privileged-access/health-rows` (grants live on main only).

## The registry, on the web

`privileged-access.permissions` (`privilegedPermissions`, served from the
declarations and the raises): per permission its id, `summary`, declared level
(`by-scope` for a function), the user's raise, whether it may be raised, where
it is `recorded`, and the click fallback. The card, the health report and
Settings read it (`web/internal/registry.ts`); a grant's own words are its row's
`title` and `subject`. No web file names a permission. Exhibits:
`privileged-access/grant-card`, `/permissions`, `/health-rows`.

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

All seven tables are main's own and excluded from forks (`machine/internal/fork.ts`):
a worktree starts empty, its passkeys made for its own host.

- `privileged_grants` — `requested → open | denied`, `open → closed`
  (`closeReason`). `permission` (the declared id), `scope` and `signedScope`
  (jsonb), `level`, `title`, `subject`, `uses`, `verbatim`: all written when it
  is asked; `result` when a `once` act ends. CHECKs
  hold `closed ⇔ closeReason`, that an open grant has its `expiresAt`, that an
  open signed one has exactly one proof (a token hash or an assertion), and that
  an approved one holds no assertion.
- `privileged_permission_levels` — the permissions the user raised, by id.
- `privileged_audit` — approvers added / removed, grants requested /
  approved / denied / closed, each write under a window, the switch, a
  permission raised or put back. Complete,
  not tamper-proof (main's own database). Kept 365 days.
- `main_write_watch` — the list of writes main would refuse, kept 30 days by
  last seen.
- `main_write_gate` — the switch, one row.
- `privileged_approver_changes` — every approvers.change applied, as signed
  (what the boxes are sent). Not served live. Kept 30 days.

Not built yet: guard levels,
`deploy.secret-approve`, the menu-bar panel's card, and a write's HTTP status
in the audit (the gate runs before the handler).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Settings → Permissions: what agents may ask the user for. Main's write gate — the enforce switch (off by default: watch mode); every request and grant (each a GrantCard: Approve — a click, or Touch ID for a signed one, whose first Approve makes the passkey — "Always allow" where the permission offers it, or Deny, then where it is recorded, each write main counts and Close now); the declared permissions with their level, which the user may raise to Touch ID, never lower; what a permission's plugin adds below them (PermissionSettings.Section: the always-allowed folders); the approver passkeys (add a recovery or another approving passkey, remove one: each signed by an existing one), the audit, and the watch list of writes main would refuse; one grant's card as its own pane (privilegedGrantPane, grant/:grantId), what a pgr-… id opens. GrantCard is also what the transcript draws for a request_permission call. No surface names a permission: its words are the grant's own, the rest is the registry's (privileged-access.permissions). On an agent checkout, a banner over the whole page while the user let it write to one of their real accounts (privileged-access.account-windows): the account, until when, and how many writes went through. The health report's agent permissions: one row per grant an agent is waiting on (attention, a request: drawn first in the report's requests card, its one-line reason and length on the row with Deny / Approve — a plain click, or a fingerprint for one Touch ID — and Deny all once several wait) or holds open (info, with a shield mark on the dot: its one-line reason and time left on the row); expanded, who asked, what it grants and where it is recorded, an open one with its time bar and Close now; nothing while none is asked for or open. The permission registry: a permission (something an agent cannot do by default) is declared once by the plugin that enforces it (definePermission: its level — noted, approved by a click or signed with Touch ID, which the user may raise to Touch ID in Settings, never lower — its scope schema, the line the user reads, its lifetime, what it signs) and contributed (Permissions.Permission); every agent is told at its start to ask for one rather than hand the user a command (the `permissions` system-prompt section, its words a config); the two MCP tools request_permission / release_permission ask for and hand back any of them, and a grant (privileged_grants: permission, scope, level, one waiting or open per conversation and permission) closes on hand-back, the conversation closing, its time running out or the user's Close now. Approver passkeys (privileged_approvers: the first trusted on first use, every later change an approvers.change statement signed by an existing primary or recovery passkey) sign each signed grant's statement, and the audit (privileged_audit) records every step, each served live; the switch, approver and level endpoints answer only the user's own browser. Declares and enforces two permissions itself. main.write, main's write gate's authority: every owner-only write on main no browser of the user's sent is allowed with an open grant's token (x-equin-grant; counted and audited), else listed in main_write_watch and, once the user switched the gate to enforce (main_write_gate, off by default), refused. account.write, live writes to one of the user's real accounts from one agent checkout: each write asked of main by central (POST …/account-writes) and counted and audited before central hands that checkout the account's own token; main announces every change to the checkout's backend (…/account-windows/changed), whose machine half serves its banner's value.
- Web:
  - Slots:
    - `privileged-access-pane.actions`
    - `privilegedGrantPane.Actions`
    - `PermissionSettings.Section`
  - Slot contributors:
    - `privileged-access-pane.actions` ← `primitives.pane`
    - `privilegedGrantPane.Actions` ← `primitives.pane`
    - `PermissionSettings.Section` ← `auth.privileged-access.folder-write`
  - Contributes:
    - `ConfigV2.WebRegister` "agent-instructions"
    - `Pane.Register` "privileged-access"
    - `Pane.Register` "privileged-grant"
    - `IdKinds.Kind` "pau"
    - `IdKinds.Kind` "pgr"
    - `Core.Root` → `LiveWritesBanner`
    - `HealthReport.Row` "Agent permissions" → `OpenWindowDetail`
    - `Settings.Sidebar` "Permissions"
  - Uses: 47 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/data-view` ×5
    - `primitives/pane` ×5
    - `shell/health-report` ×5
    - `primitives/css/ui-kit` ×3
    - `network/live` ×2
    - `primitives/relative-time` ×2
    - `apps/settings/shell.Settings`
    - `auth/privileged-access/noted.NotedView`
    - `config_v2.ConfigV2`
    - `fields/date/format.useDateFormatter`
    - `ids.IdKinds`
    - `infra/endpoints.useEndpointMutation`
    - `network/live/live-state.foldResource`
    - `primitives/collapsible.useCollapsibleContext`
    - `primitives/css/badge.Badge`
    - `primitives/css/fill.Fill`
    - `primitives/css/line.Line`
    - `primitives/css/meter.Meter`
    - `primitives/css/pin.Pin`
    - `primitives/css/placeholder.Placeholder`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/spacing.Stack`
    - `primitives/css/surface-parts.Part`
    - `primitives/css/switch.Switch`
    - `primitives/css/text.Text`
    - `primitives/css/viewport-overlay.ViewportOverlay`
    - `primitives/loading.Loading`
    - `primitives/slot-render.defineRenderSlot`
    - `primitives/text-editor/inline-chip.renderInlineChip`
    - `shell/notifications.useToast`
    - `ui/icons.Icon`
  - Exports (values):
    - `GrantCard`
    - `PermissionSettings`
    - `privilegedGrantPane`
- Server:
  - Contributes: 31 contributions — full list in [REFERENCE.md](./REFERENCE.md)
    - `resource.declare` ×17
    - `fork-data-exclusion` ×7
    - `ids.kind` ×2
    - `privileged-access.permission` ×2
    - `ConfigV2.Register` "agent-instructions"
    - `conversations.system-prompt.section` "permissions"
    - `trigger` "privileged-access.session-ended"
  - Uses: 22 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `infra/endpoints` ×3
    - `tasks/tasks-core` ×3
    - `infra/entities` ×2
    - `infra/events` ×2
    - `network/live` ×2
    - `config_v2/prompts.renderConfigPrompt`
    - `config_v2.ConfigV2`
    - `conversations/system-prompt.SystemPrompt`
    - `database/fork-point.databaseForkedAt`
    - `database.db`
    - `ids.IdKinds`
    - `infra/jobs.defineJob`
    - `infra/mcp.Mcp`
    - `infra/retention.defineRetention`
    - `shell/notifications.recordNotification`
  - DB schema:
    - `plugins/auth/plugins/privileged-access/server/internal/tables-events.ts`
    - `plugins/auth/plugins/privileged-access/server/internal/tables.ts`
  - Exports (types):
    - `AnyPermission`
    - `ApprovePorts`
    - `ApproversChangedPayload`
    - `AtNextStart`
    - `DeliverableApproverChange`
    - `GrantClosedPayload`
    - `GrantRecord`
    - `OneAct`
    - `OpenedGrant`
    - `OpenedWindow`
    - `Permission`
    - `PermissionAsker`
    - `PermissionDecision`
    - `PermissionDeclaration`
    - `PermissionLifetime`
    - `ResolvedScope`
  - Exports (values):
    - `approveGrant`
    - `approversChanged`
    - `closeConversationGrants`
    - `closeGrant`
    - `definePermission`
    - `denyGrant`
    - `expectedSite`
    - `expireWindowJob`
    - `findPermission`
    - `grantClosed`
    - `listApprovers`
    - `listDeliverableApproverChanges`
    - `notifyGrantRequested`
    - `notifyGrantsChanged`
    - `Permissions`
    - `readGrant`
    - `readLiveGrant`
    - `recordAlwaysRemoved`
    - `refusedAs409`
    - `releaseCall`
    - `requireUserBrowser`
  - Register:
    - `defineTriggerEvent('privilegedAccess.grantClosed')`
    - `defineTriggerEvent('privilegedAccess.approversChanged')`
    - `mcpTool('request_permission')`
    - `mcpTool('release_permission')`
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
    - `privileged-access.permissions` (push, whole: one entry per permission the code declares)
  - Routes:
    - `POST /api/privileged-access/approvers/bootstrap`
    - `POST /api/privileged-access/approvers/change`
    - `POST /api/privileged-access/enforce`
    - `POST /api/privileged-access/permissions/:permission/level`
    - `POST /api/privileged-access/account-writes`
    - `GET /api/privileged-access/account-windows/:checkout`
- Machine:
  - Uses:
    - `infra/endpoints.implementMachine`
    - `network/live.serveValue`
  - Exports (types): `OnceEnd`
  - Exports (values):
    - `finishOnce`
    - `wakeAfterTurn`
  - Register: `defineJob('privileged-access.tell-after-turn')`
  - Routes:
    - `POST /api/privileged-access/grants/:grantId/approve`
    - `POST /api/privileged-access/grants/:grantId/deny`
    - `POST /api/privileged-access/grants/:grantId/close`
    - `POST /api/privileged-access/account-windows/changed`
- Core:
  - Uses: 25 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `ids` ×3
    - `network/live` ×3
    - `packages/list-bound` ×3
    - `fields/text/config` ×2
    - `fields` ×2
    - `infra/namespace` ×2
    - `tasks/task-ids` ×2
    - `config_v2/prompts.promptField`
    - `config_v2.defineConfig`
    - `fields/bool/config.boolField`
    - `fields/date/config.dateField`
    - `fields/int/config.intField`
    - `fields/json/config.jsonField`
    - `infra/endpoints.defineEndpoint`
    - `infra/entities.entityRef`
  - Exports (types):
    - `AccountWindow`
    - `AccountWindows`
    - `AccountWriteAnswer`
    - `ApproveGrantBody`
    - `ApproverRole`
    - `ApproversChangeStatement`
    - `AuditEvent`
    - `CanonicalValue`
    - `GrantCloseReason`
    - `GrantForStatement`
    - `GrantLevel`
    - `GrantScope`
    - `GrantState`
    - `GrantStatement`
    - `GrantUses`
    - `MainWriteWatchEvent`
    - `MainWriteWatchRow`
    - `PasskeyProof`
    - `PermissionInfo`
    - `PermissionLevel`
    - `PrivilegedApproverRow`
    - `PrivilegedGrantId`
    - `PrivilegedGrantRow`
    - `RaisedLevel`
    - `ReadReleaseGrantAnswer`
    - `ReleaseGrantAnswer`
    - `SignedScope`
    - `Statement`
  - Exports (values):
    - `ACCOUNT_WINDOWS_MAX`
    - `accountWindowsChanged`
    - `AccountWindowSchema`
    - `accountWindowsHere`
    - `AccountWindowsSchema`
    - `AccountWriteAnswerSchema`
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
    - `GRANT_LEVELS`
    - `GRANT_REASON_MAX`
    - `GRANT_STATES`
    - `GRANT_USES`
    - `grantFields`
    - `GrantScopeSchema`
    - `grantStatement`
    - `GrantStatementSchema`
    - `mainWriteGate`
    - `mainWriteGateEntityRef`
    - `mainWriteWatch`
    - `mainWriteWatchEntityRef`
    - `mainWriteWatchFields`
    - `PASSKEY_TOKEN_RE`
    - `PasskeyProofSchema`
    - `PERMISSION_ID_RE`
    - `PERMISSION_LEVELS`
    - `PermissionInfoSchema`
    - `permissionLevelFields`
    - `permissionPromptsConfig`
    - `privilegedApproverChangesEntityRef`
    - `privilegedApprovers`
    - `privilegedApproversEntityRef`
    - `privilegedAudit`
    - `privilegedAuditEntityRef`
    - `privilegedAuditIdKind`
    - `privilegedGrantIdKind`
    - `privilegedGrants`
    - `privilegedGrantsEntityRef`
    - `privilegedPermissionLevelsEntityRef`
    - `privilegedPermissions`
    - `PROVIDER_ID_RE`
    - `RAISED_LEVELS`
    - `readAccountWindows`
    - `readReleaseGrantAnswer`
    - `recordAccountWrite`
    - `setMainWriteEnforce`
    - `setPermissionLevel`
    - `SignedScopeSchema`
    - `statementTime`
    - `USER_AGENT_MAX`
    - `WATCHED_CALLERS`
    - `WINDOW_DEFAULT_MINUTES`
    - `WINDOW_MAX_MINUTES`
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
    - `auth/privileged-access/folder-write`
    - `auth/privileged-access/host-run`
    - `auth/privileged-access/process-stop`
    - `conversations/conversation-view/jsonl-viewer/tool-call/main-write`
    - `framework/cli/box`
    - `framework/cli/deploy`
- Exemptions:
  - Exempts itself from:
    - `ids:pk-declared` — `server/internal/tables-events.ts` (debt)
    - `page-hosts-on-demand` — `web/index.ts` (sanctioned)
- Test helpers:
  - Server: `@plugins/auth/plugins/privileged-access/server/testing`
    - `clickApprove` — Ask for `permission` and click Approve on it, through the engine's real request and approval (inside the caller's rolled-back transaction): for a plugin to prove its own permission does, or does not, open on a click.
    - Types: `ClickOutcome`
- Sub-plugins:
  - **`folder-write`** — The always-allowed folders in Settings → Permissions: every folder outside their own that agents may write in for good, because the user answered an agent's request with "Always allow", with who…
  - **`host-run`** — The host.run permission: an agent asks for ONE command to be run outside its sandbox, as the user, and the user approves the whole text with Touch ID (never a click). Main runs it once in a…
  - **`noted`** [1 sub-plugin] — The Noted log's list in Settings → Permissions (NotedView): every guard bypass an agent used — the guard, the call, the agent's reason, the conversation and when — as a bounded live DataView grouped…
  - **`process-stop`** — The process.stop permission: an agent names the numbers of processes its sandbox will not let it signal, main reads from the kernel what each one is, and the user approves that list with a click (or…

<!-- AUTOGENERATED:END -->
