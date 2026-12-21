# The permission registry, part 1: declared permissions, one request tool

Plan for task-1797876682-d99w74 (step 2, part 1 of 2, of
`research/2026-12-20-global-agent-permissions-one-system.md`). Part 2
(task-1797876698-ffhu8e) opens the Approved level, the user's level override and
makes the web surfaces registry-driven.

## Context

`auth/privileged-access` answers "may this agent do that, with the user's
approval?" for a closed list of three kinds: `GRANT_KINDS`, per-kind columns and
CHECKs on `privileged_grants`, a `switch` per kind, one statement schema and
builder per kind, one `request_*` / `release_*` MCP tool pair per kind. Nothing
outside the plugin can declare a permission.

Outcome: a permission is declared once by the plugin that enforces it; the
engine, the records and the tools name none. The three existing permissions keep
their behaviour and their signed bytes.

## What the agent types

```
request_permission({ permission: "box.window", scope: { site: "website", tier: 2 }, reason, minutes? })
release_permission({ permission: "box.window" })
```

## What a plugin writes

```ts
export const boxWindow = definePermission({
  id: "box.window",
  level: "signed",                    // "noted" | "approved" | "signed", or (scope) => level
  scope: BoxWindowScopeSchema,        // what the grant stores, validated on write and on read
  ask: { input, resolve },            // optional: what the agent passes, and what it must not choose
  title, subject,                     // (scope) => the chip, the line the user reads
  lifetime: { kind: "window", defaultMinutes: 60, maxMinutes: 720 },
  signedScope,                        // (scope, who) => the statement's scope (signed levels)
  guidance,                           // when to ask, in the tool's description
  opened, afterClose,                 // what the agent is told
  onChange,                           // optional: a grant of it opened / closed
});
// server barrel: contributions: [Permissions.Permission(boxWindow)]
```

`definePermission` and `Permissions.Permission` (a `defineServerContribution`)
live in privileged-access's server barrel. `permission.scopeOf(grant)` is the
typed read for the declaring plugin.

## Records

`privileged_grants` loses `kind`, `boxServerId`, `boxSite`, `boxTier`,
`boxServerName`, `checkout`, `providerId` and gains:

| column | what |
|---|---|
| `permission` text | the permission's id |
| `scope` jsonb | validated by the permission's schema |
| `level` text | `approved` / `signed`, fixed when asked (a level may be computed from the scope) |
| `title`, `subject` text | the permission's words for this scope, written when asked: the browser reads them, no registry on the web |
| `signedScope` jsonb | the statement's scope minus `notAfter`, written when asked: the browser builds the statement from the row alone |

One phased push: schema change, plus a data migration (idempotent) that fills
the new columns of existing rows from the old ones. The audit is untouched. The
per-kind CHECKs go; `closed ⇔ closeReason` and `open ⇒ expiresAt and a
credential` stay.

## Signed bytes

The envelope (`v, kind, uses, grantId, issuedAt, expiresAt, origin, rpId,
reason, requestedBy`) is built once (`grantStatement`, core); `kind` is the
permission id and `scope` is the row's `signedScope` plus `notAfter`. The server
still compares the canonical bytes it rebuilds with the bytes sent.

Proof, in this order:
1. Before any change: golden canonical statements from the unchanged builders
   (every kind, tier, with and without a site, edge reasons and times) committed
   as fixtures; the box gate's generated script and the other window scripts
   committed as a sha256 fixture.
2. After: the same inputs through the declarations produce the same bytes; the
   scripts' hashes are unchanged; `window-gate.test.ts` (real signatures through
   the real gate) runs on statements built by the new code.
3. `approve-passkey.ts` on the build, `statement.test.ts`, `grants.test.ts`,
   `webauthn.test.ts`.

## Where things move

- privileged-access `server/internal`: `permissions.ts` (the API and registry),
  `grants.ts` (generic request / close / read), `approve.ts` (generic),
  `mcp-tools.ts` (the two tools), `main-write.ts` and `account-write.ts` (the
  two permissions this plugin enforces, with their gate decisions).
- box-access declares `box.window`, owns `readBoxWindow` and its scope.
- `machine/internal/tell.ts`: one wording for every permission.
- Web: reads `permission`, `title`, `subject`, `scope`; what still names a kind
  is kept in one file for part 2.
- Every text naming the six old tools.

Not built (API only, documented with `folder.write`, `deliver` and guard levels
as worked examples): the Approved level's click, `call` / `task` lifetimes.

## Verification

`./equin test` over privileged-access, box-access, the tool-call card and
cli/box; `./equin check`; `./equin build`; the passkey e2e; an independent
review of the diff against the merge-base; then push.
