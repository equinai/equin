# A3: accounts, sign-in, availability, limits, usage, pricing, billing, one-shot calls

> Area report of [the agent provider audit](../2026-12-22-global-agent-provider-audit.md), which holds the merged view and corrects some Codex "unknown"s (its section 6).
> A path without a known prefix is relative to the plugin the finding is about.

Path shorthands: `CC` = `plugins/infra/plugins/claude-cli`, `RS` = `plugins/conversations/plugins/runtime-sdk`, `UL` = `CC/plugins/usage-ledger`, `PR` = `UL/plugins/pricing`, `PT` = `PR/plugins/price-table/server/internal`, `CU` = `plugins/conversations/plugins/usage`, `MP` = `plugins/conversations/plugins/model-provider`, `APPS` = `plugins/apps/plugins`. Read-only audit: nothing was built or run. Sizes are estimates.

## Summary

- **One-shot calls**: 11 `runClaudePrint` call expressions (13 code paths). All are text in, text or schema-checked JSON out: no tools, files or images. Easy to route, but each names a Claude family, and the callers import Claude error classes, Claude readiness and a Claude limit hold.
- **Accounts**: one global list with one active account. No provider field, credentials must match `sk-ant-`, and `"system"` means "this computer's Claude Code login".
- **Readiness** is one machine-wide status. `checkLaunchReadiness()` takes no argument, so it cannot answer "can provider X run?".
- **Usage limits** are exactly two nullable windows (`session` 5 h, `week`) per account, in files on disk, not in the DB.
- **Usage** is found by scanning Claude transcripts. A run that writes none counts as zero, with no signal. This is the **hardest coupling** in this area, with accounts second.
- **Prices**: the loader drops every non-Anthropic row. Foreign tokens would be stored but unpriced; one daily report says so, the charts do not.
- **Already neutral**: ledger row shape (free-text `model` and `account_id`), the trigger-derived Cost column and Stats rollups, the billing service catalogue, call-log correlation, the sign-in flow states, and the host services `PlaceIconPicker` and `TaskTitleGenerator`.

## Findings

### One-shot generation

#### Call sites (complete for the repo)

Searched `plugins`, `sidequests`, `gateway`, `research/scripts`. No call passes tools, files or images; url-extract puts the page's text in the prompt. "Held" = wrapped in `heldAtClaudeLimit`. Every call is also logged in `claude_cli_calls` (concrete model, prompt, output, cost); the last column is what the feature itself stores.

| Feature | file:line | Tier | Structured output | Tools / files / images | Limit handling | Stored provenance |
|---|---|---|---|---|---|---|
| Task title and short title | `plugins/tasks/plugins/task-title/machine/internal/generate-title.ts:82` | haiku | no, two text lines parsed | none | held `:113` | no model |
| Short title for a fixed title (same call) | `plugins/tasks/plugins/task-title/machine/internal/short-title-job.ts:107` | haiku | no | none | held `:107` | `sourceTitle`, no model |
| Background supervisor icon | `plugins/tasks/plugins/background-supervisors/machine/internal/icon-job.ts:48` | haiku | no, one token | none | held `:47` | no model; call correlated by role id |
| Conversation category | `plugins/conversations/plugins/conversation-category/machine/internal/classify-job.ts:118` | haiku | no, JSON text parsed by hand | none | **not held**: any CLI error is a `console.warn`, retried next turn (`:128`) | source literal **`"haiku"`** (`:178`) |
| Turn summary | `plugins/conversations/plugins/conversation-view/plugins/turn-summary/machine/internal/job.ts:96` | haiku | no, markdown parsed | none | **not held**: warn and return (`:106`) | no model |
| Config merge placement | `plugins/config_v2/plugins/auto-merge/machine/internal/place.ts:63` | sonnet | no, JSON text parsed by hand | none | **not held**, on purpose: recorded as skipped (`:141`) | `model: "sonnet"` (`:151`) and skip reasons |
| Page icon | `APPS/pages/plugins/auto-icon/machine/internal/generate-icon.ts:93` | haiku | no | none | held in the job, not on Regenerate (`:104`) | no model |
| Mail sorting (`.model`, `.model-new` jobs) | `APPS/mail/plugins/sorting/machine/internal/model-call.ts:24` | haiku | **yes** (`:28`) | none | held (`model-job.ts:285`) | concrete model id; ask fingerprint on failures |
| Mail sorting check replay (same call) | `APPS/mail/plugins/sorting/plugins/check/machine/internal/replay.ts:144` | haiku | **yes** | none | **not held**: stream error (`:167`), 4 in parallel (`:52`) | nothing |
| Events web-page extraction | `APPS/events/plugins/sources/plugins/url-extract/machine/internal/extract.ts:41` | sonnet | no, JSON text parsed by hand | none | held `:40` | call shown in the run pane by correlation id |
| Flashcards "10 more" (toki pona) | `APPS/flashcards/plugins/toki-pona/machine/internal/generate.ts:98` | sonnet | **yes** (`:102`) | none | **not held**: message shown (`APPS/flashcards/plugins/generate/machine/internal/job.ts:71`) | no model |
| Flashcards ask reply | `APPS/flashcards/plugins/ask/machine/internal/reply.ts:125` | sonnet | **yes** (`:129`) | none | **not held**: message shown (`APPS/flashcards/plugins/ask/machine/internal/job.ts:59`) | no model; correlated by message id |
| Place map icon | `APPS/places/plugins/places-core/machine/internal/haiku-picker.ts:15` | haiku | no | none | held in the job, not on Regenerate (`:26`) | no model |

- `runClaudeReadOnly` (Read/Grep/Glob, `CC/server/internal/run-claude-read-only.ts:70`) has **no production caller**. `CC/CLAUDE.md` still says the sidequest autopilot's triage uses it.
- Places "Ask Sonnet" and `submit_conversation_summary` are agent conversations, not one-shot calls.
- Claude Code sessions that generate nothing: readiness probe (`CC/plugins/availability/server/internal/probe.ts:22`), usage read (`RS/machine/internal/usage-probe.ts:49`), model menu (`MP/plugins/catalog/machine/internal/cli-models.ts:65`), sign-in (`CC/plugins/sign-in/machine/internal/run.ts:209`).
- Outside plugins: `install.sh:2284-2287` installs the Claude CLI and runs `claude -p --permission-mode bypassPermissions` to repair a failed install.

#### What these calls need from a provider

Read from `CC/server/internal/run-claude-print.ts` and `CC/plugins/sdk/server/internal/turn.ts`:

- a system prompt that **replaces** the default (`run-claude-print.ts:153`), no tools (`:152`), no project instructions (cwd `/tmp`, `:151`), no saved session (`:249`)
- a schema-checked answer; the schema is sent as JSON Schema draft-07 (`:182`)
- a hard time limit that ends the process (`turn.ts:160`); callers use 12 s to 120 s
- one final result with a success or error verdict (`:289`)
- typed errors: usage limit (`:295`), connection vs sign-in (`turn.ts:76`, `:110`), unusable output (`:116`), interrupted (`:100`)
- tokens per model and total cost (`:285`)

Whether Codex offers a replaced system prompt, a no-tools mode or schema-checked output: unknown.

#### F1. No provider-neutral generation call. R, M
- **Assumes**: a one-shot call is an Agent SDK turn on the active Claude account.
- **Evidence**: `CC/server/internal/run-claude-print.ts:142,246-249`; the 11 call sites.
- **Breaks**: no call can go to another provider. Any non-timeout failure also re-probes the Claude login (`:273`, `:279`).
- **Fails**: no spelling for it exists.
- **Missing**: generation provider.

#### F2. Callers depend on Claude's error classes. R, S
- **Assumes**: failures are `ClaudeCliError` (`run-claude-print.ts:57`) or its subclasses `ClaudeUsageLimitError` (`:71`), `ClaudeInterruptedError` (`:100`), `ClaudeOutputError` (`:116`).
- **Evidence**: imported by conversation-category, turn-summary, auto-merge, mail sorting and its check, flashcards ask and generate.
- **Breaks**: another provider's error skips these branches: a limit is no longer "try again later", and mail sorting cannot tell unusable output from a failed call (`model-job.ts:288`).
- **Fails**: loudly in most (rethrown); mail sorting would label it `call`.
- **Missing**: neutral generation errors.

#### F3. Model choice is a Claude family, hard-coded per feature. R, S here (the vocabulary itself is in model-provider)
- **Assumes**: tiers are `haiku | sonnet | opus | fable` (`MP/core/registry.ts:4`).
- **Evidence**: the Tier column above. No one-shot feature has a model setting; the choice is a literal in code.
- **Breaks**: no user choice of provider or model per feature.
- **Fails**: type error for any other name.
- **Missing**: capability tier (small / medium), or a setting per feature.

#### F4. Claude family names stored as provenance. D, S
- **Category source**: enum `["haiku","manual"]`, default `"haiku"` (`plugins/conversations/plugins/conversation-category/core/internal/schemas.ts:14,25`). It means "automatic". A migration is needed to rename it; otherwise keep it as a legacy value.
- **Config merge record**: `model: z.string()` (`plugins/config_v2/core/internal/merge/merge-record.ts:134`) holds `"sonnet"`. No migration needed.
- **Skip reasons**: `"no-claude-account"`, `"usage-limit"` (`merge-record.ts:110-112`), stored in the records. The first needs a neutral name with the old one still read.
- **Mail sorts**: `model` text (`APPS/mail/plugins/sorting/server/internal/tables.ts:76`) and `failed_ask` (`:74`). Free text, no migration. The fingerprint includes the model, so a provider change makes failed mail eligible for another try.
- **Fails**: silently misleading (a Codex pick recorded as `"haiku"`).

#### F5. The call log cannot say which provider or account ran a call. D, S-M
- **Stored**: `claude_cli_calls` (fields at `CC/core/resources.ts:50-88`): model, source, prompt, output, error, duration, correlation id, cost. No provider or account column. Capped at 1000 rows (`:109`).
- **Breaks**: `model` uses `StoredModelSchema` (`:53`). A name outside Claude's grammar is read back as the fallback Claude model (`MP/core/stored.ts:78`; `MP/core/stored.test.ts:28` shows it with `gpt-5-turbo`), so a Codex call would be **shown as a Claude model**. A malformed-model reporter fires.
- **Migration**: add provider (and account); widen the model type. Old rows are all Claude.

### Usage limits

#### F6. Limits are two fixed Claude windows. R + D, M
- **Assumes**: every plan has a 5-hour `session` and a 7-day `week` window (`RS/core/claude-usage.ts:66-73`; ids at `RS/core/usage-limits.ts:7`).
- **Sources**: Claude's `rate_limit_event` (`claude-usage.ts:94-104`) and `get_usage`, read through an SDK method named `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET` (`RS/machine/internal/usage-probe.ts:61`).
- **Stored on disk, not in the DB**: one JSON file per account, `<accountId>.json` or `system@<login uuid>.json` (`claude-usage.ts:29-35`). Short-lived readings, so no migration; a second provider needs its own names.
- **Breaks**: other window lengths, more windows, or per-model limits cannot be written. Which windows Codex reports: unknown.
- **Fails**: silently. No file means "no limit reached" (`usage-limits.ts:54`).
- **Missing**: a list of windows (label, length, used, reset).

#### F7. The limit hold and quota watch follow the one active Claude account. R, M
- **Evidence**: `heldAtClaudeLimit` (`RS/machine/internal/limit-hold.ts:75`) reads known limits by Claude account (`:91`), refreshes with `get_usage` (`:95`) and waits on `claude.quota-available` (`:107`). The event carries only `accountId` (`RS/server/internal/tables-quota-event.ts:11-22`). The watch judges the active account only (`RS/machine/internal/quota-watch.ts:28-39`).
- **Breaks**: a Codex call would wait on Claude's quota, or not wait on its own. Waking on the wrong provider is possible too.
- **Fails**: silently (a needless wait), or loudly as `UnplacedClaudeLimitError` (`limit-hold.ts:146`) when no window reads full.
- **Also**: 6 of the 13 paths are not held (see the table).
- **D part**: the event name is stored in trigger rows and in sleeping jobs (inference); renaming needs both names for a while.

#### F8. Screens that read the Claude quota directly. R, S
- `useClaudeQuota` (`RS/web/internal/use-claude-quota.ts:23`) is used by mail's "Not sorted yet" mark (`APPS/mail/plugins/facts/web/components/fact-marks.tsx:105,117`). It must follow the provider that sorts mail.
- The supervisors' weekly spend window starts at the Claude account's weekly reset (`plugins/tasks/plugins/background-supervisors/plugins/spend/web/internal/windows.ts:46-83`). Another provider's account would have no entry there, so its spend would not be in the asked windows (inference; silent).

### Accounts and sign-in

#### F9. An account has no provider, and one account is active for everything. R + D, L
- **Evidence**: account `{id, name, addedAt}` (`CC/plugins/accounts/core/internal/accounts.ts:76`); `{accounts, active}` (`:85`); `"system"` = the computer's Claude Code login (`:22`); credentials must be `sk-ant-…` (`:29`, `:52`) and reach the process through Anthropic variables (`:32`, `:42`).
- **Stored on disk**: `claude-accounts/accounts.json` (`CC/plugins/accounts/data-dirs/index.ts:9`), kind `token | api-key` (`machine/internal/accounts-file.ts:20`), and secrets namespace `claude-accounts` (`server/internal/tokens.ts:13`).
- **Stored in the DB**: account ids `system`, `acct-…`, `unknown`, `claude-login:<uuid>` in `claude_usage_hours.account_id` and `claude_account_spend_carryover` (`CU/server/internal/tables.ts:217-226`); the claude.ai login uuid in `claude_transcript_scans.owner` (`:152`).
- **Breaks**: a Codex account cannot be added; choosing one would move every agent and one-shot call. `"system"` is ambiguous once two CLIs are signed in on the computer.
- **Fails**: loudly on add (a non-`sk-ant` secret throws, `tokens.ts:50`). An older build refuses a file with an unknown kind.
- **Migration**: the file needs a provider with "claude" as default, or a separate store per provider. Two branches share this file, so old builds must still read it. DB ids can stay if new providers use distinct ids.
- **Missing**: provider account, and an active account per provider.

#### F10. Sign-in drives the `claude auth login` command. P, M; its callers are F12
- **Evidence**: `CC/plugins/sign-in/machine/internal/cli-output.ts:14,39` (flags, output reading), `run.ts:67` (one flow at a time), `:209` (environment); methods `claudeai / console / sso` (`core/internal/flow.ts:14`).
- **Neutral part**: flow states idle / waiting / done / failed (`flow.ts:46`).
- **Missing**: sign-in driver per provider. Codex has API key or ChatGPT login; its flow details are unknown.

### Readiness and health

#### F11. "Can an agent start?" is a question about Claude only. R, M
- **Evidence**: `checkLaunchReadiness()` takes no argument (`CC/plugins/availability/server/internal/status.ts:122`); `assertClaudeCodeReady` (`:234`); one status value (`core/internal/resources.ts:13`), built from the SDK's initialize reply (`core/internal/status.ts:89`).
- **Called from**: `plugins/tasks/machine/internal/handle-launch-task.ts:14`, `plugins/tasks/plugins/task-triage/server/internal/dispatch.ts:11`, `plugins/conversations/plugins/agents/machine/internal/handle-launch.ts:20`, `plugins/conversations/server/internal/auto-start-jobs.ts:38`, `plugins/tasks/machine/internal/auto-start-reconcile.ts:4`, `APPS/sonata/plugins/transcription/server/internal/launch.ts:9`, `APPS/mail/plugins/sorting/machine/internal/model-job.ts:268`, `plugins/config_v2/plugins/auto-merge/machine/internal/place.ts:121`.
- **Breaks**: a Codex launch is refused while Claude is signed out (loud, with a wrong reason). It is let through while Codex is signed out, then fails at spawn.
- **Missing**: readiness per provider.

#### F12. Launch buttons draw the Claude problem and the Claude fix. R, S-M
- **Evidence**: `useClaudeCodeLaunchBlock` (`CC/plugins/availability/web/internal/use-claude-code.ts:45`) and `ClaudeCodeFix` (`CC/plugins/sign-in/web/components/claude-code-fix.tsx`), used in `plugins/primitives/plugins/launch/web/components/launch-control.tsx:38`, `launch-agent-popover.tsx:23`, `APPS/home/plugins/new-app/web/components/new-app-page.tsx:9`, `APPS/agent-manager/plugins/welcome/web/components/welcome-view.tsx:20`.
- **Breaks**: every launch surface is blocked by a signed-out Claude, whatever model is picked. Loud, wrong.

#### F13. Claude-specific health rows, panes and reports. R/T, M

| Surface | Where | Class |
|---|---|---|
| Health row "Claude Code" (version, agents, limit, stopped conversations; critical when signed out) | `RS/web/index.ts:21-30`, `RS/web/internal/claude-code-row.ts:75`, `CC/plugins/availability/web/internal/claude-code-health.ts:42` | R: also counts all agents, so it needs a row per provider or a split |
| Health row "Mail sorting" | `APPS/mail/plugins/sorting/core/internal/status.ts:27` (wire field `claudeBlocked`), `web/internal/status-view.ts:33` | R |
| Health row "Billing" | generic; its Claude items come from the services in F18 | N |
| Sidebar foot "Claude account" (account menu, usage bars, links to claude.ai and the Console) | `RS/web/index.ts:31-39`, `RS/web/components/claude-accounts.tsx:216-217,333` | R |
| Settings → Accounts → "Anthropic Admin" | `plugins/auth/plugins/anthropic-admin/web/index.ts:11` | P |
| Settings → Config: category "Auto-classify with Haiku" (`plugins/conversations/plugins/conversation-category/shared/config.ts:47`), turn summary (`…/turn-summary/shared/config.ts:10`), Stats → Cost scope (`plugins/stats/plugins/cost/shared/config.ts:8-10`) | as listed | T |
| Debug → "Claude CLI Calls" | `plugins/debug/plugins/claude-cli-calls/web/index.ts:16-17`, `web/panes.tsx:20-32` | T, plus F5 |
| Report `claude-code-unavailable-at-spawn` | `plugins/conversations/server/internal/spawn-report-kinds.ts:114` | R; kind id stored in reports |
| Report `cost-unpriced-model` | `PT/unpriced.ts:36` | neutral kind, Claude text (`:72`) |
| Crash reports `[claude-cli] …`, `ClaudeUsageReadFailed`, `ClaudeQuotaWatchFailed` | `CC/server/internal/run-claude-print.ts:314`, `RS/machine/internal/usage-probe.ts:131`, `RS/machine/internal/quota-watch.ts:47` | P |
| Report on Claude's model menu | `MP/plugins/catalog/machine/internal/report-kinds.ts:39` | P |

### Usage and cost

#### F14. Usage is read out of Claude transcripts. R, L (hardest)
- **Assumes**: every run writes Claude JSONL under Claude's projects directory.
- **Evidence**: line shape (`UL/core/internal/usage-fold.ts:18`); walk of the projects directory (`CU/machine/internal/jobs.ts:142`); file names are session uuids (`:114`); sub-agent folders (`CU/machine/internal/sync.ts:188`); account from Claude's `session-owner` record (`CU/machine/internal/scan.ts:242`); repo flag from Claude's encoded folder name (`UL/core/internal/classify-projects.ts:14`). The scrolled-back cost stat reads the same lines (`CU/machine/internal/cost-stretch.ts:31`).
- **Breaks**: a Codex conversation costs $0 everywhere: Cost column, Stats, supervisors' spend, billing.
- **Fails**: **silently**. A line without `message.usage` is skipped (`usage-fold.ts:221`), and nothing reports a finished conversation with no usage.
- **Missing**: usage events from the provider, keyed by run and turn. Codex sends token usage notifications; whether they are totals or deltas is unknown.
- **One-shot calls differ**: they file tokens straight from the SDK result (`CC/server/internal/call-tokens.ts:40-46`), so they need only a mapping per provider (S). They always record speed `standard` (`record-call.ts:91`).

#### F15. Dedupe key is Claude's message id and request id. R, S (part of F14)
- **Evidence**: `UL/core/internal/usage-fold.ts:44`; repeated lines of one message keep the largest output (`:226`). Re-read state is per file: `offset`, `tail_hashes` (`CU/server/internal/tables.ts:104-109`, `:142-146`).
- **Breaks**: an entry missing either id is counted every time it appears.
- **Fails**: silently (double count).
- The scan tables are file-shaped, so they stay Claude's (P). A pushed usage event needs its own idempotency key.

#### F16. Token ledger: the row fits, the vocabulary is Claude's. D, S-M
- **Stored**: `claude_usage_hours`, key (account, hour, source, model, speed, origin), ten token columns (`UL/server/internal/tables.ts:48-83`). Kinds: input, output, cache read, cache write 5 min, cache write 1 h (`UL/core/internal/buckets.ts:43`), each split at 200k tokens (`:82`).
- **Can it hold another provider?** Yes for input, output and cached input, with cache writes at 0. `model` and `account_id` are free text. Gaps:
  - no **provider** column; it could only be guessed from the model name
  - no class for **reasoning tokens**; whether Codex reports them apart from output is unknown
  - input is assumed to **exclude** cached tokens (inference). A provider whose input includes them would be charged twice, silently
  - speeds are only `standard | fast` (`buckets.ts:40`); any other becomes standard silently (`usage-fold.ts:71`)
  - the 200k tier limit is fixed in the stored split, so another threshold cannot be rebuilt later
- **Source ids**: `conv:`, `cli:`, `session:` (`UL/core/internal/source.ts:14`). `conv:` is neutral; `session:` holds a Claude session uuid.
- **Migration**: a provider column with default `claude`. Renaming the `claude_*` tables, view and triggers is optional.

#### F17. Price table keeps Anthropic models only. R, S
- **Evidence**: `isAnthropicRelevant` (`PT/price-table.ts:50`, applied `:82`). The bundled fallback has 406 entries, and six OpenAI-style names I tried match none of them.
- **Lookup**: exact, then a list of prefixes that already includes OpenAI's (`PR/core/internal/pricing.ts:15`), then **substring in either direction** (`:88-91`). Once other providers' rows are in the table, a short name can match the wrong model silently (inference).
- **Rates**: a missing cache rate becomes 0 (`price-table.ts:139`); right only if the provider does not charge for it.
- **Breaks**: cost is NULL and added as 0 dollars. **Loud** once a day (`cost-unpriced-model`), **silent** in every chart.
- **Stored**: `claude_price_versions`, `claude_model_rates` keyed by version, model, speed (`PR/server/internal/tables.ts:36,61`). No provider; no migration unless two providers share a model name.

#### F18. Billing and charts call everything Claude. R, S-M
- `claude-code` service, provider `anthropic`, sums the **whole** ledger with no filter (`CU/server/internal/billing.ts:27-48,66-79`). Codex spend would show as "Claude Code at API prices". Silent.
- Stats → Cost turns names into Claude ids and falls back to the text before the first dash (`plugins/stats/plugins/cost/server/internal/answers.ts:44-54`): `gpt-5-codex` gets family `gpt`. It works, by accident.
- `scripts/verify-vs-ccusage.ts` compares with `ccusage claude session` over Claude's folder (`:290`). P.
- Supervisors' spend labels unowned sessions "Claude Code outside equin" (`plugins/tasks/plugins/background-supervisors/plugins/spend/server/internal/tree.ts:232`). T.
- `claude-max`, `anthropic-console`, `anthropic-api` (`plugins/integrations/plugins/anthropic-billing/server/internal/services.ts:10,36`, `api-cost.ts:39`) are P. A new provider adds its own services; the catalogue already allows it.

### Provider-owned code and text

#### F19. Claude-only code that stays behind a boundary. P
- SDK wrapper: `CC/plugins/sdk/server/internal/session.ts:42,82`, `turn.ts`, `initialize.ts`, the bundled binary, and the build step that runs it once (`CC/plugins/sdk/cli/internal/exec-scan.ts:44`).
- Lint rules `no-claude-bin-spawn` and `no-direct-sdk-query` (`CC/plugins/sdk/lint/`). Nothing equivalent guards another provider's binary.
- Computer login watcher (`CC/plugins/accounts/machine/internal/system-login.ts:15`) and the Claude-in-Chrome guard (`CC/plugins/accounts/guard/index.ts:13`).
- History import and archive in `CU/machine/internal/` (one-time Claude history).

#### F20. Process detection by the name `claude`. R, S
- `plugins/debug/plugins/sentinel/server/internal/cpu-saturation.ts:95-96` treats a process as an agent if it is called `claude` or `equin · …`.
- **Breaks**: a Codex process under another name has its CPU attributed to no conversation. Silent. Starting it under the `equin · conv-…` name avoids this.

#### F21. Text that names Haiku, Sonnet or Claude. T, M in total
- Places: "Ask Sonnet", "Sonnet's picks" (`APPS/places/plugins/places-map/web/components/{ask-pick-pin,ask-pill,ask-thread,universal-search,places-phone}.tsx`), "Icon by Haiku" (`place-card.tsx:656`), profile label (`APPS/places/plugins/ask/machine/internal/profile.ts:22`). The run itself pins `model: "sonnet"` (`APPS/places/plugins/places-map/web/internal/use-ask.ts:62`), which is **R**, as is the profile's use of Claude tool names (`profile.ts:28-31`).
- Flashcards limit messages (`ask/machine/internal/job.ts:60`, `generate/machine/internal/job.ts:72`), mail status texts (`APPS/mail/plugins/sorting/machine/internal/status.ts:69-73`), merge skip texts (`plugins/config_v2/plugins/auto-merge/core/internal/placement-text.ts:7-8`), and job descriptions such as "Asks Claude Haiku…" (`APPS/pages/plugins/auto-icon/machine/internal/auto-icon-job.ts:19`).

## Coverage

| Plugin | Class | Finding or reason |
|---|---|---|
| `apps/events/sources/source-detail/runs/model-call` | N | reads the call log by correlation id; affected only by F5 |
| `apps/events/sources/url-extract` | R, T | F1, F3, F7 |
| `apps/flashcards/ask` | R, T | F1, F2, F3, F21 |
| `apps/flashcards/generate` | R, T | F2, F21 |
| `apps/flashcards/toki-pona` | R | F1, F3 |
| `apps/mail/facts` | R, T | F8 |
| `apps/mail/sorting` | R, D, T | F1-F4, F7, F11, F13 |
| `apps/mail/sorting/check` | R | F1, F2 |
| `apps/pages/auto-icon` | R, T | F1, F3, F7, F21 |
| `apps/places/ask` | R, T | F21 (agent profile) |
| `apps/places/places-core` | R, T | F1, F3, F7; call already behind `PlaceIconPicker` (`server/internal/place-icon.ts:49`) |
| `apps/places/places-core/no-icon-picker` | N | the "no model on this host" provider |
| `apps/places/places-map` | R, T | F21 |
| `auth/anthropic-admin` | P | F13; Admin key for the cost report |
| `config_v2/auto-merge` | R, D, T | F1-F4, F11, F21 |
| `conversations/conversation-category` | R, D, T | F1-F4, F13 |
| `conversations/conversation-view/turn-summary` | R, T | F1-F3, F13 |
| `conversations/usage` | R, D, P | F9, F14, F15, F18, F19 |
| `debug/billing` | N | `meter-detail.tsx` is generic; no Claude name in it |
| `debug/claude-cli-calls` | T | F13, F5 |
| `debug/sentinel` | R | F20 |
| `debug/sentinel/machine-usage` | T | one label: "Each agent and its Claude Code" (`core/internal/machine-usage.ts:45`) |
| `infra/claude-cli` | R, D | F1, F2, F5 |
| `infra/claude-cli/accounts` | R, D, P | F9, F19 |
| `infra/claude-cli/availability` | R, P | F11, F12, F13 |
| `infra/claude-cli/sdk` | P | F19 |
| `infra/claude-cli/sign-in` | P, R | F10, F12 |
| `infra/claude-cli/usage-ledger` | R, D | F14, F15, F16 |
| `infra/claude-cli/usage-ledger/pricing` | R, D | F17 |
| `infra/claude-cli/usage-ledger/pricing/price-table` | R, T | F17, F13 |
| `integrations/anthropic-billing` | P | F18 |
| `stats/cost` | R, D, P, T | F13, F18; rollup tables `claude_spend_sources` and `claude_spend_days` (`server/internal/tables.ts:36,59`) have no provider column; both are derived, so they can be rebuilt |
| `tasks/background-supervisors/spend` | R, T | F8, F18 |
| `tasks/task-title` | R, T | F1, F3, F7; call already behind `TaskTitleGenerator` |
| `tasks/task-title/filed-titles` | N | the "no model on this host" provider of `TaskTitleGenerator` |

Outside my list but part of the same change: `conversations/runtime-sdk` (F6-F8, F13), `conversations/model-provider` (F3, F5), `tasks/background-supervisors` (icon call, F1), `primitives/launch`, `apps/home/new-app`, `apps/agent-manager/welcome` (F12), `apps/sonata/transcription` (F11), `install.sh`.

## Not checked

- Most of the web files of `task-title`, `sign-in` and `conversation-category` were searched for Claude names, not read in full.
- `CU/machine/internal/{write,history-import}.ts` were only skimmed.
- Fake handlers of the website demo workspace that may copy these live values.
- Whether the current LiteLLM list prices the Codex models: not fetched. The six names tried against the bundled fallback were `gpt-5`, `gpt-5-codex`, `gpt-5.1-codex`, `o3`, `o4-mini`, `codex-mini-latest`.
- `install.sh` line numbers come from a search, not a full read.
- Row counts and live data in the DB: not queried.
- Codex, all unknown: window lengths, reasoning tokens, whether input includes cached tokens, usage totals or deltas, schema-checked output, no-tools mode.
