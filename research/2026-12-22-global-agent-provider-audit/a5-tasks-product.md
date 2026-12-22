# a5: tasks, orchestration, database schema, product surfaces

> Area report of [the agent provider audit](../2026-12-22-global-agent-provider-audit.md), which holds the merged view and corrects some Codex "unknown"s (its section 6).
> A path without a known prefix is relative to the plugin the finding is about.

Path prefixes: `P/` = `plugins/`, `T/` = `plugins/tasks/plugins/`, `C/` = `plugins/conversations/plugins/`, `A/` = `plugins/apps/plugins/`. DB figures: main database `equin`, read-only, 2026-12-22. Sizes are estimates. "Inference" marks what was not read in code.

## Summary

- **No provider dimension exists.** Every launch surface picks one value, a `ModelChoice` whose grammar is Claude families (`haiku|sonnet|opus|fable`, optional version). `conversations.runtime` exists and has a registry, but it has one entry (`sdk`) and no launch surface sets it.
- **Hardest coupling: scratch profiles.** What a read-only agent may do is written as deny lists of Claude tool names plus Claude Code's sandbox. Task triage runs against the main checkout with only that deny list. A provider that ignores those names gets a shell and writes, silently.
- **Stored models do not survive a foreign id.** The tolerant schemas turn an id outside the Claude grammar into a Claude default (with a report), so today's code reading a `gpt-…` row shows and launches the wrong model.
- **Session identity in tasks-core is Claude's**: `claude_session_id`, transcript files, prompt uuids. Hibernation skips a row without a session id, silently.
- **One global readiness gate** (Claude Code installed and signed in) stands before every launch and resume.
- **Eleven one-shot callers** pick a Claude family by name; several stored values and user texts repeat it.
- **Prompt text**: few places name Claude tools. The largest are the root `CLAUDE.md`, the `plan` skill and the scratch instructions, which also depend on `CLAUDE.md` loading and `@path` imports.
- **Already neutral**: turn ids, `waitingFor` constants, mandates, watches, decisions, proposals, handoff notes, the default supervisor prompts, launch-option registry, equin's MCP tools, and image generation (already multi-provider).

## Findings

### 1. Missing: a model identity that names its provider

**1.1 The model id grammar is Claude's families** — R+D, L
- Assumed: a model is `<family>-<major>[-<minor>]`, a choice is a family or a pinned version, the CLI name is `claude-<id>`.
- Evidence: `C/model-provider/core/registry.ts:4` (`MODEL_TIERS`), `C/model-provider/core/registry.ts:141` (default choice `opus`), `P/conversations/plugins/runtime-sdk/server/internal/launch-options.ts:153` (`cliFlagFor`).
- Breaks: no other provider's id parses. Strict schemas (endpoints, MCP) refuse it, loudly.

**1.2 A stored foreign id becomes a Claude model** — R+D, M
- Evidence: `C/model-provider/core/stored.ts:56` and `C/model-provider/core/stored.ts:63` (normalize), `C/model-provider/core/stored.ts:78` and `C/model-provider/core/stored.ts:84` (tolerant schemas), `C/model-provider/core/catalog.ts:101` (`FALLBACK_MODEL`).
- Used by `conversations.model` (`T/tasks-core/core/internal/fields.ts:236`), the auto-start marker, agents and launch prompts.
- Breaks: the value is replaced and one report per distinct value is filed. It matters for old code reading new rows: a worktree or rollback on an older build.

**1.3 Every launch surface picks a model and nothing else** — R, L in total
- Task launch option: `T/auto-start/plugins/launch-option/core/internal/option.ts:13`, `T/auto-start/plugins/launch-option/web/index.ts:29`; endpoint body `P/tasks/core/endpoints.ts:34`.
- MCP `add_task`: `P/tasks/machine/internal/mcp-tools.ts:314` (names the families, advises Sonnet for mechanical work). `edit_task`: `P/tasks/server/internal/manage-tools.ts:316`.
- Launch buttons: `P/primitives/plugins/launch/web/components/launch-control.tsx:172` (default model, visible models, mod+N).
- Agents: `C/agents/core/entity.ts:38`, `C/agents/machine/internal/handle-launch.ts:45`. An agent stores a model but no effort or runtime.
- Automations: `T/automations/core/internal/config.ts:50`, `T/automations/core/internal/config.ts:189`.
- Supervisor sessions: `T/background-supervisors/plugins/sessions/server/internal/launch.ts:56`, `T/background-supervisors/plugins/sessions/core/internal/endpoints.ts:7`.
- Launch prompts: `C/conversation-view/plugins/launch-prompts/shared/config.ts:21`.
- Side chats: `C/agent-thread/web/internal/use-start-thread.ts:22`.
- Mandate grants (which models a supervisor may use): `T/tasks-core/core/internal/tasks-file.ts:21`.
- Core launch: `P/conversations/server/internal/lifecycle.ts:410` (model), `P/conversations/server/internal/lifecycle.ts:513` (runtime, from the caller or inherited).
- Menu bar, browser extension and Wish have no model code of their own: they use the task launch options. Voice has none either; it needs a runtime with `streamsReplies`.
- Breaks: provider choice cannot be expressed. Loud (nothing to pick).

**1.4 Model defaults written as family names per feature** — D, M
- `P/hints/plugins/ask/core/internal/config.ts:23` and `P/hints/plugins/ask/web/internal/use-ask.ts:127` (`"sonnet"`); `T/decisions/plugins/ask/core/internal/config.ts:17` and `T/decisions/plugins/ask/web/internal/use-decision-chat.ts:36` (`"opus"`); `T/task-triage/shared/config.ts:93` (`"sonnet"`); `A/image-studio/plugins/thread/core/internal/config.ts:21`; `C/summary/machine/internal/mcp-tools.ts:19` (`"sonnet"`, constant); `A/places/plugins/places-map/web/internal/use-ask.ts:62` (`"sonnet"`, constant).
- User config holds `defaultModel: "fable"` and deps-upgrades `model: "opus"`. A grammar change must accept or migrate these.
- Breaks: these features always start a Claude model, silently from the user's view.

**1.5 The all-conversations model filter** — D, S
- `C/all-conversations/core/internal/collection.ts:35` lists model and runtime; `config/conversations/all-conversations/all-conversations.jsonc:11` is a saved view filtering `fable-5`.

### 2. Missing: a permission model for restricted agents that is not tool names

**2.1 Scratch profile contract** — R, L
- Assumed: rules merged into Claude's `--settings`, bypass mode with deny rules removing tools, Claude Code's own Bash sandbox, instructions delivered as `<dir>/CLAUDE.md`, a trust dialog.
- Evidence: `C/workspace/server/internal/scratch-profile.ts:22`, `C/workspace/server/internal/scratch-profile.ts:30`, `C/workspace/server/internal/scratch-profile.ts:39`; `C/workspace/plugins/scratch/server/internal/scratch-workspace.ts:46`, `C/workspace/plugins/scratch/server/internal/scratch-workspace.ts:54`; union with policy rules `C/runtime-sdk/server/internal/launch-options.ts:178`.
- Breaks: rules naming unknown tools match nothing. Silent. Instructions are never read by an agent that reads `AGENTS.md`. Silent.

**2.2 Triage is read-only only through a deny list** — R, S once 2.1 exists
- `T/task-triage/server/internal/profile.ts:64` denies `Edit, Write, NotebookEdit, Bash`, with no sandbox; `T/task-triage/server/internal/profile.ts:33` points it at the main checkout. 745 triage launches in 30 days.
- Breaks: a non-Claude agent could write to or run commands in main. Silent.

**2.3 Other profiles with the same shape** — R, S each
- `P/hints/plugins/ask/machine/internal/profile.ts:71`, `T/decisions/plugins/ask/machine/internal/profile.ts:60` (both also `sandbox: true`), `A/image-studio/plugins/thread/machine/internal/profile.ts:38`, `A/sonata/plugins/transcription/server/internal/profile.ts:70`, `P/debug/plugins/scratch-hello/server/internal/profile.ts:36`, `A/places/plugins/ask/machine/internal/profile.ts:29` (allows `WebSearch`, `WebFetch`).
- Image Studio and Places deny Bash and writes by name with no `sandbox`, so they fail like triage, but from a scratch folder.

**2.4 Guards contributed by product plugins** — R, S
- `T/task-mandate/plugins/manage-grant/guard/index.ts:16` matches tool `Bash` and reads its command. The server route still checks, so this fails soft.
- `A/prototypes/guard/index.ts:1` gives a file hint on Claude's file tools, to deliver a doc Claude would not load by itself. Silent absence.

### 3. Missing: project instructions independent of CLAUDE.md

**3.1 `@path` imports carry whole contexts** — R, M
- `T/decisions/plugins/ask/core/internal/instructions.ts:62` (`@{{contextFile}}`) is the only way the decision's context reaches the agent. `P/hints/plugins/ask/core/internal/instructions.ts:24` and `P/hints/plugins/ask/machine/internal/repo-context.ts:8` do the same for the repo's docs. The root `CLAUDE.md` imports `@docs/plugins-compact.md`.
- Breaks: the agent sees a literal `@…` line and answers without context. Silent. Whether Codex expands such lines: unknown.

**3.2 The repo has no `AGENTS.md`** — R, M
- Rules live in `CLAUDE.md` files (root and per plugin) and in 7 skills under `.claude/skills`. Codex reads `AGENTS.md`, so it would start with no project rules. Silent.

### 4. Missing: a neutral session and turn identity in the task schema

**4.1 `claudeSessionId` across tasks-core** — D, M
- `T/tasks-core/core/internal/fields.ts:248`, `T/tasks-core/server/internal/tables.ts:276` (index), `T/tasks-core/server/index.ts:190`, `T/tasks-core/core/resources.ts:516` and `T/tasks-core/core/resources.ts:627` (sent to the browser).
- Breaks: the column can hold another provider's thread id as text, but readers treat it as a Claude transcript name. Mixed.

**4.2 Hibernation needs a Claude session id** — R, S
- `T/tasks-core/server/internal/queries/conversations.ts:193`. A provider that leaves the column null is never hibernated, so its processes stay up. Silent.

**4.3 Transcript files are the only record of a conversation** — R, L (runtime area owns the fix)
- `T/tasks-core/server/internal/queries/conversations.ts:138` keeps transcripts alive against Claude Code's `cleanupPeriodDays`. `P/conversations/server/internal/lifecycle.ts:394` forks by copying transcript lines and replacing the session id.
- `T/decisions/plugins/ask/machine/internal/context.ts:12` hands transcript paths to the decision agent; `T/decisions/plugins/ask/core/internal/instructions.ts:44` describes them as JSONL to search.
- Breaks: no file, so nothing to read. Failure mode for a missing file here: not checked.

**4.4 Runtime column default** — D, S
- `T/tasks-core/server/internal/tables.ts:250` defaults to `"sdk"`; the catalog has one entry, `C/runtime-catalog/core/runtimes.ts:17`. All ~11.3k rows hold `sdk`, which is a correct backfill for Claude.

### 5. Missing: readiness per provider

**5.1 One Claude Code gate blocks every launch** — R, M
- `P/conversations/server/internal/lifecycle.ts:323` and `P/conversations/server/internal/lifecycle.ts:1192`; `P/conversations/server/internal/auto-start-jobs.ts:330` (stays armed); `P/tasks/machine/internal/handle-launch-task.ts:14`; `P/tasks/machine/internal/auto-start-reconcile.ts:4`; `T/task-triage/server/internal/dispatch.ts:135`; `A/sonata/plugins/transcription/server/internal/launch.ts:49`; implementation `P/infra/plugins/claude-cli/plugins/availability/server/internal/status.ts:234`.
- Breaks: with Claude signed out, a ready Codex cannot launch. Loud (409), and queued tasks wait.

**5.2 The same gate in the UI** — R, M
- `P/primitives/plugins/launch/web/components/launch-control.tsx:245`, `P/primitives/plugins/launch/web/components/launch-agent-popover.tsx:209`, `A/agent-manager/plugins/welcome/web/components/welcome-view.tsx:168`, `A/home/plugins/new-app/web/components/new-app-page.tsx:93`. The only fix offered is the Claude sign-in.

### 6. Missing: effort as a per-provider capability

**6.1 Effort levels are Claude CLI flags, plus `ultracode`** — R+D, M
- `C/effort-provider/core/registry.ts:10`, `C/effort-provider/core/registry.ts:38` (ultracode is a Claude settings key), `C/effort-provider/core/registry.ts:90` (unknown stored value degrades to `high`, console error only).
- Stored per task in `tasks_ext_effort.level` (`T/task-effort/shared/schemas.ts:16`), re-applied on resume (`P/conversations/server/internal/lifecycle.ts:134`). All 142 rows are `ultracode`.
- Breaks: `ultracode` has no meaning elsewhere. A dropped setting would be silent (inference).

**6.2 Effort copy** — T, S: `T/task-effort/core/internal/option.ts:7`, `T/task-effort/web/components/effort-pill.tsx:16`.

### 7. Missing: a provider-neutral one-shot call

**7.1 Eleven callers pick a Claude family** — R, M
- Haiku: `T/task-title/machine/internal/generate-title.ts:83`, `T/background-supervisors/machine/internal/icon-job.ts:49`, `C/conversation-category/machine/internal/classify-job.ts:119`, pages auto-icon, turn summary, places-core, `A/mail/plugins/sorting/machine/internal/model-job.ts:122`.
- Sonnet: events url-extract, flashcards ask, flashcards toki-pona. Also config_v2 auto-merge.
- Breaks: they always spend the Claude account. Loud when Claude is absent.

**7.2 The usage-limit hold comes from the agent runtime plugin** — R, S
- `T/task-title/machine/internal/generate-title.ts:7` imports `heldAtClaudeLimit` from `runtime-sdk/machine`; the icon job does too.

**7.3 Claude named in stored one-shot results** — D, S
- `C/conversation-category/core/internal/schemas.ts:14` (source `haiku|manual`), `P/config_v2/core/internal/merge/merge-record.ts:111` (skip reason `no-claude-account`). Both need an alias or a migration if renamed.

### 8. Missing: provider-neutral usage and cost

**8.1 Spend is shaped by Claude's plan and cache prices** — P for the collector, R for consumers, L
- Tables in the column table below: 5-minute and 1-hour cache creation, below/above long context, account ids.
- Consumers: `T/background-supervisors/plugins/spend/server/internal/spend-query.ts:126`, `T/background-supervisors/plugins/spend/server/internal/tree.ts:199`, `T/background-supervisors/plugins/spend/web/internal/windows.ts:4` (weekly plan window), `P/stats/plugins/cost/shared/config.ts:10`.
- Breaks: another provider's spend is missing from totals. Silent, and it understates cost.

### 9. Prompt text naming Claude tools or behaviours

**9.1 Root `CLAUDE.md` and the `plan` skill** — T, M
- `CLAUDE.md:27` (`EnterPlanMode`), `CLAUDE.md:31` (`run_in_background`, re-invoked on exit), `CLAUDE.md:137` (subagent `model: "opus"`/`"sonnet"`). `.claude/skills/plan/SKILL.md:26` (Explore agents), `.claude/skills/plan/SKILL.md:31` (models), `.claude/skills/plan/SKILL.md:65` (`AskUserQuestion`).
- `CLAUDE.md:31` is also behaviour: it needs a background shell that wakes the agent. For Codex: unknown.

**9.2 The mandate line for handed-back runs** — R+T, S
- `T/outcome-report/core/prompts.ts:19` tells the agent to use `AskUserQuestion`; `T/outcome-report/machine/internal/question-bell.ts:35` and `T/outcome-report/machine/internal/watch-source.ts:44` react to that relayed question.
- Breaks: an agent without that tool asks in prose, and the supervisor is not woken by a question. Silent.

**9.3 Scratch instructions** — T, S each
- `T/task-triage/server/internal/profile.ts:33`, `T/decisions/plugins/ask/core/internal/instructions.ts:51`, `P/hints/plugins/ask/core/internal/instructions.ts:47`, `A/places/plugins/ask/machine/internal/instructions.ts:73` (`WebSearch`, `ToolSearch`), `C/summary/machine/internal/prompt.ts:83`.

**9.4 Tool results and command output** — T, S
- `P/framework/plugins/cli/plugins/await/cli/run.ts:347` (`run_in_background: true`); `P/infra/plugins/mcp/plugins/browser/guard/index.ts:17` (Claude-in-Chrome, ToolSearch); `T/orchestration/plugins/message/server/internal/agents.ts:241` ("its Claude Code looks wedged"); `P/auth/plugins/privileged-access/plugins/folder-write/machine/internal/permission.ts:25` ("Write and Edit tools").

**9.5 Preprompts are an append to Claude Code's prompt** — R+T, S
- `C/preprompts/shared/config.ts:46`, `T/task-preprompt/server/index.ts:24`; delivered through `appendSystemPrompt` (`C/runtime-sdk/server/internal/launch-options.ts:174`). Codex has developer instructions.
- User data: 4 stored preprompt texts and one prompt template mention Opus or Sonnet. User-owned text, no migration.

**9.6 Mid-session context changes** — R, S
- `T/mandate-presets/shared/policies.ts:45` grants self-compaction. `T/orchestration/plugins/mandate/plugins/change-notice/server/internal/send.ts:44` reconnects the MCP server in a live session. For Codex: unknown.

### 10. User-facing copy

**10.1 Labels naming a model** — T, S
- `T/decisions/plugins/ask/web/components/decision-ask.tsx:233` says "Ask Opus" whatever model is configured (wrong today if changed).
- Places says "Sonnet" and "Icon by Haiku" in several components. `A/places/plugins/places-map/web/internal/use-ask.ts:113` writes an "Ask Sonnet: " task title that `A/places/plugins/places-map/web/internal/use-ask.ts:151` strips again: **D**, the prefix is stored.

**10.2 Website** — T, S
- `A/website/plugins/pages/plugins/foundations/web/components/iceberg-section.tsx:166` ("What equin brings on top of Claude."), `A/website/plugins/pages/plugins/foundations/web/components/agent-crew.tsx:115`, `A/website/plugins/pages/plugins/foundations/core/page.ts:8`; `README.md:28` ("on top of raw Claude").
- Download: `A/website/plugins/pages/plugins/download/web/components/download-install.tsx:68` (deep links to Claude Code and the Claude app). Their click events are stored analytics keys: `A/deploy/plugins/analytics/plugins/sessions/web/internal/events.ts:29`.
- The story page is personal history: no change. Demo and promo-film seeds write Claude-shaped transcripts, so they follow any transcript change.

**10.3 Installer** — P+T, S
- `install.sh:2284` installs Claude Code and `install.sh:2287` runs it for "Fix with Claude".

### 11. DB columns, repo-wide

| Table.column | What rows hold | Migration |
|---|---|---|
| conversations.model | Claude ids such as `opus-5-5`, `sonnet-4-6`, `fable-5` | Only if ids gain a provider prefix; else provider derivable from runtime |
| conversations.runtime | `sdk` in every row | No; new value per provider |
| conversations.claude_session_id | uuid, all non-null rows | Rename only; values valid |
| conversations.waiting_for | `question` 8; legacy `approve AskUserQuestion` 4, `dialog open` 2, `permission prompt` 2 | No |
| conversation_sessions.claude_session_id | uuid, NOT NULL, 11,121 rows | Rename; provider needed to read it |
| conversations_ext_sdk_agent.* | 5,996 rows: session id, Claude CLI version, last prompt uuid, tool-use id, file position | No; owned by the Claude runtime |
| conversations_ext_sdk_agent_stop.account | set in all 5,807 rows | Account needs a provider |
| conversation_turns.prompt_uuid | Claude transcript uuid in 4,364, null in 121 | Another provider needs its own turn anchor |
| conversations_ext_context_usage.usage | 4,920 rows, Claude `/context` JSON | Provider-specific payload, or a neutral subset |
| conversations_ext_usage | cost, tokens, cache reads, agent count | No |
| conversation_usage_files | 7,017 session + 6,236 subagent transcript paths | No; Claude only |
| conversations_ext_turn_summary.message_id | message id; values not sampled | Unknown |
| active_data_bindings.message_id | 372 rows, `msg_01…` (Anthropic) | No, opaque; another provider needs a stable message id |
| outcome_report_handbacks.message_id | 1,234 `msg_01…`, 1,254 null | Same |
| compaction_context_sends.agent_id, privileged_noted.agent_id / session_id | Claude subagent id (nullable) / session uuid (2 rows) | No |
| conversation_summaries.model | `claude-sonnet-4-6`, 2 rows: raw CLI spelling | Normalize if model ids are unified |
| conversation category source | default `haiku` | Yes, if renamed |
| tasks_ext_auto_start.auto_start_model | `opus` 22, `sonnet` 1 | As conversations.model |
| tasks_ext_effort.level | `ultracode`, all 142 rows | Meaning is Claude-only |
| agents.model | null 60, `sonnet` 15 | As conversations.model |
| task_handoffs.model | null in all 3 rows | No |
| mandate grants (jsonb, `model`) | optional `ModelChoice`; values not sampled | As conversations.model |
| claude_cli_calls | `haiku-5-5` 992, `sonnet-5-6` 8; prompt, output, cost | Table name; needs provider |
| claude_usage_hours | raw `claude-opus-5-5`…, account `system` / `unknown` / `acct-…`, Claude cache tiers | Provider-owned, or a neutral ledger beside it |
| claude_usage_sources, claude_transcript_scans, claude_usage_history_imports | project dirs, transcript paths | No; Claude only |
| claude_spend_*, claude_account_spend_carryover, claude_model_rates, claude_price_versions | derived spend; LiteLLM prices with 5m/1h cache rates | Provider-owned |
| mail sorting `model` (`A/mail/plugins/sorting/server/internal/tables.ts:76`) | nullable model id; not sampled | As conversations.model |
| image_gen_requests / images provider, model | `google`, `runware` | No; already neutral |

`tasks_ext_triage` and `background_supervisors` have no model column.

## Coverage

| Plugin | Class | Finding or reason |
|---|---|---|
| apps/agent-manager/icons | N | "Agent" is an icon family |
| apps/agent-manager/welcome | R | 5.2 |
| apps/deploy/analytics/sessions | D/T | 10.2 |
| apps/deploy/deploy-requests | N | false positive |
| apps/file-explorer/browser | N | "Edit" is a UI label |
| apps/home/new-app | R | 5.2 |
| apps/image-studio/thread | R/D | 1.4, 2.3 |
| apps/projects/tasks | N | false positive |
| apps/prototypes | R | 2.4 |
| apps/sonata/transcription | R/T | 2.3, 5.1; its launch prompt cites CLAUDE.md |
| conversations/agents | R/D | 1.3; id prefix `agent-` resembles Claude subagent ids (overlap is inference) |
| conversations/all-conversations | D | 1.5 |
| conversations/preprompts | R/T | 9.5 |
| debug/mcp-tools | T | one label |
| debug/read-set | N | fixture uses claude_cli_calls; follows a rename |
| debug/scratch-hello | R | 2.3 |
| debug/slow-ops | T | wait-layer text names `/compact` |
| fields/dynamic-enum/config | T | sample labels |
| fields/dynamic-flags/config | T | sample labels |
| hints/ask | R/D/T | 1.4, 2.3, 3.1, 9.3 |
| page/prompt/block | N | search alias "claude" |
| primitives/commit-list | N | `.claude/worktrees` is equin's own checkout path |
| primitives/css/badge | N | lint example text |
| primitives/file-type | N | opus audio; AGENTS.md already listed |
| primitives/file-viewer | N | opus audio |
| primitives/file-viewer/media | N | opus audio |
| primitives/launch | R | 1.3, 5.2 |
| primitives/pane | N | identity snapshot of ids |
| primitives/syntax-highlight/code-preview/mermaid | N | logo list, already has gpt |
| primitives/undo-redo | N | "Edit" group |
| reorder | N | slot-id rename map |
| shell/notifications | N | "Read" is a state |
| tasks | R/T | 1.3, 5.1 |
| tasks/auto-start | D | 1.2, table 11 |
| tasks/auto-start/launch-option | R/D | 1.3 |
| tasks/automations | R/D | 1.3; listed file itself is a false positive |
| tasks/background-supervisors | R | 7.1, 7.2; default prompts neutral |
| tasks/background-supervisors/pane | N | false positive |
| tasks/decisions | N | turn ids are equin's |
| tasks/decisions/ask | R/D/T | 1.4, 2.3, 3.1, 4.3, 10.1 |
| tasks/orchestration/handoff | D | model column, table 11 |
| tasks/orchestration/message | T | 9.4; `claude-` is a legacy conversation id alias |
| tasks/orchestration/watch | N | neutral |
| tasks/outcome-report | R/D/T | 9.2, table 11 |
| tasks/proposals | N | false positive |
| tasks/task-effort | R/D/T | 6.1, 6.2 |
| tasks/task-header | N | false positive |
| tasks/task-ids | N | legacy alias `claude`, recognition only |
| tasks/task-mandate/manage-grant | R | 2.4 |
| tasks/task-preprompt | R/T | 9.5 |
| tasks/task-triage | R/D/T | 1.4, 2.2, 5.1, 9.3 |
| tasks/tasks-core | R/D | 1.2, 4.1 to 4.4 |
| ui/tweakcn/community-browser | N | theme names |
| **Outside the list** | | |
| conversations (root server) | R | 1.3, 4.3, 5.1 |
| conversations/model-provider | R/D | 1.1, 1.2 |
| conversations/effort-provider | R/D | 6.1 |
| conversations/runtime-catalog | D | 4.4 |
| conversations/workspace, workspace/scratch | R | 2.1 |
| conversations/agent-thread | R | 1.3 |
| conversations/conversation-category | R/D | 7.1, 7.3 |
| conversations/summary | D/T | 1.4, 9.3 |
| conversations/conversation-view/launch-prompts | R/D | 1.3 |
| tasks/background-supervisors/sessions, /spend | R | 1.3, 8.1 |
| tasks/task-title | R | 7.1, 7.2 |
| tasks/mandate-presets, orchestration/mandate/change-notice | R | 9.6 |
| apps/places/ask, places-map | R/D/T | 1.4, 2.3, 9.3, 10.1 |
| apps/mail/sorting | R/D | 7.1, table 11 |
| config_v2, config_v2/auto-merge | R/D | 7.1, 7.3 |
| apps/website (foundations, download, demos, promo-film) | T | 10.2 |
| stats/cost | R/T | 8.1 |
| companions, wish | N | use the task launch options |
| media/image-gen | N | already multi-provider |

## Not checked

- User config was read for named files only; a recursive scan of `~/.equin/config` was refused by a guard.
- Values of `conversations_ext_turn_summary.message_id`, mandate-grant models and the mail sorting `model` column.
- Whether Codex expands `@path` lines, wakes on a background shell, or can reconnect an MCP server mid-session: unknown.
- `runtime-sdk`, transcript, usage-ledger and guard internals: cited only where this area depends on them.
- About 84 open task descriptions name Claude or its tools. They are user data and would be sent as prompts as they are.
- No build or test was run; nothing was tried with a second provider.
