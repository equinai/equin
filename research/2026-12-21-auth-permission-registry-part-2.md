# The permission registry, part 2: the Approved level, the user's level, registry-driven surfaces

Plan by task-1797893743-vaojiw, built by task-1797894028-dse4g6 (step 2, part 2 of 2, of
`research/2026-12-20-global-agent-permissions-one-system.md`). Part 1
(`research/2026-12-21-auth-permission-registry-part-1.md`) landed as `082a62e881`.

## As built, where it differs from the plan below

- The user's raise is only ever Touch ID (`RAISED_LEVELS = ["signed"]`), so a
  lower level has no spelling, in the endpoint or the table.
- A permission whose level function may answer `noted` cannot be raised either.
- `approveGrant` reads the level again for a row that says `approved`: one
  raised, or declared signed by a newer build, since it was asked refuses the
  click.
- What each level needs is held by tsc alone; the runtime checks that repeated
  it at declaration went.
- The titles of `main.write` and `box.window` became the health row's words
  ("Write to main", "Root on ms-a2", "Site user on website").

## Context

Part 1 made a permission a declaration. Three things still stop a new one from
working end to end:

- `requestGrant` refuses an `approved` scope and `approveGrant` refuses any grant
  that is not `signed`: a click approves only `main.write` while main has no passkey.
- The user cannot raise a permission's level, and no list shows the declared ones.
- The web names the three permissions in `web/internal/permission-words.ts`.

Outcome: an Approved permission is asked, clicked and delivered like a Signed one
minus the passkey; the user can raise a level in Settings; the card, the health
report, Settings and the audit read a served registry and name no permission. The
three existing permissions keep what they allow and their signed bytes.

## The level of a grant

`level = higher(declared level for this scope, the user's raise)`, fixed on the row
when asked. `noted` stays noted (guards are step 4: nothing reads a raise there yet).

- **`requestGrant`** (`server/internal/grants.ts`): reads the user's raise
  (`readRaisedLevel(exec, id)`), stores the level. `signedScope` is written for both
  levels (what a raise to Signed would sign, and what "the same request" compares).
- **`approveGrant`** (`server/internal/approve.ts`): the statement check
  (`checkGrantStatement`) runs for both levels (it fixes the end time and binds
  reason / length to what the browser showed). Then by `grant.level`:
  - `signed`: today's branch, untouched: a passkey, or a click only with
    `signedFallback` and no approver.
  - `approved`: a click proof only. A grant whose permission was raised since
    (the row says approved, the raise says signed) is refused.
- **Raising** (`setPermissionLevel`) also moves that permission's waiting requests
  to `signed` in the same transaction, so the row stays what the browser reads.
  Lowering touches no waiting request.
- **CHECK** `privileged_grants_open_has_proof`: a signed open grant keeps exactly one
  proof (token hash or assertion); an approved one holds no assertion.

## Records

- `privileged_permission_levels` (new, main's own, excluded from forks): `permission`
  (pk), `level` (`GRANT_LEVELS`), `changedAt`. Absent row = the declared level.
- `privileged_grants.kind` dropped (part 1 kept it one push).
- Audit event `level.changed`.

## Declaration API (`server/internal/permissions.ts`)

Changes, all checked by tsc at the declaration:

- `level` and what it needs become one union: `"noted"` requires `noteWith`; a
  grant level (`"approved"`, `"signed"`, or a function returning only those)
  requires `signedScope` (an approved permission can be raised to Signed, so it
  says what it would sign); a function that may return `"noted"` requires both.
  `signedFallback` exists only beside `level: "signed"`. The runtime checks stay.
- New required `summary: string`: the permission in one line for the user (Settings).
- New optional `recorded`: `"writes"` (main counts and audits each write under a
  grant: the card lists them) or `{ elsewhere: string }` (a sentence: "Every
  command, in the box's journal"). Absent: only the request and its answer are audited.

The three existing declarations gain `summary` and `recorded`; nothing they sign changes.

## The registry served to the web

`privileged-access.permissions` (`liveValue`, core; served `source: "db"` over the
levels table, loader = `listPermissions()` + the raises): per permission `id`,
`summary`, `declared` (a level, or `by-scope`), `raised` (the user's, or null),
`raisable` (the levels the user may pick), `lifetime`, `recorded`,
`clickWhileNoPasskey`.

`POST /api/privileged-access/permissions/:permission/level` `{ level | null }`:
`requireUserBrowser`; refuses an undeclared permission, a noted one, and a level
not above the declared one.

## Web

- `permission-words.ts` deleted. A grant's words are its row's `title` and
  `subject`; where it is recorded and which ceremony Approve attempts come from
  the registry (`web/internal/registry.ts`: `usePermissionInfo(id)`).
- `useGrantAnswer`: `ready` carries `ceremony: "click" | "touch-id" | "first-passkey"`.
  Approved: a click proof with the statement, no approver read needed.
- `GrantCard`: split into a pure view (for the exhibit) and the live wrapper;
  Approve reads "Approve" or "Approve with Touch ID".
- Health report: set titled "Agent permissions"; an Approved request's button is a
  plain Approve, a Signed one keeps the fingerprint; the requests card is headed
  "N requests waiting for you"; Deny all stays.
- Settings → Permissions (pane and sidebar retitled; the route segment stays):
  the gate switch, requests and grants, **Permissions** (a DataView of the
  registry: level, and a select to raise it), approvers, audit, the Noted log
  (`NotedView`, unchanged), the watch list.
- Exhibits: `privileged-access/health-rows` gains Approved rows;
  `privileged-access/grant-card` shows the card at both levels.

## Left as is

The tool-call plugin's name (`main-write`), the bell type `main-write-request` and
the `data-testid`s: renames with no behaviour, and the e2e reads the test ids.
`call` / `task` lifetimes and any real Approved permission are step 3 and 4.

## Verification

1. Unchanged, must pass: `statement-golden.test.ts`, `box-window-golden.test.ts`,
   `window-gate.test.ts`, `grants.test.ts`'s existing cases.
2. New in `grants.test.ts`, with test-only permissions: an Approved request opens
   on a click with approvers present and none; a passkey proof on it is refused;
   raised to Signed it is asked signed, a click is refused and a real P-256
   signature opens it; a raise moves a waiting request; a click on `main.write`
   (approver present), `account.write` and a signed-elsewhere permission is
   refused with today's sentences; box-access gets the same test for `box.window`.
   Declaration checks; the level endpoint's refusals.
3. `./equin test` over privileged-access, box-access, cli/box, the tool-call card
   and active-data/privileged-grant; `./equin check`; `./equin build`.
4. Browser: the exhibits, Settings → Permissions on the worktree build,
   `register_before_after`. The Approve endpoint is not exercised from the agent
   browser (403 by design).
5. An independent review of the diff against the merge-base, then push.
