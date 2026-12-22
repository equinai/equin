# Agent provider audit: everywhere equin assumes Claude

**Goal.** Run equin's agents on OpenAI Codex at parity with Claude Code, then on others, behind clean abstractions.
**This document** lists what must change, grouped by the concept that is missing today. It proposes no design.

**Method.** A scan of code with comments stripped found Claude-specific signals in 728 files across 220 plugins. Five readers
covered them all, plus coupling a scan cannot see. The claims marked ✔ were then re-read in the code for this document. Nothing was run
against a second provider, so every "what breaks" is read from code. Sizes are estimates: S < 100 changed lines, M < 500, L more.

**Evidence** (file and line for every finding, and a verdict for every plugin) is in the area reports:

| Ref | Report | Findings |
|---|---|---|
| A1 | [Runtime, launch, models](2026-12-22-global-agent-provider-audit/a1-runtime.md) | 42 |
| A2 | [Transcripts and display](2026-12-22-global-agent-provider-audit/a2-transcript.md) | 24 |
| A3 | [Accounts, usage, one-shot calls](2026-12-22-global-agent-provider-audit/a3-accounts-usage-oneshot.md) | 21 |
| A4 | [Guards, sandbox, tooling](2026-12-22-global-agent-provider-audit/a4-guards-env-tooling.md) | 44 |
| A5 | [Tasks and product](2026-12-22-global-agent-provider-audit/a5-tasks-product.md) | 32 |

The reports overlap (163 entries, fewer distinct places). The twelve concepts below are the merged list.

## 1. What the audit says

1. **The runtime interface is only a partial seam.** Start, send, stop and status go through `ConversationRuntime`. History, rewind, fork at a
   message, readiness, accounts and limits go around it, straight to Claude's files and login.
2. **Claude's transcript file is the database of a conversation.** It is read for display, turn end, cost, backup and classification, and *edited*
   for rewind and fork. This is the deepest coupling.
3. **Safety fails open.** Guards, read-only profiles, the sandbox and even equin's own MCP tools reach an agent only as Claude settings. A second
   runtime would start without them, with no error. This must be fixed before a second agent runs unattended.
4. **Most failures are silent**: empty transcript, $0 cost, no turn summary, missing backup (section 3).
5. **Stored data is not the obstacle.** Most columns are plain text, and every existing row is Claude's, so backfills are trivial. The exception is
   files shared by checkouts on different versions (model catalog, accounts).

## 2. The missing concepts

| # | Concept | Size | Replaces today | Refs |
|---|---|---|---|---|
| 1 | Provider and model identity | L | Claude family grammar, one catalog | A1 5.1-5.4, 5.6 · A5 1.1-1.5 · A3 F3 · A2 F21 |
| 2 | Conversation history | L | JSONL files read and edited in place | A1 1.1, 1.2, 1.5 · A2 F1-F8 · A5 4.1-4.3 |
| 3 | Turn identity and turn end | M | Line uuids, stop-hook log lines | A1 1.3, 1.4, 3.1 · A2 F9-F11 |
| 4 | Launch policy (what an agent may do) | L | Claude settings, deny lists of tool names | A1 2.1-2.4, 2.9 · A4 2.1-2.6, 5.1-5.4 · A5 2.1-2.4 |
| 5 | Neutral tool call | L | `Bash`, `Edit`, `Read`... as literals | A4 1.1-1.3, 8.2 · A2 F14, F15 |
| 6 | Instructions and skills | M-L | `CLAUDE.md`, `@import`, `.claude/skills` | A4 7.1-7.4 · A1 2.10, 2.11 · A5 3.1, 3.2 |
| 7 | Accounts, sign-in, readiness, limits | L | One Claude login and one active account | A3 F6-F13 · A1 4.1-4.7 · A5 5.1, 5.2 |
| 8 | Usage and cost | L | Tokens scanned out of transcripts | A3 F14-F18 · A5 8.1 · A2 F13 |
| 9 | One-shot generation | M | `runClaudePrint` | A3 F1-F5 · A1 4.5 · A5 7.1-7.3 · A4 9.1, 9.2 |
| 10 | Provider capabilities | M-L | Assumed present everywhere | A1 2.5-2.7, 3.2-3.5, 3.7, 5.5, 6.1, 6.2 · A2 F16-F18 · A4 4.1-4.3 · A5 6.1, 9.6 |
| 11 | Agent host, apart from the Claude SDK | L | `runtime-sdk`, a mix of both | A1 3.6, 3.8, file-by-file table |
| 12 | Names and text | M | Copy and prompts that say Claude, Haiku, `AskUserQuestion` | A5 9, 10 · A3 F21 · A2 F23, F24 · A4 11.3 |

### 2.1 Provider and model identity
- An id must be `haiku|sonnet|opus|fable-<version>`; no id, choice or launch surface names a provider.
- ✔ A stored id outside that grammar is read back as a Claude fallback model, with a report. Older checkouts would show, and could resume on, the wrong model.
- ✔ The catalog is one file per machine that requires **every** family. Adding a family makes today's file unreadable, which blocks launches.
  Claude's discovery would also retire another provider's models, since it retires whatever its menu lacks.
- Model and runtime are picked independently and never checked against each other.
- About a dozen surfaces pick a model: task options, agents, automations, supervisors, launch prompts, `add_task`, side chats, mandates, per-feature defaults.

### 2.2 Conversation history
- ✔ A session id is adopted only once Claude's file for it exists. Another provider's id would never be stored, so resume and fork refuse.
- ✔ `readConversationTurns` reads files and never asks the runtime.
- Rewind and fork at a message cut the JSONL by line (`transcript-cut.ts`, 350 lines, plus parts of `lifecycle.ts`). The interface has no member for either.
- `TranscriptSource` is a good seam, but there is one per host, not per conversation. `JsonlEvent` is about half neutral (table in A2 F2).
- Backup, retention, image keys, foreign-session detection and the `transcript_paths` tool all assume files.

### 2.3 Turn identity and turn end
- equin chooses the uuid of the line it sends, then uses it to confirm the send, retire the "Sending" echo, rewind, fork and change an answer.
- ✔ "The turn completed" requires a `stop_hook_summary` line. Without it, turn summaries and everything on that trigger stop.
- Live status is derived separately, from SDK messages (`system/init`, `result`).

### 2.4 Launch policy (security)
- ✔ The worktree launch fragment is `guards: { from: "checkout" }` and empty settings: guards and the MCP server come from `.claude/settings.json` and `.mcp.json`.
- ✔ Task triage works on the main checkout and is read-only **only** through `deny: ["Edit","Write","NotebookEdit","Bash"]`. Four other profiles (Places, Image Studio, Ask equin, decision chat) also rely on deny lists, the last two with a sandbox as well.
- The Bash sandbox is Claude Code's own `sandbox` setting; only the list of writable places is neutral.
- ✔ The prompt is sent before the checkout's install finishes, because the Claude guard holds every tool call until then. An agent without it could run too early.
- Granting a folder requires Touch ID for `.claude`, but not for another provider's config folder.

### 2.5 Neutral tool call
- 34 guards (29 built in, 5 contributed) match Claude tool names and input fields. Most *rules* are neutral shell or path rules. 7 work by rewriting the input.
- An unmatched tool name passes every guard, including `sealed-secrets` and `git-push`.
- About 14 renderer plugins cover Claude's built-in tools and would fall back to the generic card. equin's own MCP tools mostly keep working if a provider's names are mapped to `mcp__equin__*`.
- Artifacts, step labels, background shells and the task overlay also match names, and simply go empty.

### 2.6 Instructions and skills
- 2,211 `CLAUDE.md` files and no `AGENTS.md`; 71 of the root file's 90 KB arrive through an `@import`; 7 skills live in `.claude/skills`.
- Scratch agents (triage, ask, places) get their whole brief as a `CLAUDE.md`, and some get their context as an `@path` line.

### 2.7 Accounts, sign-in, readiness, limits
- ✔ `checkLaunchReadiness()` takes no argument. With Claude signed out no other provider could launch, and a signed-out Codex would not be caught.
- One active account serves every agent and call; keys must start with `sk-ant-`.
- Limits are exactly two windows, 5 hours and a week.

### 2.8 Usage and cost
- Agent usage is folded from transcript lines. A conversation without them costs $0, with no signal.
- ✔ The "Claude Code" billing meter sums the whole ledger, so another provider's spend would be labelled Claude's.
- The price loader drops non-Anthropic rows. The ledger row fits another provider, but lacks a provider column and has no class for reasoning tokens.

### 2.9 One-shot generation
- 11 call sites, 13 paths (table in A3). None uses tools, files or images; 4 need structured output; 7 wait out the Claude limit through a helper that lives in `runtime-sdk`.
- Callers name a Claude family and catch Claude error classes. This is the most separable piece.

### 2.10 Provider capabilities
Only `streamsReplies` is declared today. These are assumed: rewind, fork at a point, live effort change, `/compact`, context restored after
compaction, questions, sub-agents, background commands that wake the agent, context breakdown, a 1M-token window.
- `ultracode` is Claude-only, and it is the value of all 142 stored task efforts.
- "Run it in the background and end your turn" is built into guards, `CLAUDE.md` and tool texts. An agent that nothing wakes would stop for good.

### 2.11 Agent host
`runtime-sdk` (about 14,000 lines) mixes a neutral host (daemon, socket, numbered event log, consumer, row lease, start waits) with Claude's SDK.
`bin/agent.ts`, `core/protocol.ts` and `sdk-runtime.ts` are the mixed files. Unsplit, a second runtime would copy about 3,000 lines.

### 2.12 Names and text
Mostly small. Not just cosmetic: the outcome-report prompt names `AskUserQuestion`, and a supervisor is woken by that tool's relayed question.

## 3. What would fail silently

| With a second provider, today | Concept |
|---|---|
| Agent runs without guards, deny rules or equin's MCP tools | 4 |
| Triage agent can write to the main checkout | 4 |
| Tool calls start before the install is finished (inference) | 4 |
| Agent starts without project rules, or without its brief | 6 |
| Transcript is empty; classification sees no turns | 2 |
| Conversation is left out of backups, which still report success | 2 |
| Turn never "completes": no summaries | 3 |
| Idle agent is never hibernated | 2 |
| Cost is $0, or shown as Claude Code's | 8 |
| One-shot call waits on Claude's quota | 7, 9 |
| Context nudge never fires on a smaller window | 10 |

## 4. Stored data

| Data | Holds | Needed |
|---|---|---|
| `conversations.runtime` | `sdk` in all 11,333 rows | New values; identifies existing rows as Claude's |
| `conversations.claude_session_id`, `conversation_sessions` | Claude uuids (222 conversations have none; 11,121 session rows) | Provider per session; rename optional |
| `conversations.model`, `agents.model`, auto-start, mandates, config defaults | Claude ids or families | Accept old values; migration only if ids gain a prefix |
| `conversation_turns.prompt_uuid` | Transcript line uuid | A provider-owned turn anchor |
| `tasks_ext_effort.level` | `ultracode` | Meaning per provider |
| `claude_usage_hours` and rate tables | Tokens by model and account | Provider column, default Claude |
| `claude_cli_calls` | Call log, model id | Provider column, wider model type |
| `conversations_ext_context_usage` | Claude `/context` JSON | Neutral subset |
| `conversations_ext_sdk_agent_stop.account` | Claude account id | Provider-qualified account |
| Category source `haiku`, merge skip `no-claude-account` | Claude names meaning "automatic", "no account" | Alias or migration |
| Files: model catalog, `accounts.json` | One Claude-shaped file for all checkouts | New file or tolerant reader: older checkouts read them too |

`claude-web/` branches and `.claude/worktrees` can stay: equin creates them itself. Renaming them would be large and gain nothing functional.

## 5. Already neutral, to keep
Runtime registry and lifecycle locks; status planner; turn ledger states; spawn job; workspaces; stop-gate decision; compaction and system-prompt
registries; question delivery; renderer dispatch and its fallbacks; equin's MCP server (HTTP, identity in the URL); `EQUIN_*` environment and write
places; mandates, watches and decisions; billing catalogue; ledger row shape; image generation, which already has several providers.

## 6. Codex: known and unknown
Read from its docs on 2026-12-22 ([app-server](https://learn.chatgpt.com/docs/app-server.md), [hooks](https://learn.chatgpt.com/docs/hooks.md),
[MCP](https://learn.chatgpt.com/docs/extend/mcp.md), [config](https://learn.chatgpt.com/docs/config-file/config-reference.md)). This corrects some "unknown"s in the area reports.

- **`PreToolUse` can rewrite input** (`updatedInput`) and deny, so the 7 rewriting guards have a path. Hosted tools such as web search are not covered.
- **Hooks that are not managed are skipped until trusted.** Wiring guards as plain hooks would also fail open.
- `Stop` can continue the turn. `PreCompact`, `PostCompact` and `SubagentStop` exist.
- History can be read through the API (`thread/turns/list`), so equin may not need its files.
- Rate limits report percent used, window length and reset time. MCP servers can be reloaded for loaded threads.
- Questions: 1 to 3, with an optional free-form answer; experimental.
- Its docs say app-server authentication was never permitted for commercial or hosted services. This matters because other people run equin.

**To settle with a small prototype before designing:** caller-chosen turn or message ids; MCP servers per thread; one process per conversation or
shared; background commands that wake the agent; MCP tool naming; whether token usage is a total or a delta and includes cached input; compaction
with instructions; `@import` and nested instruction files; sandbox configuration; skills.

## 7. Suggested order for the redesign
After the prototype, each step is meant to stand on Claude alone, without changing its behaviour.

1. **Prototype Codex** outside the app, only to answer the unknowns above.
2. **Provider and model identity** (1): everything else refers to it.
3. **Launch policy and neutral tool call** (4, 5): make a runtime that cannot enforce the policy refuse to start.
4. **History and turn identity** (2, 3): move reading, rewind and fork behind the runtime. The largest step.
5. **Agent host split and capabilities** (10, 11).
6. **Accounts, readiness, usage** (7, 8).
7. **Instructions** (6), then **names** (12).

One-shot generation (9) depends only on 1 and part of 7, so it can be a first small proof of the provider concept.

## 8. Existing bugs found on the way
- ✔ **`TaskStop` card**: it reads `taskId` / `id`, but the SDK's field is `task_id` (`.../tool-call/plugins/task-tools/core/inputs.ts:24`), so the card never names the task.
- ✔ **Debug → Memory**: it spells Claude's project folder differently from `infra/paths`, so a checkout path containing a dot is not found (`plugins/debug/plugins/memory/server/internal/memory-dir.ts:10`).
- ✔ **Decision chat** says "Ask Opus" whatever model is configured (`plugins/tasks/plugins/decisions/plugins/ask/web/components/decision-ask.tsx:233`).
- ✔ **`runClaudeReadOnly`** has no production caller, though its `CLAUDE.md` says triage uses it.
- **Model catalog report** says a new family needs two code entries; it would also make the existing catalog file unreadable.

## 9. Limits of this audit
No second provider was tried. Some web files and helpers were searched rather than read in full; each report ends with its own list. Nested
`CLAUDE.md` texts and every MCP tool description were not read one by one for Claude wording.
