# One permission system for agents: three levels, one place to ask, one place to answer

Design only (task-1797771509-i7iotn, child of task-1797693699-p53j02). Nothing is built.
It replaces Part 4 of `research/2026-12-19-global-agent-output-location.md` ("asking for a
folder outside the list") with a general design, and answers the user's two questions:

1. Can a folder-write permission, the existing server permissions and anything later use
   one system, with the same health-report row, and a level of guard per permission?
2. Guards can already be bypassed by the agent. Should that join the same system, and what
   does the agent experience?

## Short answer

- **Yes, one system.** A *permission* is a declared kind of thing an agent cannot do by
  default. Each one declares its **level**. One tool asks, one card answers, one audit
  records.
- **Three levels**, as the user proposed:

  | Level | Who decides | Agent waits? | What it stops |
  |---|---|---|---|
  | **Noted** (information only) | the agent, with a written reason | no | a slip: the agent must stop and say why |
  | **Approved** (a click) | the user | yes | an accident: nothing happens until the user has read it |
  | **Signed** (Touch ID) | the user, with a passkey | yes | an agent that tries: a click can be faked from the same Mac, a signature cannot |

- **Guard bypasses join it, at the Noted level**, keeping today's one-command flow. What
  changes: each bypass is recorded where the user can see it (today it is only in the
  transcript), and a guard can declare a higher level. Today every guard is bypassable by
  the agent alone, including ones whose own message says only a person may do this.
- **Most of it exists.** `auth/privileged-access` already has the request row, the card,
  the health-report requests card, the click approval, the passkey approval, time limits,
  closes and the audit. The work is making its closed list of three kinds an open registry,
  and letting the guard hook read and write the same records.

## What exists today

Five separate mechanisms answer "may the agent do this?". They share no vocabulary.

| Mechanism | Decided by | Where the answer lives | Seen by the user |
|---|---|---|---|
| `allowOnRepeat` guard warning (`search-scope`) | the agent, by repeating the call | the hook's per-session store | no |
| Guard bypass (`./equin guard bypass <guard>#<hash> --reason`) | the agent, with a reason | the hook's per-session store; the reason in the transcript | only by reading the transcript |
| `request_main_write` | the user: Touch ID, or a click while main has no passkey | `privileged_grants` on main | bell, transcript card, health report, Settings |
| `request_account_write`, `request_box_window` | the user: Touch ID, never a click | `privileged_grants`; the box verifies the signature itself | same |
| A task's mandate and its manage grant (push policy, "may manage tasks it doesn't own") | the user, on the task, unasked | the task | the task header |

Facts from the code that shape the design:

- **The three grant kinds are a closed list.** `GRANT_KINDS` in
  `privileged-access/core/internal/records.ts`, with per-kind columns and CHECK constraints
  on `privileged_grants`, a `switch` in `grantSubject`, one statement schema per kind, and
  one pair of MCP tools per kind. A fourth kind edits the plugin in about eight places.
- **The click approval already exists** (`approve.ts`: `proof.kind` is `passkey` or
  `click`; `APPROVAL_METHODS`). It is allowed only for `main.write` while main has no
  passkey. So "user approval without Touch ID" is an existing code path, restricted today.
- **A click is weaker than a signature, on purpose.** Approve, Deny and Close answer only
  the user's own browser (`requireUserBrowser`, by `Sec-Fetch-Site`). A deliberate agent
  can forge that header; it cannot forge a passkey signature. The 2026-11-27 design accepted
  this for main on a Mac without Touch ID.
- **The health report already draws waiting requests first**, in one card
  (`SetRow.requests`, `HealthRequestsView`), with Deny / Approve per row and Deny all.
- **Every hard guard denial is bypassable, uniformly.** The runner appends the bypass
  command to any denial that is not `allowOnRepeat` (`guards/core/runner.ts:266`),
  built-in or contributed, fatal or not. That includes `manage-grant-person-only` ("Only a
  person switches … An agent never sets it"), `git-push` and `main-writes`.
- **The hook has no server.** It records a bypass in a per-session file store
  (`informed-once`). When it needs to tell main something it writes to the report outbox
  (`guard-crashed` does this).
- **Guard false positives are found by hand.** The 2026-11-14 audit scanned ~1,400
  transcripts to count 540 denials. How often agents bypass, and which guards, is not
  measured anywhere.

## The model

### A permission is declared once

```ts
definePermission({
  id: "folder.write",
  level: "approved",                      // "noted" | "approved" | "signed"
  scope: z.strictObject({ path: z.string() }),
  subject: (scope) => `write in ${scope.path}`,   // the line the user reads
  lifetime: { kind: "window", defaultMinutes: 60, maxMinutes: 720 },
  //        { kind: "call" }  — one exact call (a guard bypass)
  //        { kind: "task" }  — until the task settles
  resolveScope,   // optional: fills what the agent must not choose (its checkout, a server's name)
})
```

- Contributed to a collection (`Permissions.Permission`), so the card, the health row, the
  audit and the tool read the registry and never name a kind. The plugin that enforces a
  permission declares it: box-access declares `box.window`, the sandbox plugin
  `folder.write`, guards one per guard.
- **A grant** is one answered request for one permission: the existing word and the
  existing table. Its scope becomes one JSON column validated by the permission's schema,
  in place of per-kind columns.
- **The level is the permission's, not the request's.** An agent cannot ask for a lower
  one. A permission may compute it from the scope (`level: (scope) => …`): a folder under
  `~/Downloads` is Approved, `~/.ssh` or `~/Library` is Signed.
- **The user can raise a level** in Settings (a config per permission: "always ask me",
  "always Touch ID"). Lowering is allowed down to the declared level only.

### The three levels, exactly

**Noted.** The agent states a reason and proceeds. Nobody is asked.

- Enforced by: the guard hook, on the agent's own machine.
- Lifetime: one exact call (today's bypass id, a hash of the call).
- Recorded: one audit line (permission, call, reason, conversation), sent through the
  report outbox since the hook has no server.
- Shown: a list in Settings → Permissions, grouped by guard with counts. Not in the health
  report: nothing waits on the user.
- For: a rule that is often wrong about a specific call (a parser's guess), where the cost
  of a wrong bypass is small or reversible.

**Approved.** The agent asks and waits. The user clicks Approve or Deny.

- Enforced by: whatever reads the grant on the Mac (the hook, the sandbox's write list).
- Approval: a click in the user's own browser. No passkey.
- Shown: bell, transcript card, the health report's requests card.
- Strength: it stops accidents. A deliberate agent on the same Mac could forge the click or
  the local record. Say so in the permission's text, as privileged-access does today.
- For: an action whose damage is local and recoverable, that a person should see first.

**Signed.** The same request, approved with Touch ID (a passkey signature over the exact
statement: what, who asked, why, until when).

- Enforced by: a server that checks the token or the signature itself (main's gate,
  central, the box). Never by a local file.
- For: anything that reaches the user's real data or a machine other than this one, and
  anything a remote verifier must check.
- Unchanged from today, down to the signed bytes: the box's gate is generated from the
  statement patterns, so `box.window`'s statement must not move.

### Which permission falls at which level

| Permission | Today | Level in the unified system |
|---|---|---|
| `search-scope` walks outside the bounded places | warn, pass on identical repeat | stays a warning (below Noted: no reason asked). Its concern is cost |
| Guard denials that are parser guesses or tool etiquette: `shared-tmp`, `rg-replace`, `find`, `bare-tsc`, `bun-script`, `postgres`, `data-root-writes`, `git-stash`, `git-diff-main`, `background-ops`, `speakers`, `macos-automation`, `no-memory`, `agent-model`, `migrations` | bypass with a reason | **Noted** (same flow, now recorded) |
| `main-edits` / `main-writes` on a path outside the write list that is not main (`~/Downloads/…`) | bypass with a reason | **Approved**: this is `folder.write`, the same question the sandbox asks for Bash |
| `main-edits` / `main-writes` on the main checkout itself | bypass with a reason | **Approved** (proposed; see Open decisions). Main's files change through `./equin push` |
| `git-push`, `git-reset-main` | bypass with a reason | **Approved** (proposed). CLAUDE.md says "NEVER `git push` yourself" |
| `manage-grant-person-only` | bypass with a reason, though its message says only a person | **Approved**, and the request replaces "ask the user to switch it" |
| `folder.write` (new: a folder outside the sandbox's list) | does not exist | **Approved**; **Signed** for a short list (`~`, `~/.ssh`, `~/Library`, another project's checkout is Approved) |
| `main.write` (`request_main_write`) | Touch ID; click while no passkey exists | **Signed**, with today's no-passkey fallback kept |
| `account.write` (`request_account_write`) | Touch ID, never a click | **Signed** |
| `box.window` (`request_box_window`, tiers 2 and 3) | Touch ID, never a click; verified on the box | **Signed** |
| `deploy.secret-approve` (planned in privileged-access, not built) | — | **Signed** |
| `--from-main` push ("explicit approval in this conversation") | a rule in CLAUDE.md only | candidate for **Approved** later; not in this design's cost |

Not permissions in this sense, and left alone: the task mandate (what a task's agents may
do from the start, set by the user on the task, not asked for mid-run), macOS's own
privacy prompts, and `AskUserQuestion` (a question, not an unlock).

### One tool to ask, one to hand back

```
request_permission({ permission, scope, reason, minutes? })
release_permission({ permission })
```

- Replaces six tools (`request_`/`release_` × main write, account write, box window). The
  tool's description lists the registered permissions with their level and scope fields.
- `reason` keeps its rule: one line, at most 80 characters, the headline the user reads and
  (at Signed) signs.
- One waiting or open grant per conversation and permission, as today.
- The answer leads with the grant id, so the transcript draws the card.
- A Noted permission is refused by this tool with the bypass command to use instead: the
  agent never waits on the user for something it can note.

### One place for the user

- **Health report**: the existing "Privileged windows" set, retitled "Agent permissions".
  Waiting requests first, in the requests card. An Approved request's button is a plain
  **Approve**; a Signed one keeps the fingerprint mark and Touch ID. "Deny all" stays; no
  "Approve all" (each Signed approval is its own Touch ID; for Approved requests one click
  each is the point).
- **Transcript**: the same `GrantCard` for every permission.
- **Settings → Permissions** (today's Privileged access pane): requests, open grants, the
  audit, the approver passkeys, plus two new lists: the registered permissions with their
  level (and the user's override), and the Noted log grouped by guard with counts.
- **Open grants** stay info rows with their time left and Close now.

## The agent's experience, step by step

Every refusal, whoever issues it (a guard, the sandbox hook, main's gate, central, the
box CLI), ends with one of three endings naming the permission. The agent never has to
know which mechanism refused it.

### Noted (a guard bypass)

1. The agent runs `rg foo -r '$1' -o file`. The guard refuses:
   "BLOCKED BY A GUARD … Permission `guard.rg-replace` is **noted**: if you are sure this
   exact call is safe, run `./equin guard bypass rg-replace#3fa9c1 --reason "…"` as its
   own call, then retry unchanged."
2. The agent runs the bypass command (reason ≥ 20 characters). The hook records it for
   this session and queues an audit line for main.
3. The agent retries the identical call. It runs, with a note that the guard was bypassed.
4. A changed call is judged afresh. Another agent's bypass does not count.

Same as today, in two tool calls, with no server needed. New: step 2's audit line.

### Approved (a folder outside the list)

1. The agent runs `cp report.pdf ~/Downloads/`. The sandbox refuses ("Operation not
   permitted"); the hook on the failed result adds: "`~/Downloads` is outside your write
   places. Lasting files go in `$EQUIN_OUTPUT/<topic>/`. If the file must be in that
   folder, ask: `request_permission({ permission: "folder.write", scope: { path:
   "~/Downloads" }, reason })`."
2. The agent calls the tool and **ends its turn**.
3. The user sees the bell and the health report's requests card: "An agent asks to write
   in ~/Downloads — deliver the Q4 report PDF — 60 min". Approve or Deny (with a note).
4. On Approve the agent is woken with an event turn: "Granted: write in ~/Downloads until
   15:40." It repeats the command.
5. It calls `release_permission` when done. The grant also closes when its time runs out,
   when the conversation closes, or when the user clicks Close now.
6. On Deny the agent is woken with the user's note and carries on another way or stops.

An Approved guard (`git-push`, `manage-grant-person-only`) is the same from step 2, with
the scope being the guard's own (the call's bypass id, or the task).

**How the grant takes effect** depends on one fact the sandbox trial (task-1797771379-mliv6b)
measured (macOS, Claude Code 2.1.345, headless, `allowUnsandboxedCommands: false`):

- **A running agent does not re-read its write list** (`sandbox.filesystem.allowWrite`).
  Editing the `--settings` file mid-session, or creating `.claude/settings.local.json` in
  the worktree, changed nothing: the next calls were still refused. Under the strict
  setting a repository's own sandbox entries are ignored even at launch, so an agent cannot
  widen its list by writing a settings file.
- **Resuming the same session with a changed list works at once.** So a grant is: main
  changes the launch's list, stops the idle agent process and resumes the conversation,
  between steps 3 and 4. The agent is waiting with its turn ended, so it loses nothing in
  the conversation; background processes it started are killed, and the wake-up message
  says so. A close (release, expiry, Close now) is the same stop and resume with the
  narrower list, at the agent's next idle point or at once for Close now.
- **Not used:** the per-call escape (`dangerouslyDisableSandbox`). Under the strict
  setting it is silently ignored; allowing it would make a hook the only thing between an
  agent and an unsandboxed command. `excludedCommands` is the same launch-time list and
  matches a call's exact shape only.
- **The refusal carries no hint.** The agent sees only the tool's own
  `Operation not permitted`. The "where to write, how to ask" text in step 1 must come
  from our PostToolUse hook.
- Not tested: `~/.claude/settings.json`, which the docs say is live. It is global to every
  agent, so it could not carry a per-task grant.
- Either way the Write/Edit guard (`main-edits`) reads the same grant, so the two cannot
  disagree.

A cheaper shape for the commonest case is worth deciding first (Open decisions): the audit
found 27 of 64 outside writes were deliverables to `~/Downloads`. A `deliver` scope
("copy these files from my output folder to `~/Downloads/x`") would have main's server do
the copy on approval. The sandbox never widens and no restart is needed. The measured restart cost
above makes this the cheaper path for most requests.

### Signed (main, an account, a box)

1. The agent's write to main is refused: "Main only accepts changes from the user's
   browser. Permission `main.write` is **signed**: `request_permission({ permission:
   "main.write", reason, minutes })`."
2. The agent calls the tool and ends its turn.
3. The user sees the same card, with a fingerprint: Approve asks for Touch ID. The
   browser signs the statement; the server rebuilds it from the grant and refuses any
   difference.
4. The agent is woken. For `main.write` with a token to send on each write; for
   `account.write` and `box.window` with nothing to send (the server side checks the
   window).
5. Every write under the window is counted and audited, and listed to the user live.
6. Release, expiry, session end or Close now close it.

Unchanged from today except the tool's name and the refusal's wording.

## How a local grant reaches the hook and the sandbox

Noted and Approved permissions are enforced on the Mac by code with no server (the guard
hook) or code that runs before the agent exists (the launch computing the sandbox list).
Both need to read "what is granted to this conversation right now".

- **One file per conversation**, written by main's server on every change of that
  conversation's local grants, and read by the hook, by `main-edits` and by the launch's
  `agentWritePlaces`. A missing or unreadable file means nothing is granted.
- **It sits outside the agent's write list** (not under `~/.equin`, which agents may
  write). Once the sandbox is on, an agent's Bash cannot edit its own grants, which makes
  Approved hold against more than accidents for sandboxed agents. The Write/Edit guard
  refuses the path too.
- **Signed grants never use it.** They are checked where they are today.
- **Noted bypasses stay in the hook's own store** for the retry (no round trip to main),
  and are copied to main's audit through the outbox.

## Should guard bypasses join? Yes, in three specific ways

1. **Recorded where the user looks.** A bypass becomes an audit line on main, listed per
   guard with counts. This also replaces the hand audit of 2026-11-14: a guard bypassed
   forty times a week is a guard that is wrong, and the list shows it.
2. **A guard declares its level** (`defineGuard({ …, level })`, default `noted`). The
   runner prints the matching ending. An `approved` guard's denial carries no bypass
   command; the hook lets the call through only when the conversation's grant file holds
   it. This closes the gap where "only a person may" guards are bypassable by the agent.
3. **One wording.** A guard's denial, the sandbox's refusal and main's gate all name a
   permission and its level.

What does **not** change: the Noted flow stays a CLI command handled inside the hook. It
must work with main down, in a broken checkout (the bootstrap fallback), and in two tool
calls. Routing it through an MCP tool on main would make every false positive cost a
server round trip and fail when main restarts.

## Recommendation

Build it, in this order. Each step lands alone and is useful alone.

1. **Bypass audit (small).** The hook sends each bypass to main through the outbox; a list
   in Settings groups them by guard. No behaviour change for agents. It gives the data to
   decide which guards deserve Approved, before changing any.
2. **The registry (medium to large, the main cost).** `definePermission`, the scope column,
   `request_permission` / `release_permission`, the click approval opened to Approved
   permissions, the card and health row reading the registry. The three existing kinds
   move onto it with their signed statements byte-identical. `box-access` and the
   `main-write` tool-call card follow.
3. **`folder.write` (medium).** After the sandbox lands (Part 2 of the output-location
   plan). Includes the grant file and resume-on-grant (measured: the write list changes
   only on a stop and resume).
4. **Guard levels (small to medium).** `level` on `defineGuard`, the runner's endings, the
   hook reading the grant file; then raise the few guards listed above.

### Cost and risk

| Step | Size | Touches | Main risk |
|---|---|---|---|
| 1. Bypass audit | ~1 task, small | `guards/core/runner.ts`, a report-outbox record, `privileged_audit`, one DataView | volume: unmeasured today, so bound the list and count per guard |
| 2. Registry | ~1 large task or a supervisor with 2 children | `privileged-access` core, server, web (about 2,500 lines of its 6,300 change shape), a migration of `privileged_grants`, `box-access`, the tool-call card, e2e `approve-passkey` | the box verifies statements itself: any drift in `box.window`'s bytes locks the user out of their server. Keep statement schemas as they are and test against the box's generated gate |
| 3. `folder.write` | ~1 task, medium | the sandbox launch fragment, `main-edits`, the failed-Bash hook, the grant file, possibly resume | stopping and resuming an agent mid-task kills its background processes |
| 4. Guard levels | ~1 task | `defineGuard`, the runner, the bypass plugin, 4–5 guards | a guard raised to Approved that is often wrong would block agents on the user: use step 1's counts first |

Not measured: how many bypasses happen per week, and so how many Approved requests raising
a guard would add. Step 1 exists to measure it. For `folder.write` the audit gives the
number: 14 sessions in 30 days wrote outside the list, so about one request every two days.

## Open decisions for the user

1. **Which guards move to Approved.** Proposed: `manage-grant-person-only`, `git-push`,
   `git-reset-main`, and `main-edits` / `main-writes` when the target is the main checkout
   or outside the write list. Or decide after step 1's counts.
2. **`deliver` before `folder.write`.** Have main copy named files into `~/Downloads` on
   approval (no sandbox change, no restart), and keep a real folder grant for the rare
   "work in this folder" case. Or only the folder grant.
3. **Which folders need Touch ID.** Proposed: `~` itself, `~/.ssh`, `~/Library`. All else
   a click.
4. **May the user lower a level?** Proposed: no lower than declared; raising is free.
5. **Tool names.** One `request_permission` replacing the three `request_*` tools (agents'
   instructions and CLAUDE.md files that name the old ones change with it), or keep the old
   names as thin aliases for a while.

## Step 3 as built (2026-12-22)

`folder.write`, in `auth/privileged-access/folder-write` and
`infra/launcher/granted-folders`. What differs from the plan above:

- **Three answers, not two.** The user asked for "Always allow" on the request:
  the folder joins every agent's write list from its next start, and Settings →
  Permissions lists and removes it. Offered only on a request a click approves.
- **`deliver` is not built.** "Always allow" on `~/Downloads` covers its case,
  and asks once instead of at each file.
- **One record per instance, not per conversation**: always-allowed folders
  belong to no conversation. It is outside the data root, closed to the sandbox
  and to the Write/Edit guard.
- **No stop at the moment of the answer.** The turn that tells the agent
  restarts it, as it already does for a switched account or model; it waits for
  a running turn to end. Close now restarts the agent at its next turn even over
  background work; a release, the end of its time and a removal wait for that
  work to end.
- **`~/.claude` takes Touch ID too**, beside `~`, `~/.ssh` and `~/Library`: its
  settings file widens every agent's sandbox.
