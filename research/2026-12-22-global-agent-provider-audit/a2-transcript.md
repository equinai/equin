# Audit A2: transcripts and how conversations are displayed

> Area report of [the agent provider audit](../2026-12-22-global-agent-provider-audit.md), which holds the merged view and corrects some Codex "unknown"s (its section 6).
> A path without a known prefix is relative to the plugin the finding is about.

Path prefixes used below (all under the repo root):
`C`=`plugins/conversations/plugins`, `TS`=`C/transcript-source`, `TW`=`C/transcript-watcher`, `V`=`C/conversation-view/plugins`, `J`=`V/jsonl-viewer`, `JP`=`J/plugins`, `T`=`JP/tool-call/plugins`, `W`=`plugins/apps/plugins/website/plugins`.

## Summary

- The transcript is not equin's data. It is Claude Code's session JSONL under `~/.claude/projects/<encoded cwd>/<session>.jsonl`, found by path, watched, parsed, backed up, kept alive (mtime) and rewound in place.
- The one good seam: `TranscriptSource` (`TS/server/internal/service.ts`), a host service answering `JsonlEvent[]`. But it is one provider per HOST, not per conversation, and both existing providers feed the same Claude Code parser.
- `JsonlEvent` is half neutral. Text, thinking, images, the tool-call envelope, compaction, `event-turn` and `unknown` are usable by any agent. About ten kinds and a dozen fields mirror Claude Code (F2).
- Hardest: identity. Send confirmation, rewind, fork and "change my answer" all name a transcript LINE by its uuid, and equin chooses that uuid when it sends. The Codex facts give only turn ids (`lastTurnId`, "before a turn id").
- Second hardest: turn end is read from `stop_hook_summary` lines in the raw file. Without them no turn ever ends for this tracker, silently.
- Tool names are matched as literals in renderers AND in features (artifacts, background shells, sub-agents, task overlay, step labels). Renderers fall back visibly; the features go silently empty.
- Already neutral: renderer dispatch with stand-ins, `event-turn`, transcript paging, `transcript-api`'s shape, all `mcp__equin__*` result parsing, voice mode, turn summary UI, op-status.
- An unknown tool or event is shown, never dropped (see "What the UI does today").

## Findings

Class: R rework, D data/schema, P provider-owned, T text, N none. Size: S <100, M <500, L more changed lines (sizes are my estimates).
All evidence was read in code. Items marked (inference) were reasoned, not executed.

### Missing concept: per-conversation transcript provider

**F1. One transcript provider per host, one parser** — R, L
- Assumes: a host has exactly one way to read transcripts, and every raw line is Claude Code JSONL.
- Evidence: `TS/server/internal/service.ts:25-60` (signature/events/watch take only conversation id + chain); disk provider `TW/machine/internal/disk-transcripts.ts:75`; memory provider `TS/plugins/memory/server/index.ts:5-10`; parser entry `TS/server/internal/parse-jsonl.ts` (user :929, assistant :1077, `tool_use` :1159, system :1210, attachment :1232, queue-operation :1303, api-request :1348); line reader `TS/server/internal/transcript-lines.ts:63`.
- Breaks: a Codex thread has no reader. If its lines were fed to this parser, any line without a parseable `timestamp` is dropped (`parse-jsonl.ts:883`) and non-JSON lines are skipped (`transcript-lines.ts:226`); a line with a timestamp and an unknown type becomes `kind:"unknown"` (`parse-jsonl.ts:1395-1400`).
- Fails: silently for dropped lines, visibly for unknown ones.
- Whether Codex keeps a readable thread file, where and in what format: unknown.

**F2. `JsonlEvent` mixes a neutral model with Claude Code's log** — R + D (wire format of live values; the raw JSONL is what is stored), L

| Kind (`TS/core/protocol.ts`) | Verdict | Claude-specific part |
|---|---|---|
| `user-text` :245 | neutral envelope | `uuid` :257, `mergedSendUuids` :263 (CLI merges queued sends) |
| `user-image` :268 | neutral | none; the image key itself is a file/offset locator (F5) |
| `tool-call` :273 | neutral envelope (id, name, input, usage, result) | `injectedContext` :281, `hooks` :286 |
| tool-call `result` :178 | `at`, `content`, `isError`, `images` neutral | `outcomeUnknown` :189 (`toolDenialKind`), `questionAnswer`/`answerUuid` :191-197, `toolReferences` :204, `toolSpecs` :215 |
| `assistant-thinking` :291 | neutral | |
| `assistant-text` :297 | neutral text | `stopReason` :301 (Anthropic values), `stopHooks` :308 |
| `system` :312 | mirror | `subtype` = CLI subtype |
| `api-error` :323 | neutral idea | `error` values are the CLI's kinds |
| `meta-prompt` :335 | mirror | `source` = CLI prompt source |
| `teammate-message` :346 | mirror | Claude sub-agent / peer-session relay |
| `summary` :364 | neutral shape | |
| `compaction` :376 | mostly neutral | `requestUuid`; content recovered from CLI text (F3) |
| `preprompt` :405 | equin's own | located in Claude's `prompt_snapshot` attachment (`parse-jsonl.ts:490`) |
| `event-turn` :417 | equin's own | `uuid`, `mergedSendUuids` |
| `task-notification` :436 | mirror | background shell / sub-agent notice |
| `attachment` :448 | mirror | `subtype` + untyped payload |
| `file-checkpoint` :458 | mirror | Claude file history |
| `api-request` :470, `request-shape` :487 | mirror | Anthropic Messages request (F12) |
| `unknown` :493 | neutral | |
- `TokenUsage` :103 (input, output, cacheRead, cacheCreation) is Anthropic's four-way split, read from Anthropic field names in `TS/core/token-usage.ts:17-22`. Codex's split: unknown.

**F3. The parser recognises CLI prose, not only structure** — P, S to move
- `COMPACT_SUMMARY_PREAMBLE` / postscript `parse-jsonl.ts:70-75`; `<task-notification>` XML :139-199; `@/path.png` images :272; `<teammate-message>` / `<cross-session-message>` `TS/core/relay.ts:14,107,191`; `PreToolUse:X hook error:` `TS/core/hook-record.ts:116`; interrupt sentences `TS/core/interrupt.ts:13-20`; `<synthetic>` model `parse-jsonl.ts:1082`.
- Breaks: none of these texts exist for another agent, so interrupts, compactions and hook denials read as ordinary text. Silent. `extractQuestionAnswer` throws on a drifted shape (`parse-jsonl.ts:473-481`), loud.

### Missing concept: neutral session identity and transcript location

**F4. Session id stored and served as `claudeSessionId`** — D, M
- Stored: table `conversation_sessions` (columns include `claude_session_id`; unique per conversation + session, `C/session-chain/server/internal/tables.ts:35-48`; fields `C/session-chain/core/entity.ts:11-14`), plus the tail column `conversations.claude_session_id`. Also on the wire (`C/session-chain/core/resources.ts`), in `TranscriptChain` (`TS/core/chain.ts:35-46`, `TS/server/internal/chain-follows.ts:48-61`) and in the `conversation-foreign-session` report rows (`TS/core/foreign-session.ts:28-45`, `TW/server/internal/foreign-session-kind.ts:27`).
- A text column can hold a Codex thread id. No provider is recorded per session, so nothing says how to read the id. Migration needed: a provider column (backfill Claude); the rename is optional. Stored report rows need reading under the old name.
- The "session chain" (many sessions per conversation) exists because Claude's session id can change over a conversation's life (inference). Whether a Codex conversation would ever have more than one thread besides fork: unknown.
- Used as the "can be resumed" gate: `V/resume/web/components/resume-button.tsx:26`, `V/push-and-exit/web/components/push-and-exit-button.tsx:309`, `V/rewind/web/hooks/use-go-back.tsx:71`, `C/agent-thread/web/components/composer.tsx:203`. Semantics neutral, name Claude.

**F5. Transcripts are found by Claude's path rule** — P (paths, watcher) + D (image keys), M
- Path: `plugins/infra/plugins/paths/core/internal/paths.ts:784-786` (`~/.claude`, `projects`, `sessions`), `:800` cwd encoding, `:814-822` `claudeTranscriptPath`. Lookup `TW/server/internal/find-transcript-path.ts:16-28` returns null on ENOENT; `TW/server/internal/resolve-chain.ts:39-76` drops missing files.
- Guard: only `.jsonl` under the Claude projects dir may be read, `TW/machine/internal/disk-transcripts.ts:24-29` (throws).
- Watcher: one watcher on that tree, `TW/server/internal/watcher.ts:144-150,195-200`; file names matched by `TW/server/internal/session-writes.ts:31-34` (36-char uuid), `:81-116` (`subagents/agent-*.jsonl`).
- Image key = file + byte offset + line uuid (`TS/server/internal/image-key.ts:24-40`), then Anthropic image blocks (`:120-209`). Keys are derived on read, not stored by this plugin.
- Breaks: a Codex conversation shows an empty transcript, and no live updates fire. Silent (null -> no paths -> no events).
- The same path helpers are used outside my list: `C/runtime-sdk/machine/internal/{rewind-anchor,start-over}.ts`, `C/usage/machine/internal/jobs.ts`, `plugins/conversations/server/internal/status-reconciler.ts`, project-memory backup, `debug/memory`, `stats/cost` script, `guards/e2e/replay-transcripts.ts`.

**F6. Retention** — P, S
- `C/transcript-retention/server/internal/touch-job.ts:28-57` touches file mtimes daily so Claude Code's 30-day cleanup keeps them. Pointless for a provider without such a sweep; whether Codex deletes threads: unknown.

**F7. Backup skips a conversation it cannot find** — R, S
- `plugins/backup/plugins/sources/plugins/transcripts/server/internal/assemble-transcripts.ts:34-52`: `if (paths.length === 0) continue` (:41); files are copied as `basename(path)` through `archiveTranscriptJsonl` (`TS/server/internal/archive-form.ts:33`), which strips Claude-shaped image payloads.
- Breaks: every Codex conversation is missing from backups while the backup reports success. Silent.

**F8. `transcript_paths` tool and endpoint** — R (small) + T, S
- Returns `{paths}` of files (`C/transcript-api/shared/endpoints.ts:4-13`); tool text says Claude Code JSONL and it requires a Claude session id (`C/transcript-api/server/internal/tool.ts:19-36`). An agent told to read the file must know its format. A provider without a file has nothing to return.

### Missing concept: neutral turn and message identity

**F9. A turn is confirmed by a client-chosen line uuid** — R + D, M
- `V/pending-turn/web/internal/landed.ts:46-108`: a sent turn has "landed" when an event carries `transcriptUuidOfTurn(id)`, the ledger's `promptUuid`, a `mergedSendUuids` member, or a compaction's `requestUuid`. The ledger column `prompt_uuid` stores a transcript line uuid.
- Breaks: if the provider cannot be given (or does not report) an id for a user message, the "sending" echo never settles, or the message appears twice (inference). Silent. Whether `turn/start` accepts a client id: unknown.

**F10. Rewind, fork and changed answers address a line uuid** — R + D (wire), M
- Web: `V/rewind/web/hooks/use-go-back.tsx:65,71`, `V/rewind/web/components/rewind-action.tsx:37`; body `{uuid}` `V/rewind/core/endpoints.ts:7`; backup is a copied `.jsonl` (`V/rewind/machine/internal/handle-rewind.ts:9-16`, data dir `V/rewind/data-dirs/index.ts:16`, 30-day retention).
- Answers: `T/ask-user-question/web/components/change-answers-action.tsx:121-125` rewinds at `answerUuid`, i.e. in the middle of a turn.
- Branches: the visible path is computed from the `uuid`/`parentUuid` forest, `TS/core/branch-filter.ts:33-109`.
- Codex offers fork by `lastTurnId` and revert before a turn id. Rewind to a user message maps when that message opened a turn; a steered message or a mid-turn answer has no known equivalent.
- Fails: silently. The action is hidden when `uuid` is absent.

**F11. Turn end = `end_turn` plus Stop-hook summary line** — R, M
- `TS/core/turn-end.ts:29-113` (`hook_blocking_error` :95, `stop_hook_summary` :102, `<synthetic>` :69). Consumers: `plugins/conversations/server/internal/turn-emitter.ts:143`, `late-turn.ts:26`. Same rule for display in `parse-jsonl.ts:1179-1189`.
- Breaks: `conversationTurnCompleted` would never fire, so turn summaries (`V/turn-summary/machine/index.ts:10`) and everything on that trigger stop. Silent.
- The turn summary job also needs `messageId` and returns quietly without one (`V/turn-summary/machine/internal/job.ts:73-78`).

### Missing concept: neutral request configuration and context usage

**F12. API request and request shape rows** — P, S
- `TS/server/internal/api-request.ts:17-40` (betas, `safeguards[].classifier_context.permission_mode`, `output_config.effort`), `:76-114` (tools, system, `input_schema`); schema `TS/core/request-config.ts:11-23`; rows in `JP/api-request`, `JP/request-shape`.
- Breaks: rows are absent, tool specs unavailable. Silent, harmless.

**F13. Context, token and cost badges** — R (small), S-M
- Context: `JP/transcript-stats/plugins/context/web/components/context-math.ts:10-23` needs `rawMaxTokens`, `autoCompactThreshold`; `:29` matches the category name `"Messages"`; `context-card.tsx:215,412-426` attributes the rest to "Claude Code".
- Token budget: parses the `total_tokens_reminder` attachment, `JP/transcript-stats/plugins/token-budget/core/budget.ts:33-60` (P).
- Usage: `JP/transcript-stats/plugins/usage/core/usage.ts:54-71` computes context as input + cacheRead + cacheCreation. If a provider's input already includes cached tokens, this double counts silently (inference; Codex's definition unknown).
- Cost: the badge reads another plugin's price table; not in this area.

### Missing concept: tool kinds (what a tool DOES, apart from its name)

**F14. Renderers match Claude's tool names** — R, L. See the renderer table.
- Names are string literals per plugin (`T/*/web/index.ts`), dispatch in `JP/tool-call/web/slots.ts`; MCP split by `mcp__<server>__<tool>` `JP/tool-call/core/tool-name.ts:12`; live streaming blocks keyed by `messageId` and `tool_use` with partial JSON, `J/web/streaming-blocks.ts:36-133`.
- Breaks: every Codex shell/file/web item falls to the generic card (raw JSON). Visible, and each kind is reported as a missing renderer.

**F15. Features read tool names outside the renderers** — R, M

| Feature | Evidence | Without the name |
|---|---|---|
| Prototype artifacts | `V/artifacts/plugins/prototype/core/extract.ts:30,41,52-53` (`Write`/`Edit`/`NotebookEdit` + `file_path`, `Bash` + `command`) | no artifact, silent |
| Screenshot artifacts | `V/artifacts/plugins/screenshot/core` (`Read` + result images) | silent |
| Skill artifacts | `V/artifacts/plugins/skill/core` (`Skill`, `.claude/skills/<key>/SKILL.md`) | silent |
| Page artifacts | `V/artifacts/plugins/page/core/extract.ts:25-29,95` (suffix match) | works if the name ends the same |
| Step labels | `C/agent-thread/web/index.ts:57-89` | generic label |
| Task overlay | `T/task-tools/core/aggregate.ts:54-112` | silent |
| Salient input line | `JP/tool-call/core/input-summary.ts:5-18` | no one-line summary |
| Tool permissions in profiles | outside my list: `deny: ["Write","Edit","NotebookEdit","Bash"]` in e.g. `plugins/tasks/plugins/task-triage/server/internal/profile.ts:64`, `plugins/apps/plugins/places/plugins/ask/machine/internal/profile.ts:30`, `plugins/hints/plugins/ask/machine/internal/profile.ts:72` | a read-only agent could write (inference) |

**F16. Asking the user a question** — R, M
- Tool `AskUserQuestion`, `T/ask-user-question/web/index.ts:37`; event filters hide the answer and interrupt turns `:46-59`; legacy marker `shared/marker.ts:6`; the answer is read from `result.questionAnswer`, `TS/core/user-prompt.ts:67-97`; delivery is equin's own endpoint (neutral).
- Codex `requestUserInput` is experimental; its input and answer shape: unknown. Breaks: a question would not appear as a card. Silent in the viewer.

### Missing concept: child agents and background work as neutral records

**F17. Sub-agents are read from files beside the parent session** — P behind a neutral row, L
- Layout `JP/subagents/machine/internal/discovery.ts:6-13` (`subagents/agent-<id>.jsonl`, `.meta.json`, `workflows/`, `journal.jsonl`), meta schema `:36-49`; parent scan of raw lines `agent-calls.ts:72`; caches keyed by parent transcript path.
- Join by tool: `core/join.ts:19` (`Agent`), `core/report.ts:7` (`SubagentHandback`), `core/resume.ts:9,17` (`SendMessage` -> `resumedAgentId`), `core/teammate-idle.ts:10`, `core/workflow-join.ts` (`wf_`), `core/turn-end.ts:8`.
- The served row (state, title, last step, usage) is close to neutral.
- Breaks: no sub-agent rows, panes or running band. Silent. How Codex records child threads: unknown.
- `V/running-agents/web/internal/agent-rows.ts:139` does `AgentInputSchema.parse(call.input)` and throws on another shape. Loud (render error).

**F18. Background shells** — P, M
- Launch recognised from `Bash` and the English acknowledgement `Command running in background with ID: ... .output` (`JP/background-shells/core/shells.ts:12,81-82,133`), state from `<task-notification>` (`:161`), output path `<tmp>/claude-<uid>/<slug>/<session>/tasks/<id>.output` (`JP/background-shells/machine/internal/output-path.ts:47-77`, throws on another path).
- Breaks: no shell rows. Silent. Codex equivalent: unknown.

**F19. Harness attachments** — P, S
- One renderer per CLI attachment subtype under `JP/attachment/plugins/*`; `attached-file` imports a type from `@anthropic-ai/claude-agent-sdk/sdk-tools` (`attached-file-view.tsx:1`); `remote-session` links claude.ai. Never emitted by another agent, so inert. File checkpoints and teammate messages: same.

### Provider-specific error handling and models

**F20. API error rows offer Claude sign-in** — R, S
- `JP/api-error/web/components/api-error-row.tsx:11,21-29,44-60` shows "Claude refused the sign-in" and `ClaudeCodeFixWhileBlocked` for `authentication_failed`. A Codex auth error mapped to the same kind would send the user to fix the wrong account. Silent, misleading.

**F21. Model values are Claude's** — D, S here (owner is the model catalog)
- `V/model/core/endpoints.ts:4-26` (`ModelChoiceSchema`, `ConversationModelSchema`), `V/model/web/components/model-chip.tsx:88-167` (tier/upgrade), `T/agent/web/components/agent-tool-view.tsx:36-46` (tiers), stored launch prompts `V/launch-prompts/shared/config.ts:21` (config key `model`), demo data `W/demos/plugins/workspace/plugins/story/core/internal/stories.ts:36-37`.
- Switching a running conversation's model never asks about provider: a cross-provider switch would be accepted if both ids are in the catalog (inference).

**F22. One-shot calls pinned to Claude** — R + D, S
- Turn summary: `runClaudePrint({tier:"haiku"})`, catches only `ClaudeCliError` (`V/turn-summary/machine/internal/job.ts:96-112`); config text says Haiku (`shared/config.ts:10`).
- Conversation summary: launches an agent with `"sonnet"` (`C/summary/machine/internal/mcp-tools.ts:19`, `handle-generate.ts:46`) and stores that model's CLI flag in the summary row (`mcp-tools.ts:108`); prompt names the Read tool and `mcp__equin__submit_conversation_summary` (`prompt.ts:83-85`).
- Fails: these keep working on Claude for a Codex conversation, and need a Claude login.

### Text only

**F23. Wording** — T, S: tooltips "No saved Claude session" / `claude --resume` (`V/resume/web/components/resume-button.tsx`), "Prompt sent to Claude" (`V/push-and-exit/shared/config.ts:9`), stuck badge (`V/status/web/components/status-badge.tsx:89-93`), plugin descriptions, foreign-session task text (`TW/server/internal/foreign-session-kind.ts:38+`).

**F24. Website** — mixed, S
- T: foundations ("on top of Claude", `W/pages/plugins/foundations/web/components/iceberg-section.tsx:166`), download text.
- R: deep links `claude-cli://` and `claude://` (`W/pages/plugins/download/web/components/download-install.tsx:68-69,162-170`): a Codex button is a product choice.
- P: demo and film write Claude Code JSONL (`W/demos/plugins/workspace/plugins/story/core/internal/transcripts.ts:38,153,337`; `W/promo-film/plugins/seed/machine/internal/transcript-files.ts:16` writes to the real Claude path; `seed.ts:457` sets `claudeSessionId`). They break if F1/F4 change the format or the name.
- Build script: `W/pages/plugins/foundations/scripts/count-loc.ts:133` names the path `plugins/infra/plugins/claude-cli/`.

## Tool-call renderers

Codex item kinds come from the brief only (`commandExecution`, `fileChange`, `mcpToolCall`). Every renderer has the same generic fallback (yes for all): no match, or an input its schema rejects, gives `GenericToolView`.

| Renderer (`T/…`) | Tool name(s) | Input fields read | Result fields / text read | Nearest Codex kind |
|---|---|---|---|---|
| bash | `Bash` | command, description, run_in_background | content, isError, `^Exit code (\d+)` (`bash-tool-view.tsx:157`), background acknowledgement | commandExecution |
| read | `Read` | file_path, offset, limit | content (numbered lines), images[0], imageSize | unknown |
| edit | `Edit`; `MultiEdit` | file_path, old_string, new_string; edits[] | isError, content | fileChange |
| write | `Write` | file_path, content | isError, content | fileChange |
| search-tools | `Grep`, `Glob` | pattern, path, glob, type, -i, multiline, -A, -B, -C, head_limit, output_mode | `Found N files/lines`, pagination line (`search-tools.ts:89-92`) | unknown |
| web-fetch | `WebFetch` | url, prompt, offset | content | unknown |
| web-search | `WebSearch` | query, mode, allowed_domains, blocked_domains | `Web search results for query:`, `Links: [json]`, `REMINDER:` (`web-search.ts:42-45`); bad links JSON throws | unknown |
| tool-search | `ToolSearch` | query, max_results | toolReferences, toolSpecs | unknown |
| agent | `Agent` | prompt, description, subagent_type, model, isolation, run_in_background, name | content, isError, sub-agent row | unknown |
| send-message | `SendMessage` | to, message, summary, notify_when_idle | JSON success, message, resumedAgentId, pin; `Message queued` (`send-message.ts:38,157`) | unknown |
| skill | `Skill` | skill, args; event `injectedContext` | content | unknown |
| scheduling-tools | `ScheduleWakeup`; `Monitor` | delaySeconds, prompt, reason, noop, stop; command, description, timeout_ms, ws.url | content | unknown |
| task-tools | `TaskCreate`, `TaskUpdate`, `TaskGet`, `TaskList`, `TaskOutput`, `TaskStop` | subject, description, activeForm, status, taskId or id | JSON id / task_id / taskId, list | unknown |
| workflow | `Workflow` | script, scriptPath, name, args | `Run ID:`, `Task ID:`, `Summary:` (`parse-workflow.ts:136-141`) | unknown |
| ask-user-question | `AskUserQuestion` | questions[] {question, header, options[] {label, description, preview}, multiSelect} | questionAnswer, answerUuid, outcomeUnknown, interrupt text | requestUserInput (request, shape unknown) |
| browser-tools | `mcp__claude-in-chrome__*` or a name ending `browser_<x>` (one regex, `web/internal/describe.ts:37-38`) | ref, selector, coordinate, action, text, value, url, code, query, pattern, width, height, actions, … | images, content | mcpToolCall (equin's); Chrome family is Claude-only |
| add-task | `/add_task$/` | title, description, start, model, background_supervisor, supervisor, autostart, user_request | leading JSON | mcpToolCall |
| compact-context | `/__compact_context$/` | keep, next | equin parser | mcpToolCall |
| exit-clean | `/exit_clean$/` | none read | equin parser | mcpToolCall |
| flag-raise | `/flag_raise$/` | items, details, reason | none | mcpToolCall |
| generate-image | `/__generate_image$/` | prompt, model, size, quality, references | equin parser | mcpToolCall |
| main-write | `/request_permission$/`, `/release_permission$/` | permission, reason | equin parsers | mcpToolCall |
| orchestration-tools | `/edit_task$/`, `/drop_task$/`, `/task_tree$/`, `/__backlog$/`, `/list_agents$/`, `/message_agent$/`, `/close_task$/`, `/open_decision$/`, `/update_decision$/`, `/list_decisions$/`, `/read_decision$/`, `/__turn_for$/`, `/__become_supervisor$/`, `/__adopt_task$/`, `/__route_task$/`, `/__read_event_message$/`, `/__submit_outcome_report$/` | each tool's own equin schema | equin `read*Answer` | mcpToolCall |
| page-tools/edit-page | `/edit_page$/` | block_id, old_string, new_string | content | mcpToolCall |
| page-tools/read-page | `/^mcp__equin__read_page$/` | block_id or blockId | content | mcpToolCall |
| page-tools/write-note | `/write_agent_note$/` | block_id, content | content | mcpToolCall |
| project-tools | `/__run_project_command$/`, `/__land$/` | command, runId; message, runId | equin parsers | mcpToolCall |
| query-db | `/query_db$/` | sql, database | content | mcpToolCall |
| runtime-profile, timeline | `/get_runtime_profile$/`, `/get_timeline$/` | own params | content | mcpToolCall |
| task-triage | `/task_submit_triage$/` | verdict, priority, taskType, risk, context, question, answers, areas | content | mcpToolCall |
| transcript-paths | `/__transcript_paths$/` | conversation | content | mcpToolCall |

- equin's MCP renderers survive a different prefix only where the regex has no `__`. Those with `__` need a double underscore before the tool name; `read_page` needs the exact Claude spelling. How Codex names an MCP tool in an item: unknown. A provider that maps items to `mcp__<server>__<tool>` keeps all of them.
- No renderer today (generic card): `NotebookEdit`, `TodoWrite`, `SubagentHandback`.

## What the UI does today with an unknown tool or event

- Unknown tool: `GenericToolView` (`JP/tool-call/web/components/generic-tool-view.tsx:22`): name, one salient input field, Input as JSON, Output as text.
- Known tool, input its schema rejects: the same card marked as unexpected input; if the tool had accepted the call, an input-drift report is emitted (`parsed-tool-view.tsx:56-74`).
- Unknown line type: `kind:"unknown"` with the raw line -> `UnknownEventRow` (`J/web/components/unknown-event-row.tsx:27`). Unknown attachment subtype: a generic JSON card.
- All three report a "missing renderer", once per page per kind + key. An unmapped provider would therefore file one for each new tool and item kind.
- Result with no matching call: a tool card with an empty name (`parse-jsonl.ts:664-672`).
- Not shown at all: lines without a valid timestamp (`parse-jsonl.ts:883`).

## Existing bug seen on the way (not provider work)

- `TaskStop` is read as `taskId`/`id` by its renderer (`T/task-tools/core/inputs.ts:25-28`, `core/aggregate.ts:92-97`) but as `task_id` by `TS/core/task-stop.ts:27`. If `task_id` is the real field, as the second file relies on, the task card never names the task and the overlay never marks it stopped. Confirmed since: the SDK's `TaskStopInput` has `task_id` (`sdk-tools.d.ts:1005-1014`).

## Coverage

| Plugin | Class | Finding or why N |
|---|---|---|
| `W/demos/plugins/workspace/plugins/story` | P, D | F21, F24 |
| `W/pages/plugins/download` | R, T | F24 |
| `W/pages/plugins/foundations` | T | F24; the three `cards/*` files have no Claude mention |
| `W/pages/plugins/story` | N | the author's own history |
| `W/pages/plugins/story/plugins/data-views` | N | drawn picture of the Claude app |
| `W/pages/plugins/story/plugins/essay` | N | essay text |
| `W/pages/plugins/vision` | N | names Claude Desktop as an example |
| `W/promo-film/plugins/seed` | P, D | F24, F4, F21 |
| `plugins/backup/plugins/sources/plugins/transcripts` | R | F7 |
| `C/agent-thread` | R | F15 (step labels), F4 (composer gate) |
| `C/before-after` | N | unique index on `toolUseId` (`server/internal/tables.ts:30`); opaque string, needs a stable item id |
| `V/artifacts/plugins/page` | R | F15 (suffix match, likely survives) |
| `V/artifacts/plugins/prototype` | R | F15 |
| `V/artifacts/plugins/screenshot` | R | F15 |
| `V/artifacts/plugins/skill` | R | F15 |
| `V/jsonl-viewer` | R, T | F14 (streaming blocks); paging, sections and event keys neutral |
| `JP/api-error` | R, T | F20; `resume-on-stop.tsx` neutral |
| `JP/api-request` | P | F12 |
| `JP/attachment/plugins/attached-file` | P | F19 |
| `JP/attachment/plugins/critical-reminder` | P | F19 |
| `JP/attachment/plugins/hook-additional-context` | P | F19 |
| `JP/attachment/plugins/remote-session` | P | F19 |
| `JP/attachment/plugins/session-mode` | P | F19 (auto, plan, ultra modes) |
| `JP/background-shells` | P | F18 |
| `JP/file-checkpoint` | P | F19 |
| `JP/investigate-event` | T | wording only |
| `JP/request-shape` | P | F12 |
| `JP/subagents` | P, R | F17 |
| `JP/teammate-message` | P, T | F19, F3 |
| `JP/tool-call` | R | F14 (dispatch and fallback neutral; name split and hook band Claude) |
| `T/agent` | P, D | F14, F17, F21 |
| `T/ask-user-question` | R | F16, F10 |
| `T/bash` | R | F14, F18 |
| `T/browser-tools` | R, P | F14 (Chrome family P) |
| `T/edit` | R | F14 |
| `T/orchestration-tools` | R | F14 (name format only) |
| `T/page-tools/plugins/read-page` | R | F14 (exact `mcp__equin__` match) |
| `T/read` | R | F14 |
| `T/scheduling-tools` | P | F14 |
| `T/search-tools` | R | F14 |
| `T/skill` | P | F14, F15 |
| `T/task-tools` | P | F14, F15, bug above |
| `T/tool-search` | P | F14, F12 |
| `T/web-fetch` | R | F14 |
| `T/web-search` | R | F14 |
| `T/workflow` | P | F14, F17 |
| `T/write` | R | F14 |
| `JP/transcript-stats/plugins/context` | R, T | F13 |
| `V/launch-prompts` | D | F21 (stored model) |
| `V/model` | D | F21 |
| `V/op-status` | N | the hit is a `claude-web/<slug>` branch name in a sample row |
| `V/pending-turn` | R, D | F9 |
| `V/push-and-exit` | R, T | F4 (gate name), F23 |
| `V/resume` | R, T | F4, F23 |
| `V/rewind` | R, D | F10 |
| `V/running-agents` | R | F17 |
| `V/status` | T | F23 |
| `V/turn-summary` | R, T | F22, F11 |
| `V/voice-mode` | N | asks the runtime catalog `runtimeStreamsReplies` (`voice-mode-session.tsx:298`); needs partial messages of kind text / thinking / tool_use |
| `C/session-chain` | D | F4 |
| `C/summary` | R, D, T | F22 |
| `C/transcript-api` | R, T | F8 |
| `C/transcript-retention` | P | F6 |
| `C/transcript-source` | R, D, P | F1, F2, F3, F9-F12 |
| `C/transcript-source/plugins/memory` | P | F1 (stores Claude JSONL text) |
| `C/transcript-watcher` | P, D, T | F5, F4, F23 |

## Not checked

- No build, test or live transcript was run; every "breaks" line is read from code, not observed.
- `T/*` renderers outside the list were read for names and fields only.
- Attachment sub-plugins outside the list: subtypes only.
- Machine side of rewind, fork and resume (`C/runtime-sdk`): only that it uses the transcript path helpers. Same for the status reconciler, `C/usage`, `stats/cost`, question relay, and prompt composer.
- Where `usage` / `rawMaxTokens` come from (runtime) and the price table.
- Codex: MCP item naming, item ids across resume, client-supplied message ids, usage field meaning, child threads, on-disk threads. All unknown.
