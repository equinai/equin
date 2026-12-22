# Audit a1: conversation runtime and launch

> Area report of [the agent provider audit](../2026-12-22-global-agent-provider-audit.md), which holds the merged view and corrects some Codex "unknown"s (its section 6).
> A path without a known prefix is relative to the plugin the finding is about.

Path prefixes: `C/` = `plugins/conversations/`, `CP/` = `plugins/conversations/plugins/`, `RS/` = `plugins/conversations/plugins/runtime-sdk/`, `MP/` = `plugins/conversations/plugins/model-provider/`.
Sizes are estimates. "Inference" marks what was deduced, not read. Nothing was run.

## Summary

- The runtime registry is a real seam, but only for start / stop / send / status. There is one runtime id, `sdk`, and it means "Claude Code through the Agent SDK".
- **Hardest coupling: the session.** Claude's JSONL file in `~/.claude/projects` is the history equin reads, and also what it edits: rewind, fork-at-message and Stop's take-back cut, copy or move that file by line uuid. None of that goes through `ConversationRuntime`. A session id is even adopted only if that file exists.
- **Most dangerous: launch policy is Claude settings.** Guards, deny rules, stop gate, compaction hook, MCP server and sandbox travel as `settings` / `settingSources` / `.claude/settings.json` / `.mcp.json`. The default workspace (worktree) puts none of them in the launch fragment, so another runtime would start unguarded and with no equin tools, with no error.
- Status is derived from Claude SDK messages (`system/init`, `result`, `background_tasks_changed`). One readiness check (Claude Code) and one account list gate every launch.
- Models: the id grammar, the families, the catalog and discovery are Claude's. Effort levels are CLI flags plus `ultracode`.
- Already neutral: registry and lifecycle serialization, status planner, turn ledger states, spawn job, workspaces' prepare/resume, detached process + pid file + socket + numbered event log + lease + projection waits, question store, stop-gate and compaction-context contributions, system-prompt sections.

## Findings

### 1. Missing concept: provider-owned session history

**1.1 Session id is Claude's, and adopted only if Claude's file exists** - R + D, M
- Stored: `conversations.claude_session_id` (`plugins/tasks/plugins/tasks-core/core/internal/fields.ts:248`, index `plugins/tasks/plugins/tasks-core/server/internal/tables.ts:276`) and `conversation_sessions.claude_session_id` (`CP/session-chain/core/entity.ts:14`).
- Contract: `RuntimeInfo.claudeSessionId` `C/server/internal/runtime.ts:29`; `getConversationRow` `runtime.ts:476`.
- Gate: `C/server/internal/status-reconciler.ts:206-216` accepts a new id only when `findTranscriptPath` finds the file; `:329` and `:339` build the expected path with `claudeTranscriptPath`; `C/server/internal/plan-update.ts:346-347` keeps the old id otherwise.
- Breaks: another provider's thread id is never stored. **Silent.** Knock-on effects: a missing process becomes `gone` instead of hibernated (`C/server/internal/hibernation-decision.ts:72-78`); resume answers `no-session` (`C/server/internal/lifecycle.ts:804-809`, loud); fork throws (`lifecycle.ts:347-351`, loud); the idle job skips it, so its process is never reclaimed (`plugins/tasks/plugins/tasks-core/server/internal/queries/conversations.ts:193`, silent).
- Migration: the text column can hold any id. A rename needs one; existing rows are all Claude's, so `runtime` already identifies them.

**1.2 Rewind and fork-at-message edit the JSONL file** - R, L
- `C/server/internal/transcript-cut.ts` is wholly the Claude line format: queue operations `:252`, `<task-notification>` `:89-103`, background receipts `:113-122`, `queued_command` `:181-186`, `run_in_background` `:295`.
- `C/server/internal/locate-cut.ts:45-58`: one file per session, session id = file basename.
- Fork at a message: `lifecycle.ts:366-399` cuts the file, replaces the session id in every line and writes a new file (`:690-694`). Rewind: `lifecycle.ts:1366-1390` moves the file and writes the shortened one. The backup must be on the same volume as `~/.claude` (`:1357-1362`).
- `ConversationRuntime` has no rewind, fork-at or read-history member; `lifecycle.ts` does this without asking the runtime.
- Breaks: refused as `no-transcript` (loud) as long as no file resolves. Codex has fork(lastTurnId) and revert before a turn id, so the need maps, but the cut point must be a turn id, not a line uuid.

**1.3 The user-facing cut point is a transcript line uuid** - R + D, M
- `forkAtMessageUuid` `C/core/endpoints.ts:40`; `StopResult.returnedPromptUuid` `runtime.ts:87-88`; `stop` contract `runtime.ts:170`.
- `transcriptUuidOfTurn` (`CP/turn-ledger/core/id-kind.ts:26-31`) derives the line uuid from the turn id, because equin chooses the uuid of the SDK user message. `UUID_RE` at `:37`.
- Stored: `conversation_turns.prompt_uuid` (`CP/turn-ledger/core/entity.ts:45`); read by `returnTurnsByPromptUuids` `CP/turn-ledger/server/internal/store.ts:806` and `returnTurnByPromptUuid` `:835`.
- Breaks: whether Codex lets a caller choose a turn or message id is unknown. If not, the echo is only retired by the confirmation, and `returned` marking needs the provider's id stored instead. Silent (a "Sending..." echo that never retires; inference).

**1.4 Stop's take-back relies on resume-at / drop-turn** - P, M (the contract above it is R, see 1.3)
- `RS/server/internal/launch-options.ts:35-100` (`rewind` = `resumeAt` + `resumeDropsTurn`; equin mints the session id at `:73`, `:80`); `RS/machine/internal/rewind-anchor.ts:55-62`; `RS/machine/internal/start-over.ts:90,121,141`; `RS/machine/internal/pending-rewind.ts`; `RS/machine/internal/sdk-runtime.ts:981-1043`.
- The contract also assumes a take-back may need a relaunch (`StopResult.relaunchFailure` `runtime.ts:90`) and that the caller can choose a session id (`freshSessionId` `runtime.ts:124`, used at `lifecycle.ts:939`). Whether Codex accepts a chosen thread id is unknown.

**1.5 Conversation text is read from disk, not from the runtime** - R, M
- `readConversationTurns` `runtime.ts:481-489` calls `resolveConversationTranscriptPaths` + `readTurnsFromChain` (`C/server/internal/claude-transcript.ts:41`). It drops abandoned branches by `uuid` and merges by API message id.
- Same path in `C/server/internal/handle-list-turns.ts:10-14`.
- Breaks: an empty list for a non-Claude conversation (HTTP 200, `[]`). **Silent**: category classification sees no turns, and any other caller of these two reads gets an empty conversation.

**1.6 Resume refusals are named for Claude** - D + T, S
- Wire enum `C/core/resume-outcome.ts:22-27`: `claude-code-unavailable`; message "no saved Claude session" `lifecycle.ts:808`. Not stored as far as I saw, so no migration.

### 2. Missing concept: provider-neutral launch policy

**2.1 Worktree agents get guards and MCP only through Claude's project files** - R, L
- `CP/workspace/plugins/worktree/server/internal/worktree-workspace.ts:106-117`: the fragment is `guards: { from: "checkout" }`, `settings: {}`, no `mcpServers`. The guards are the checkout's `.claude/settings.json`, the equin MCP server is the checkout's `.mcp.json`.
- `agentLaunchPolicy` adds an empty policy in that case (`CP/agent-launch/server/internal/launch-settings.ts:76-79`).
- The only check that guards load is inside the SDK runtime (`RS/server/internal/launch-options.ts:135-142`): another runtime does not inherit it.
- Breaks: no PreToolUse guards, no deny rules, no equin tools (`exit_clean`, `add_task`...). **Silent.** Codex PreToolUse can deny but is not a complete enforcement boundary, so parity needs something beyond hooks.

**2.2 The install gate is enforced by the Claude guard** - R, M
- `C/server/internal/spawn-job.ts:145-149`: the prompt is sent before the worktree's install is done, because "every tool call's guard waits on the checkout's install gate". That guard is the `PreToolUse` hook in `.claude/settings.json:22-28`, matched on Claude tool names (`:24`).
- Breaks: another agent runs commands in a checkout whose install is not finished. **Silent**, looks like random missing-module errors (inference).

**2.3 `LaunchFragment` is a list of Claude Code options** - R, M
- `CP/workspace/server/internal/registry.ts:29-57`: `settingSources` (`:6`, `:30`), `strictMcpConfig`, `permissions` (Claude rule strings, `:76-79`), `settings: Record<string, unknown>` merged into Claude's settings object. It is the `create` parameter of every runtime (`runtime.ts:106`).
- Producers: `CP/workspace/plugins/scratch/server/internal/launch-fragment.ts:50-57` (setting sources, Claude `sandbox` settings `:15-20`), `CP/workspace/plugins/repo/machine/internal/launch-fragment.ts:30-37`, and `ScratchProfile.permissions` / `sandbox` (`CP/workspace/server/internal/scratch-profile.ts:30-40`).
- Neutral parts: `mcpServers` (HTTP only), `guards`, `bashSandboxBySwitch` intent.
- Breaks: a scratch profile that asks for a sandbox or a deny rule gets neither unless the runtime translates it. **Silent**, and a safety regression.

**2.4 Policy, stop gate and compaction are Claude hook entries** - R, M
- `launch-settings.ts:70-100` returns `{ hooks, permissions }` in Claude's settings shape and claims "whatever runtime hosts it" (`:47`). `LAUNCH_CLI_SETTINGS` `:32-35` is Claude-only (P).
- `mergeLaunchSettings` `:106` is neutral.

**2.5 Stop gate transport** - P + small R, S
- Hook entry `CP/stop-gate/core/hook.ts:19-38`; stdin `stop_hook_active` `CP/stop-gate/shared/client.ts:103-111`; output `{decision:"block"}` `:117-121`.
- The decision (`CP/stop-gate/server/internal/decide.ts`) and the backstop after a stop (`CP/stop-gate/machine/internal/backstop.ts:89-148`) are neutral. So a runtime without the hook still gets one reminder turn: **degraded, not broken**. Codex's Stop hook can continue; its payload shape is unknown.

**2.6 Compaction context transport** - R + P, M
- `CP/compaction-context/core/hook.ts:13` (SessionStart, matcher `compact`), output `CP/compaction-context/shared/client.ts:108-116`, size cap copied from Claude Code 2.1.319 `CP/compaction-context/core/budget.ts:17`.
- `CP/compaction-context/plugins/delivery-check/machine/internal/verdict.ts:22-73` reads the Claude transcript for `hook_additional_context` and `<persisted-output>`; `check.ts:124-142` listens to transcript writes; `check.ts:64` reads the chain. The check exists only because of that cap (P).
- Neutral: the contribution registry `CP/compaction-context/server/internal/registry.ts:22-39`.
- Breaks: after a compaction the agent silently loses page instructions and other restored parts. If the endpoint were called for another provider, the check would stay `pending` forever (silent).
- D: `compaction_context_sends.agent_id` holds a Claude sub-agent id (`CP/compaction-context/server/internal/tables.ts:18`). No migration; rows are transient.

**2.7 Self-compaction is the text `/compact`** - R, S
- `CP/self-compact/server/internal/compaction.ts:123` submits `/compact <keep>` as a turn; turn kind `compact` (`CP/turn-ledger/core/schemas.ts:28`, stored). The runtime contract has no compact method.
- Breaks: another agent reads "/compact ..." as a user message. **Silent** (inference). Whether Codex offers a compaction call with instructions is unknown.

**2.8 Launch environment** - P with one R, S
- `CP/agent-launch/server/internal/agent-session-env.ts`: `CLAUDE_CODE_DISABLE_AGENT_VIEW` `:92`, `:166`; `agentSessionPath` / `agentSessionLaunch` require `claudeBin` (`:207-210`, `:280`). The `env -i` wrapper, allowlist and identity variables are neutral and must be reused: an agent launched without them acts as the backend.
- A provider's own credential variable would be dropped by the allowlist unless added (silent, then a sign-in failure).

**2.9 Folder trust** - P, S
- `CP/workspace/plugins/scratch/core/claude-trust.ts:58-66`, `:78` writes `projects[dir].hasTrustDialogAccepted` in Claude's user config. Called from the workspace, not the runtime: `CP/workspace/plugins/scratch/server/internal/scratch-workspace.ts:48`, `CP/workspace/plugins/repo/machine/internal/repo-workspace.ts:58`.
- Breaks: on a machine without Claude Code, `ensureDirTrusted` reads a missing file and throws (`claude-trust.ts:84`), and `prepare` refuses. **Loud**, but blocks an agent that does not need it.

**2.10 Project instructions file** - R, M
- Scratch writes the profile's instructions to `CLAUDE.md` only (`scratch-workspace.ts:53-56`). The repo has a root `CLAUDE.md` and no `AGENTS.md`. Codex reads `AGENTS.md`.
- Breaks: a scratch agent starts with **no instructions at all**, a worktree agent without the repo rules. Silent.

**2.11 System prompt text** - T, S
- `create.appendSystemPrompt` is documented as added after Claude Code's own (`runtime.ts:111-114`); composer comment `CP/system-prompt/plugins/composer/server/internal/compose.ts:109`; section wrapper from `transcript-source` (`compose.ts:4-7`). The registry (`CP/system-prompt/server/internal/registry.ts:68`) is neutral and maps to developer instructions.
- Contract to keep: the prompt is fixed for the life of the process, and changes go as event turns (`plugins/tasks/plugins/orchestration/plugins/mandate/plugins/change-notice/server/internal/send.ts:41-48`, which also needs `reconnectMcp`; a runtime answering `unsupported` leaves the agent with its old tool list).

### 3. Missing concept: neutral agent events and capabilities

**3.1 Turn state is derived from Claude SDK messages** - P reducer, R contract, L
- `RS/server/internal/reducer.ts:449-531`: a turn opens on `system/init` (`:454-469`), background count from `background_tasks_changed` (`:471-484`), reopened by `task_notification` (`:486-499`), replied from `assistant` / tool_result (`:502-520`), ends on `result` (`:521-529`). Read schemas `:225-229`.
- Wire: event kind `sdk` carries the raw message (`RS/core/protocol.ts:292`), written to `events.jsonl` on disk (D; no migration, the file goes with the workspace).
- Breaks: reusing this daemon with another event stream leaves `working` unchanged, because unknown types are ignored. **Silent.**
- The planner above it is neutral (`plan-update.ts:195-224`).

**3.2 Background work** - R, S
- `workingOn: "background"` means "will wake itself when done" (`RS/machine/internal/runtime-info.ts:12`, used at `plan-update.ts:217-222`). The stop waiver names Claude's mechanisms (`RS/machine/internal/stop-waiver.ts:23`).
- Whether Codex has self-waking background work is unknown. If not, `workingOn` is simply never `background`.

**3.3 Streaming partial message** - R + D, M
- `C/core/partial-message.ts:19-53`: blocks by content-block index, `tool_use` with partial input JSON, ids `toolu_`/`msg_`. `isWritingMessage` depends on the last block kind (`C/machine/internal/partial-message.ts:27-32`).
- The producer `RS/core/partial.ts:179-200` onward is P. The frame fold is reusable.
- Codex has text deltas and typed items without partial JSON tool input as far as the brief says, so `tool_use` blocks may stay empty. Wire only, no migration.

**3.4 Questions are the AskUserQuestion tool** - R + D, M
- Input parsed as `{ questions }` `RS/machine/internal/consumer.ts:399`, `:519-523`; schema and defaults `CP/question-relay/core/schemas.ts:8-26`; answer in Claude's `updatedInput` shape `:51-55`; separators and sentinel `CP/question-relay/server/internal/answer.ts:9-11`.
- Stored: `pending_questions.answer` in that shape, key = CLI tool-use id (`CP/question-relay/server/internal/tables.ts:29`, `:33`). No migration needed if a second provider maps into it.
- Hold on a live pid (`CP/question-relay/machine/internal/holds.ts:19`) is neutral as long as one process holds the question.
- Codex's `requestUserInput` is experimental; its shape is unknown.

**3.5 Withdrawing a question** - P + T, S
- `AnswerPromptOptions.explainWithdrawal` exists only for Claude Code's fixed refusal text (`runtime.ts:74-83`, `CP/turn-ledger/core/question-withdrawn.ts:19`). The note names AskUserQuestion and Claude Code; sent to another agent it would be false.

**3.6 One agent process per conversation** - R (contract), M
- Pid file per conversation, a stop kills the process (`RS/core/agent-pid-file.ts:8`, `sdk-runtime.ts:972`). The contract itself allows a shared server. If one `codex app-server` hosted several threads, then liveness by pid, `holds.ts:19`, orphan sweep and per-agent env / write places / sandbox would not fit. Inference.

**3.7 No capability description per runtime** - R, S
- `CP/runtime-catalog/core/runtimes.ts:16-23` has one capability, `streamsReplies`. Rewind, fork, live effort, compaction, questions, background work, file checkpoints and usage have none. `reconnectMcp` and `setEffort` answer `unsupported` at call time (`runtime.ts:233-249`), so the UI cannot hide them first.
- D: `conversations.runtime` defaults to `sdk` (`tasks-core/server/internal/tables.ts:250`, enum `runtimes.ts:49`). The id says how it runs, not which provider. The Zod enum refuses an unknown id at launch; `Runtime.get` throws. Loud.

**3.8 Mixed agent daemon** - R split, L
- See the file split below: `RS/bin/agent.ts`, `RS/core/protocol.ts` and `sdk-runtime.ts` mix neutral machinery with Claude options. A second runtime would otherwise copy about 3,000 lines (inference).

### 4. Missing concept: provider readiness and accounts

**4.1 Every launch, resume and retry requires Claude Code** - R, M
- `lifecycle.ts:323` (launch), `:823-830` (resume), `:1192` (retry), `C/server/internal/auto-start-jobs.ts:329-335` (queue stays armed), `CP/agents/machine/internal/handle-launch.ts:45`. `spawn-job.ts:221` handles only `ClaudeCodeUnavailableError`.
- The check runs before the runtime is resolved (`lifecycle.ts:513`).
- Breaks: with Claude signed out, no other provider can launch. **Loud** interactively, near-silent for armed tasks (a console warning). The reverse too: a signed-out Codex is not caught here.

**4.2 Report kind for it** - D + T, S
- `claude-code-unavailable-at-spawn` `C/server/internal/spawn-report-kinds.ts:114` (stored in report rows).

**4.3 An account is a Claude account** - R + D, M
- `runtime.ts:251-256` and `:272-275`; `conversationRunningAccount` returns the first non-null of all runtimes (`:420-428`), a bare id with no provider. Consumer: usage sync `CP/usage/machine/internal/sync.ts:364-367`.
- Stored: pid file line 2 (`RS/core/agent-pid-file.ts:8-9`), `conversations_ext_sdk_agent_stop.account` (`RS/server/internal/tables.ts:87`).
- Launch account = the one active Claude account (`RS/machine/internal/agent-process.ts:137-138`); an idle agent is restarted when it changes (`sdk-runtime.ts:646-653`).
- Breaks: spend of another provider lands on a Claude account id or on none (inference). Silent.

**4.4 Usage limits** - P + D, L
- Fixed windows session / week: `RS/core/claude-usage.ts:66-73`, wire `five_hour`/`seven_day` `:97-101`, `RS/core/usage-limits.ts:7`. Names: live value `runtime-sdk.claude-usage` `:136`, `POST /api/claude-usage/refresh` `:208`, dir `state/claude-usage` `RS/data-dirs/index.ts:58`, trigger `claude.quota-available` `RS/server/internal/tables-quota-event.ts:20` (durable event name: renaming it needs the pending triggers handled).
- `RS/machine/internal/usage-probe.ts:61`, `quota-watch.ts`, `auto-resume.ts:33-40`: auto-resume checks only the active Claude account.
- Codex gives rate limit notifications; the window set is unknown.

**4.5 One-shot calls are held at the Claude limit through the runtime plugin** - R, M
- `heldAtClaudeLimit` `RS/machine/internal/limit-hold.ts:75`, exported at `RS/machine/index.ts:43`. Importers: `apps/events/sources/url-extract`, `apps/mail/sorting`, `apps/pages/auto-icon`, `apps/places/places-core`, `tasks/background-supervisors`, `tasks/task-title`; `useClaudeQuota` in `apps/mail/facts` (`fact-marks.tsx:16`); `claudeUsage` in `tasks/background-supervisors/spend`.
- Breaks: a call made with another provider waits on Claude's quota (silent delay).

**4.6 Stop reasons** - R + D, S
- `RS/core/error-stopped.ts:16` `rate_limit`, `:24` `authentication_failed`, `:34` `interrupted` (equin's own). The first two are Claude CLI words stored in `stop_error`. Decisions depend on them: `consumer.ts:358-376`. An unmapped error is listed as a plain stop: no auto-resume, no sign-in fix (silent).

**4.7 Health row and account menu** - P + T, M
- `RS/web/index.ts:22-41`, components `claude-*.tsx`, billing links `RS/web/components/claude-accounts.tsx:216-217`. The shell has one row and one foot; error-stopped (Resume all) is neutral content inside a Claude row.

### 5. Missing concept: provider-qualified models and effort

**5.1 Model id grammar** - R + D, L
- `MP/core/registry.ts:4` families `haiku|sonnet|opus|fable`; `:36-38` `<family>-<major>[-<minor>]`; `:97` CLI flag = `claude-` + id; `:141` default `opus`. No provider in the id.
- Stored in `conversations.model` (`tasks-core/core/internal/fields.ts:236`), task and agent choices, spawn job input (`spawn-job.ts:66`), config `defaultModel` / `visibleModels` (`MP/shared/config.ts:14-25`).
- A stored id outside the grammar **becomes Opus 5.5** on read (`MP/core/stored.ts:56-61`, `:78-81`; fallback `MP/core/catalog.ts:101-102`), with a console error or crash report. So an older checkout reading a new row shows, and could resume on, the wrong model. Semi-silent.
- Existing ids can be kept as Claude's; no migration unless ids become prefixed.

**5.2 Catalog file is one closed shape for the whole machine** - R + D, M
- `state/model-catalog/catalog.json` (`MP/plugins/catalog/data-dirs/index.ts:16`), schema `MP/core/catalog.ts:38-53`: `current` needs **every** family; ids must match the grammar; single `cliVersion`; `source: baseline|cli`.
- An unreadable file throws and every launch refuses (`MP/plugins/catalog/machine/internal/catalog-file.ts:63-72`, `store.ts:57-60`).
- Surprise: adding a family makes today's file invalid, although the report text says it takes only a `FAMILY_META` entry and a `MODEL_TIERS` slot (`MP/plugins/catalog/machine/internal/report-kinds.ts:69-70`). A new-shape file also breaks worktree backends on older code, since the file is shared. **Loud**, wide. Needs a tolerant reader or a new file.

**5.3 Discovery** - P, S
- `MP/plugins/catalog/machine/internal/cli-models.ts:62-75`, `menu.ts:63-118`, `cli-version-trigger.ts:20-26`, `discover-job.ts:56-72`. `applyMenu` retires every known version the menu does not list (`transitions.ts:62-69`): run on a shared catalog it **would retire other providers' models**.
- Baseline and `source.ts` are neutral plumbing with a Claude list (`catalog.ts:71-93`).

**5.4 Model and runtime are chosen independently** - R, M
- `requireModel(..., getModelCatalog())` `lifecycle.ts:410-413` and `resolveRuntimeId` `:119-126` never look at each other. Fork inherits the source's runtime but accepts any model (`:359-360`, `:411`).
- Switching a live conversation's model writes the row with no runtime check (`CP/conversation-view/plugins/model/server/internal/handle-switch-model.ts:14-16`).
- Breaks: a Claude agent asked for another provider's model fails at its next start, after the row was written. Loud but late.
- SDK runtime restarts an idle agent to change model (`sdk-runtime.ts:591`, `:646-666`); Codex takes model and effort per turn, so this stays P.

**5.5 Effort** - R + D, S/M
- `CP/effort-provider/core/registry.ts:10-17` levels; `ultracode` is a Claude setting that also enables workflows (`:38`); `resolveEffortFlag` / `resolveEffortSettings` return CLI delivery from a shared registry (`:56-65`). Not per model or provider.
- Contract: `create.effort` `runtime.ts:116`, `setEffort` with Ultracode doc `:240-249`, `LiveEffortSchema` `C/core/endpoints.ts:188-195`.
- Stored per task (`tasks/task-effort`) and in the spawn job input (`spawn-job.ts:67`). Unknown stored value becomes `high`, with a console error (`registry.ts:68-82`).

**5.6 Model lint check** - N to small R, S
- `MP/check/index.ts:10-11` refuses raw `claude-<family>-N` strings only. Other providers' raw flags pass (silent).

### 6. Missing concept: neutral context reading

**6.1 Context nudge sized for a 1M window** - R + D, S
- Defaults 500k then every 100k (`RS/core/context-nudge.ts:17`, `:24`; config `runtime-sdk-context-nudge` `:14`). "Sized for 1M" is inference. Delivered by a PostToolUse hook (`RS/bin/agent.ts:294-310`), token count from Claude usage fields (`context-nudge.ts:87-89`), text names `compact_context`.
- Breaks: with a smaller window the nudge never fires. **Silent.**

**6.2 Context usage record is the SDK's shape** - R + D, M
- `CP/context-usage/core/context-usage.ts:25-61` stored as JSON in `conversations_ext_context_usage`; required `isAutoCompactEnabled`, `memoryFiles`, `mcpTools`, `categories`. Codex gives token usage; a breakdown by category is unknown. Loosening the schema needs no migration.

### 7. Text and measurement

**7.1 Claude in copy** - T, S: `C/core/hibernation-config.ts:15`, `lifecycle.ts:349`, `C/server/internal/stuck-turn-report.ts:38`, `:43-46`, `CP/launch-timeline/core/internal/phases.ts:42`, `:140`, `CP/launch-timeline/core/internal/judge.ts:143`, `CP/runtime-catalog/core/runtimes.ts:18-20`, `CP/effort-provider/web/index.ts:10`.
**7.2 `cli-ready` phase id** - D, S: stored key in launch records (`CP/launch-timeline/core/internal/phases.ts:41`). Neutral meaning ("the agent answered its handshake"); keep it.

## ConversationRuntime, member by member (`C/server/internal/runtime.ts`)

| Member | Line | Assumes Claude? |
|---|---|---|
| `RuntimeInfo.workingOn`, `dead`, `statusWrittenAt` | 27-36 | Shape neutral; `background` = self-waking work (3.2) |
| `RuntimeInfo.claudeSessionId` | 29 | Yes: name, and the file gate behind it (1.1) |
| `RuntimeInspection`, `RuntimeSignal` | 48, 61 | No |
| `OutgoingTurn` | 68 | Shape no. Text carries `@<path>` attachments; each runtime must turn them into image input (`RS/bin/prompt-content.ts:19-30`) or images are only paths (silent) |
| `AnswerPromptOptions` | 74 | Yes (3.5) |
| `StopResult` | 86 | Yes: line uuid, relaunch (1.3, 1.4) |
| `create` | 103 | Yes: `LaunchFragment`, model and effort types, `resumeSessionId` / `forkSession` / `freshSessionId`, prompt doc |
| `delete`, `isRunning`, `list`, `inspect`, `subscribe` | 127-157 | No |
| `send` | 165 | No. When a busy agent takes the text (next tool boundary or end of turn) is the runtime's choice; the ledger's `typed` state means the agent holds it |
| `interrupt` | 166 | No. Assumes queued turns survive an interrupt (`C/core/endpoints.ts:156-160`) |
| `stop` | 182 | Yes: transcript wording and uuid |
| `answerPrompt` | 190 | Partly: assumes a parked question that can be withdrawn |
| `waitUntilReady` | 202 | No |
| `watchPartial` | 217 | Type is Claude's block model (3.3) |
| `reconnectMcp` | 233 | No; `unsupported` exists |
| `setEffort` | 246 | Yes: levels, Ultracode |
| `runningAccount`, `runningAccountSince`, `RunningAccount` | 256, 264, 272 | Yes: "Claude account", no provider |
| `serializeLifecycle`, `refuseNotOwnCreate`, `Runtime`, `withTerminal` | 299, 333, 355, 397 | No |
| `readConversationTurns` | 481 | Yes; not a runtime member (1.5) |

Missing members: rewind, fork at a turn, read history, watch history, compact, resumability, readiness, capabilities.

Bypasses of the registry, or `sdk` taken as given: `lifecycle.ts:366-399` and `:1366-1390` (files), `runtime.ts:481`, `status-reconciler.ts:206-234`, `lifecycle.ts:323` / `:823` / `:1192` (readiness), `RS/server/internal/rows.ts:44,67,97,113,153` (own rows, P), `tasks-core/server/internal/tables.ts:250` (default), `limit-hold.ts` importers (4.5), `plugins/infra/plugins/paths/plugins/root-migration/cli/migrate.ts:37` (reads the sdk pid dir to find live agents: another runtime's agents would not be counted; inference on the effect).

## runtime-sdk, file by file

| File(s) | Verdict |
|---|---|
| `bin/agent.ts` | Mixed. Neutral: event log and seq, partial subscriptions, command socket, idempotent turn push, pid file, exit. Claude: account token `:192`, usage `:254`, hooks `:294-408`, `canUseTool` `:646-664`, options `:671-758`, sign-in check at initialize `:773-800`, context measure `:847`, message loop `:1183-1216` |
| `bin/prompt-content.ts` | P |
| `bin/agent-host.ts`, `agent-boot-lease.ts`, `declare-data-root.ts`, `exit-watchdog.ts`, `display-name.ts` | Neutral (macOS parts, Claude in comments) |
| `core/protocol.ts` | Mixed. Neutral: envelope, hello, turn, interrupt, shutdown, subscribe. Claude: `rewindFiles` `:80`, `setEffort` with ultracode `:104-108`, tool-named open request `:119-125`, `context_usage` `:248`, raw `sdk` payload `:292`, `claudeBin` `:376`, `settingSources` `:432`, `resumeAt` / `resumeDropsTurn` `:437-439` |
| `core/partial.ts` | Fold neutral, `:179` onward P |
| `core/claude-usage.ts`, `usage-limits.ts` | P (4.4) |
| `core/context-nudge.ts` | Bucket logic neutral, defaults and parse Claude (6.1) |
| `core/error-stopped.ts`, `auto-resume.ts` | Plan neutral, error kinds Claude (4.6) |
| `core/agent-processes.ts`, `agent-pid-file.ts` | Neutral, account unqualified (4.3) |
| `server/internal/reducer.ts` | Lifecycle events neutral, `sdk` case P (3.1) |
| `server/internal/launch-options.ts` | P |
| `server/internal/tables.ts`, `rows.ts` | Neutral columns under `sdk` names; `cliVersion`, `lastPromptUuid`, `account` Claude-flavoured |
| `server/internal/tables-quota-event.ts` | P / D |
| `machine/internal/sdk-runtime.ts` | Mixed. Neutral: stop, inspect, start wait, launch. Claude: `nextLaunchOptions` `:583`, rewind and session creation, `stop`, `answerPrompt` note, `setEffort` `:1090` |
| `machine/internal/agent-process.ts` | Neutral daemon start; Claude: account `:137`, binary `:249`, usage file `:318-325`, sandbox `:395-426` |
| `machine/internal/consumer.ts` | Neutral; Claude touches `:358-376`, `:399` |
| `event-reader.ts`, `agent-row-lease.ts`, `projection-waits.ts`, `boot-hold.ts`, `boot-tally.ts`, `start-outcome.ts`, `unresponsive.ts`, `socket-client.ts`, `partial-stream.ts`, `lost-turns.ts`, `resume-stopped.ts`, `agent-dirs-*`, `attempt-ended-job.ts`, `agent-processes.ts`, `link-name.ts` | Neutral |
| `orphan-agents.ts`, `paths.ts`, `report-kinds.ts`, `named-launcher.ts` | Neutral, Claude wording; dirs named `sdk-agents` |
| `rewind-anchor.ts`, `start-over.ts`, `pending-rewind.ts`, `limit-hold.ts`, `quota-watch.ts`, `usage-probe.ts`, `claude-usage.ts`, `auto-resume.ts`, `background-shell.ts`, `stop-waiver.ts` | P |
| `web/*` | P, except the error-stopped list |

## Coverage

| Plugin | Class | Ref |
|---|---|---|
| conversations | R, D, T | 1.1-1.6, 3.3, 4.1, 4.2, 5.4, 7.1. `plan-update.ts` logic neutral; `exempt/index.ts` N (paths only) |
| agent-launch | R, P | 2.4, 2.8 |
| compaction-context | R, P, D | 2.6 |
| compaction-context/delivery-check | P, T | 2.6 |
| effort-provider | R, D, T | 5.5 |
| launch-timeline | T, D | 7.1, 7.2; logic neutral |
| model-provider | R, D | 5.1, 5.2, 5.6 |
| model-provider/catalog | P, R, D | 5.2, 5.3 |
| model-provider/catalog/baseline | P | 5.3, serves the Claude baseline |
| question-relay | R, D | 3.4 |
| runtime-catalog | R, D, T | 3.7 |
| runtime-sdk | P, R, D, T | 1.4, 3.1-3.8, 4.3-4.7, 6.1 and the file table; `exempt/index.ts` N |
| stop-gate | P, R | 2.5 |
| system-prompt | T | 2.11; registry neutral |
| system-prompt/composer | T | 2.11; logic neutral |
| turn-ledger | R, D, T | 1.3, 3.5, 2.7; states neutral |
| workspace/repo | R, P | 2.3, 2.9; branch prefix `claude-web/` is D/T, keep |
| workspace/scratch | R, P | 2.3, 2.9, 2.10; `exempt/index.ts` N |
| workspace/worktree | R | 2.1, 2.2; branch prefix as above |

Coupled plugins absent from my list:

| Plugin | Why |
|---|---|
| workspace (own code) | `LaunchFragment`, `ScratchProfile`: 2.3 (R) |
| self-compact | `/compact`: 2.7 (R) |
| context-usage | SDK shape stored: 6.2 (R, D) |
| session-chain | Claude session ids: 1.1 (D) |
| usage | Counts tokens from Claude transcripts, per Claude account (`sync.ts:138`, `:364`): another provider shows no cost, silently (R, D) |
| summary | Fixed `sonnet` family and `cliFlagFor` (`machine/internal/mcp-tools.ts:19`, `:108`) (R, S) |
| conversation-category | `runClaudePrint({ tier: "haiku" })` (`machine/internal/classify-job.ts:118-119`); stored source `haiku` (`server/internal/store.ts:11`) (R, D) |
| agents | Claude readiness: 4.1 (R) |
| transcript-api, transcript-retention, transcript-source, transcript-watcher | Claude JSONL paths and lines; retention only touches mtimes for Claude's cleanup (`touch-job.ts:10-16`) (R / P) |
| conversation-view/model | 5.4 (R) |
| hibernation, recover | Own code neutral; affected through 1.1 |
| preprompts | "after Claude Code's own" (`shared/config.ts:46`) (T) |
| automatic-turn, close, spawn-failure, rename, companion-status | N on grep; code not read in full |

## Not checked

- Read in part: `RS/web/*`, `partial-stream.ts`, `disclaim.ts`, `agent-processes.ts` past line 202, `launch-timeline` server and web. "Neutral" for the helper files in the split table rests partly on grep and descriptions, not a full read.
- The transcript, viewer and `usage` plugins were only grepped. `infra/claude-cli`, `guards`, `infra/mcp` were followed only where the runtime calls them.
- Whether `ResumeBlockedReason` or `forkAtMessageUuid` is stored anywhere outside the files above.
- Codex behaviour beyond the brief: thread id choice, compaction call, background work, question shape, rate limit windows, hook payloads. All marked unknown.
- No live agent, build or test was run.
