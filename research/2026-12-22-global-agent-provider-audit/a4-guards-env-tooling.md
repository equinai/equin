# A4: guards, sandbox, environment, MCP, repo tooling

> Area report of [the agent provider audit](../2026-12-22-global-agent-provider-audit.md), which holds the merged view and corrects some Codex "unknown"s (its section 6).
> A path without a known prefix is relative to the plugin the finding is about.

Path abbreviations: `G` = `plugins/framework/plugins/tooling/plugins/guards`, `L` = `plugins/infra/plugins/launcher/plugins`, `M` = `plugins/infra/plugins/mcp`, `T` = `plugins/framework/plugins/tooling/plugins`, `C` = `plugins/framework/plugins/cli`. Statements marked (inference) were concluded, not read in code. Nothing was run: this is a read-only audit.

## Summary

- 34 guards run through ONE hook (Claude Code `PreToolUse`). Most rules are neutral shell or path rules; the wrapper is Claude's: tool names (`Bash`, `Write`, ...), input fields (`command`, `file_path`, `run_in_background`), session id, transcript path, output shape.
- Hardest: the tool-call vocabulary together with input rewriting. A call under any other tool name matches no guard and is allowed without a word, including the security guards (`sealed-secrets`, `git-push`, `main-edits`). 7 guards work by rewriting the input; whether a Codex hook can rewrite is unknown.
- Second: turn and background semantics. "Run it in the background, end your turn, you are woken" is built into guards, the call-deadline hand-off, CLAUDE.md and tool texts.
- The Agent Bash sandbox is a settings object for Claude Code's own sandbox. Another provider gets no OS boundary unless one is supplied.
- `./equin build/push/check/test` hand-off needs `CLAUDE_PID`; without it, it throws.
- Docs: 2,211 tracked `CLAUDE.md` files, no root `AGENTS.md`. The root file relies on an `@import` for 71 of its 90 KB.
- Already neutral: the MCP server (HTTP, identity in the URL), the `EQUIN_*` environment, scratch/output/write places as data, permission grant records, the bypass id and CLI, gateway, doctor prerequisites, worktree mechanics.

## Findings

### 1. Tool-call vocabulary (missing: a neutral tool call: shell / file write / file read / search / subagent / MCP)

**1.1 Guards match Claude tool names and input fields** - R, L
- Assumed: `Bash, Write, Edit, Read, NotebookEdit, Agent, ToolSearch, Grep, Glob`, `mcp__server__tool`; `BashInput {command, run_in_background, timeout}`, `FileInput {file_path, notebook_path}`, `AgentInput {model, subagent_type}`.
- Evidence: `G/core/types.ts:59-78`, `:228-250`; `G/core/file-hint.ts:13,23`; `G/plugins/agent-policy/core/agent-policy.ts:140-158` (matcher string); all 34 guards (table below).
- Breaks: a Codex `commandExecution` / `fileChange` item matches nothing. A fileChange may also cover several files, while each guard reads one path (inference).
- **Silent**: unmatched tools pass, and an input without `tool_name` is allowed (`G/core/runner.ts:252-254`).

**1.2 Guard texts per Claude tool** - T, S. `G/core/refusal.ts:24-42` (generic fallback at 67-72 is neutral); `G/core/guards/find.ts:21` (Claude's bfs shim); `G/cli/index.ts:10`; `L/agent-sandbox/core/internal/refusal.ts:131`.

**1.3 Recorded browser calls are found by Claude names** - R, S. `plugins/debug/plugins/browser-recordings/core/internal/recorded-call.ts:24-35` accepts `mcp__...` names, or `Bash` with `input.command`. Silent: no recording is offered for the call.

#### Guard table

Hook event is `PreToolUse` for all. Built-in order: `G/core/registry.ts:34-75`. Contributed: `G/core/guard.generated.ts:15-21`. "RW" = works by rewriting the input.

| Guard | Tools | Fields read | Rule |
|---|---|---|---|
| find (`guards/find.ts:7`) | Bash | command | neutral, text claims Claude's shim |
| bun-script (`:114`) RW | Bash | command | neutral |
| git-diff-main (`:76`) RW | Bash | command | neutral |
| rg-replace (`:38`) | Bash | command | neutral |
| search-scope (`:30`) | Bash | command | neutral; allowed on repeat, needs session state |
| git-push (`:8`) | Bash | command | neutral |
| git-reset-main (`:19`) | Bash | command | neutral |
| git-stash (`:61`) | Bash | command | neutral |
| migrations (`:24`) | Bash | command | neutral |
| main-writes (`:99`) | Bash | command | neutral |
| postgres (`:26`) | Bash | command | neutral |
| macos-automation (`:50`) | Bash | command | neutral |
| speakers (`:67`) | Bash | command | neutral |
| bare-tsc (`:302`) | Bash | command | neutral |
| background-ops (`:232`) RW | Bash | command, run_in_background | Claude-only mechanics; the intent (long ops must not block or be killed) is neutral |
| poll-loop (`:426`) | Bash | command | intent neutral; liveness read from the Claude transcript |
| pipefail (`:63`) RW | Bash | command | neutral |
| background-timeout (`:28`) RW | Bash | command, run_in_background, timeout | Claude-only |
| call-deadline (`:56`) RW | Bash | command, run_in_background, timeout | Claude's limits; the concept is neutral |
| e2e-tool-use-id (`:24`) RW | Bash | command + tool_use_id | concept neutral, id Claude's |
| main-edits (`:12`) | Write, Edit, NotebookEdit | file_path, notebook_path | boundary neutral; two `~/.claude` exceptions |
| package-json-own-ns (`package-json-hint.ts`) | Read, Write, Edit, NotebookEdit | file_path | neutral hint |
| agent-docs (`claude-md-hint.ts:9`) | Write, Edit | file_path | neutral; already names AGENTS.md |
| no-memory (`:38`) | Write, Edit, NotebookEdit, Bash | file_path, command | Claude-only (Claude memory folders) |
| shared-tmp (`:81`) | Bash, Write, Edit, NotebookEdit | command, file_path, notebook_path | neutral; exempts `/tmp/claude-<uid>` |
| data-root-writes (`:65`) | same four | same | neutral |
| search-scope-grep (`search-scope.ts:46`) | Grep | path, pattern | neutral rule, Claude tool |
| search-scope-glob (`search-scope.ts:52`) | Glob | path, pattern | neutral rule, Claude tool |
| agent-model (`:6`) | Agent | model, subagent_type | Claude-only |
| manage-grant-person-only (`plugins/tasks/plugins/task-mandate/plugins/manage-grant/guard/index.ts:14-16`) | Bash | command | neutral |
| chrome-needs-system-account (`plugins/infra/plugins/claude-cli/plugins/accounts/guard/index.ts:13-24`) | ToolSearch | query + env credentials | Claude-only |
| prefer-agent-browser (`M/plugins/browser/guard/index.ts:10-24`) | `mcp__claude-in-chrome__*` | none | Claude-only |
| sealed-secrets (`plugins/infra/plugins/secrets/guard/sealed-secrets.ts:166-174`) | Bash | command | neutral, security |
| prototype-guide (`plugins/apps/plugins/prototypes/guard/index.ts:15`) | Read, Write, Edit, NotebookEdit | file_path | neutral, needs added context |

29 built-in + 5 contributed. One stop guard also runs on `SubagentStop` and `TeammateIdle` (4.2).

### 2. Hook protocol and enforcement point (missing: a provider's policy adapter)

**2.1 Hook input and output are Claude Code's wire format** - R, M
- Input: `tool_name, tool_input, cwd, session_id, transcript_path, agent_id, agent_type, tool_use_id` (`G/core/runner.ts:32-65`). Output: `hookSpecificOutput.permissionDecision`, `continue:false` / `stopReason`, `updatedInput`, `additionalContext` (`:273-285`, `:359-366`, `:383-393`). Exit 2 = block (`agent-policy.ts:131-132`). The bootstrap writes the same object itself (`G/bin/bootstrap.ts:382-399`).
- Breaks: 7 guards need `updatedInput`; hints need `additionalContext`. Codex PreToolUse can deny; rewriting, added context and a call id are unknown.
- Malformed JSON is allowed **silently** (`G/bin/hook.ts:18-27`).

**2.2 A failing guard must block, and that is asked of the CLI** - R, S. `onFailure:"block"` is a Claude hook field (`agent-policy.ts:30-35`), and the bootstrap's install wait relies on it at the hook timeout (`G/bin/bootstrap.ts:112`). Codex equivalent unknown. Silent if absent: a crashed guard lets the call through.

**2.3 The policy is delivered as Claude settings** - R, M
- `agentPolicySettings()` emits Claude `hooks` and `permissions.deny` (`EnterWorktree`, `ExitWorktree`), `agent-policy.ts:140-158`, consumed by `plugins/conversations/plugins/agent-launch/server/internal/launch-settings.ts:78` and generated into `.claude/settings.json` by `T/codegen/core/claude-settings-gen.ts:19-51` (`regen-pipeline.ts:312-313`).
- A worktree launch takes its guards from the checkout's project settings, and equin refuses a launch that does not load them (`plugins/conversations/plugins/runtime-sdk/server/internal/launch-options.ts:137-144`). Another provider does not read that file, and only this Claude launch path has the assertion: silent (inference).
- Root path: `${EQUIN_GUARDS_ROOT:-$CLAUDE_PROJECT_DIR}` (`agent-policy.ts:67`).

**2.4 Checks pin the Claude wiring only** - R, S. `G/check/index.ts:32-69` (matcher covers guards), `:76-91` (settings in sync), `:143-170` (hook commands). Nothing would fail if another provider's wiring missed a guard.

**2.5 Bypass is recognised only on a `Bash` call** - R, S. `G/core/runner.ts:228`. `./equin guard bypass` itself records nothing, it only confirms (`G/cli/bypass.ts:4-8`), so with no hook it prints success and the bypass does not exist. Id grammar `<guard>#<hash>` is neutral.

**2.6 Hand-written part of `.claude/settings.json`** - P, S. `showThinkingSummaries`, `skillOverrides`, `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS`, `permissions.allow` (`mcp__equin__query_db`, `Bash(rg:*)`, `Bash(ls:*)`), `enableAllProjectMcpServers` (lines 6-20). No counterpart exists for another provider.

### 3. Session, call and process identity (missing: provider-neutral session, call and owner ids)

**3.1 Guard state is keyed by Claude session id + agent id** - R, S. `G/core/types.ts:131-134`, `:176`, `:188`; `G/core/informed-once.ts:27-32,95-97` (tmpdir files, throwaway, no migration); `G/core/agent-ops.ts:49`. On a subagent call the ids are the parent's (`runner.ts:56-57`). With no id, "once" hints and allow-on-repeat cannot work.

**3.2 The tool-use id joins a call to its recording** - D + R, M
- MCP side reads `_meta["claudecode/toolUseId"]`, else null (`M/machine/internal/handle-mcp.ts:716-724`, `M/server/internal/mcp.ts:12-19`). Shell side: guard rewrites the command to set `EQUIN_TOOL_USE_ID`.
- Stored: directory `<browserRecordingsDir>/<toolUseId>/<runId>` (`plugins/debug/plugins/browser-recordings/plugins/writer/core/internal/writer.ts:57-106`; index in `server/internal/list-runs.ts:59-63,126-142`). Grammar `^[A-Za-z0-9_-]{1,128}$` (`G/plugins/tool-use-id/core/tool-use-id.ts:10`).
- No migration: the id is opaque. Whether Codex call ids fit the grammar, are unique, or reach an MCP server: unknown.
- Silent: browser calls are not filed (`M/plugins/browser/server/internal/tools.ts:66,115,134,163`).

**3.3 `CLAUDE_PID` names the agent that owns a long op** - R, S. `C/plugins/call-handoff/cli/handoff.ts:21,268-280`. Every build, push, check or test with a call deadline. **Loud**: throws when missing. A provider without the call-deadline rewrite never sets a deadline, so it does not throw but gets no hand-off either.

**3.4 `transcript_paths` MCP tool** - R, S. `plugins/conversations/plugins/transcript-api/server/internal/tool.ts:22,28`: described as Claude Code JSONL, resolved through the Claude session id.

### 4. Turn, background work and time limits (missing: background-work capability and call limits per provider)

**4.1 Long commands rely on Claude's background Bash and re-invocation** - R, L
- `G/core/guards/background-ops.ts:196-217,284-287` rewrites to `run_in_background`; `background-timeout.ts:28`; `call-deadline.ts:13,24`; limits 600,000 / 1,800,000 / 7,200,000 ms in `G/core/types.ts:228-241`.
- For another provider the unknown field, the false limits and "end your turn, you will be woken" are wrong. If nothing wakes it, the agent stops for good: silent.
- `./equin await` itself is neutral.

**4.2 Subagent stop guard** - R, M. Reads `agent_id, teammate_name, stop_hook_active`, answers `{decision:"block",reason}` (`G/bin/stop-hook.ts:13-21,60`); teammate id grammar `a<name>-<hex>` (`G/core/stop-guard.ts:65-72`). Codex has SubagentStop; its fields are unknown. Fails open, silent.

**4.3 Poll-loop reads the Claude transcript for task liveness** - R, M. Regex on `<task-notification>` (`G/core/task-reports.ts:50-54`), transcript tail (`G/core/context.ts:32-52,213-220`), harness output path `tasks/<id>.output` (`G/core/poll-detect.ts:240-241`), text naming Monitor (`poll-loop.ts:354-357`). An unreadable transcript counts as still running (`:170-174`), so a finished task would still be refused.

**4.4 "END YOUR TURN" in permission texts** - T, S. `plugins/auth/plugins/privileged-access/server/internal/mcp-tools.ts:132,195,199`; `.../folder-write/machine/internal/permission.ts:77,86`. The behaviour behind it (a granted folder needs an agent restart, `.../privileged-access/machine/internal/tell.ts`) depends on the runtime being able to restart and resume.

### 5. Agent sandbox and protected places (missing: a neutral sandbox policy, and "provider home" as a concept)

**5.1 The sandbox is Claude Code's `sandbox` settings object** - R, L
- `L/agent-sandbox/core/internal/settings.ts:129-158` (object), `:18` (`excludedCommands` for `./equin push *`), `:41-44` (Mach lookups), `:67-73` (strict switches), `:98-107` (macOS only). Input (write places) is neutral: `L/agent-write-places/core/write-places.ts:117-142`.
- Breaks: another provider runs with no OS boundary. Silent. Codex's sandbox configuration: unknown.
- Push must run outside the sandbox, and equin relies on the exact command shape for it (`call-deadline.ts:21,42-49`).

**5.2 Sandbox side effects** - P, S. ssh dials through Claude's `SRT_SSH_PROXY_COMMAND` (`plugins/infra/plugins/ssh/server/internal/session.ts:68-90`); `BOOT_SESSION` handed in (`L/env-names/core/internal/env-keys.ts:122-123`); refusal hint placement (`refusal.ts:97-110`); background demotion through `CLAUDE_CODE_SHELL_PREFIX` (`plugins/packages/plugins/spawn-priority/core/internal/background.ts:58`).

**5.3 Only Claude's home folder is protected** - R, S, security
- `SIGNED_BELOW_HOME = [".ssh","Library",".claude"]` (`L/granted-folders/core/internal/judge.ts:35`): another provider's config folder could be granted with a click instead of Touch ID. Silent.
- Write list pattern characters follow Claude's sandbox (`judge.ts:66-73`), harmless.

**5.4 Claude-only path exceptions in guards** - P, S. `main-edits.ts:30,82-90` (`~/.claude/plans`, workflow scripts); `no-memory.ts:38`; own-session temp `/tmp/claude-` (`L/agent-scratch/core/agent-scratch.ts:58-92`).

**5.5 Sandbox config key and text** - T, S. Key `agent-sandbox.enabled` is neutral, no migration; the label names Claude Code (`L/agent-sandbox/core/internal/config.ts:10-20`).

### 6. Provider home and history files (missing: provider-owned storage)

**6.1 `~/.claude` layout in shared `infra/paths`** - P, M. `plugins/infra/plugins/paths/core/internal/paths.ts:784-825` (projects, sessions, project folder name, transcript path, user config), exported from the core and server barrels.

**6.2 Moving the data root renames Claude's transcript folders** - P, M. `plugins/infra/plugins/paths/plugins/root-migration/cli/claude-projects.ts:13-98`, `migrate.ts:414-439`. On-disk paths. Another provider's history bound to a cwd would be left behind, silent.

**6.3 Backups cover only Claude's settings and memory** - P (ids are D), S. Source ids `claude-settings`, `project-memory` (`plugins/backup/plugins/sources/plugins/claude-settings/server/internal/assemble-claude-settings.ts:45-89`, `.../project-memory/server/internal/assemble-project-memory.ts:29-46`). No migration if kept. Another provider's settings are not backed up, silent.

**6.4 Debug memory pane** - P, S. `plugins/debug/plugins/memory/server/internal/memory-dir.ts:10` re-spells the project key with `/[/_]/g`, unlike `claudeProjectDirName` (`[^a-zA-Z0-9]`). Existing bug for a path holding a dot, independent of providers.

**6.5 Secrets namespace `claude-accounts`** - D, S. `plugins/infra/plugins/secrets/central/internal/legacy-scope.ts:55`. Stored; Claude's own; no migration.

### 7. Agent instructions and skills (missing: one instruction source, delivered per provider)

**7.1 `CLAUDE.md` is the instruction file, by name** - R + D, L
- 2,211 tracked files. Generator: `T/codegen/core/docgen.ts:384-456,562-564,594-600`. Checks: `plugins-have-claudemd`, `plugins-doc-in-sync`, `generated-artifacts-normalized`. Merge driver: `.gitattributes`, `C/scripts/regen-claudemd.sh`, `C/plugins/git-artifacts/cli/register-merge-drivers.ts:18-19`, `C/core/internal/claudemd-conflicts.ts:37-42`.
- Name also fixed in `plugins/plugin-meta/plugins/relocate/cli/internal/touched.ts:78`, `plugins/review/plugins/code-review/shared/config.ts:45`, `plugins/apps/plugins/prototypes/plugins/files/check/index.ts:35`, `plugins/hints/plugins/ask/machine/internal/repo-context.ts:26`.
- Codex reads AGENTS.md: it starts with none of the repo's rules. Silent. If files are renamed it is a tracked-path migration, and open worktrees will conflict.

**7.2 `@import` and on-demand nested loading** - R, M. Root file 18,949 bytes + `@docs/plugins-compact.md` (`CLAUDE.md:223`, 71,092 bytes). Whether Codex follows imports, loads nested files on demand, or caps the size: unknown.

**7.3 Root CLAUDE.md content names Claude tools** - T, M. `run_in_background`, `model: "opus"/"sonnet"`, `TaskCreate`, `EnterPlanMode`, Claude-in-Chrome, Agent Bash sandbox.

**7.4 Skills live in `.claude/skills`** - R, M. 7 skills, 753 lines, loaded by Claude's Skill tool. No check enforces them. `plan/SKILL.md:3,22,65,81-85` names Explore and AskUserQuestion. Paths hard-coded in `plugins/reports/plugins/engine/server/internal/investigate.ts:25` and the skill artifact (`.../artifacts/plugins/skill/core/skills.ts:36`). Codex skill loading: unknown.

### 8. MCP server (mostly neutral)

Transport is plain HTTP; identity is the conversation id in the URL (`M/core/internal/endpoints.ts:3-19`); no user-agent or client check found.

**8.1 `.mcp.json` is Claude's config with Claude's variable expansion** - R, S. `${EQUIN_PARENT_URL:-...}/api/mcp/${EQUIN_CONVERSATION_ID:-unattached}`, pinned by `M/check/index.ts:27-57`. If the variables are not expanded the call reaches no conversation, or runs as `unattached`.

**8.2 Tool names seen by agents: `mcp__equin__<name>`** - R, M. Built in one place (`M/core/internal/catalog.ts:63-66`) but parsed or hard-coded in `recorded-call.ts:24-35`, tool-call `core/tool-name.ts:12`, browser-tools `describe.ts:30`, page-tools `read-page/web/index.ts:13`, summary `prompt.ts:85`. Codex reports an `mcpToolCall` item; its exact naming is unknown. Silent: cards fall back to generic.

**8.3 Client behaviour the server counts on** - R, S. A tool list change is announced inline and the client must re-list (`handle-mcp.ts:505-518`): needed after a capability grant. Codex: unknown; silent if ignored. Early stream opening for Claude's 60 s first-byte limit (`:350-370`) is harmless. Tool calls may wait 9 min (`M/server/internal/run-tool.ts:24`); other client limits unknown.

**8.4 No server instructions, because Claude truncates them** - T, S. `handle-mcp.ts:644-651`. Also a `CLAUDE.md` mention in `plugins/page/plugins/annotations/plugins/agent-access/machine/internal/mcp-tools.ts:136`.

### 9. One-shot model call (missing: provider choice for one-shot calls)

**9.1 Config auto-merge runs Claude** - R, S. `plugins/config_v2/plugins/auto-merge/machine/internal/place.ts:14-29,57-77,120-145`: `runClaudePrint`, tier `sonnet`, `ClaudeCliError`, `ClaudeUsageLimitError`. With no Claude account the merge is skipped, and that is recorded.

**9.2 Stored skip reason and model** - D, S. `"no-claude-account"` and `decided.model` in merge records (`plugins/config_v2/core/internal/merge/merge-record.ts:110-117`). Old values must stay readable; no rewrite needed. Text: `placement-text.ts:7-8`.

### 10. Names on disk and in git

**10.1 `claude-web/` branches and `.claude/worktrees`** - D, S to keep / L to rename
- Branch prefix: `plugins/infra/plugins/worktree/core/internal/branch.ts:19`. Folders: `server/internal/worktree.ts:362-364,564-566`, `tree-pool.ts:67`, `dep-store-pool.ts:149`, `composition-namespace.ts:159,219`.
- Path re-spelled outside the owner: `G/core/worktree-root.ts:13`, `G/core/walk-scope.ts:127`, `plugins/primitives/plugins/commit-list/server/internal/git-read-facts.ts:157`, lint config `T/lint/core/build-lint-config.ts:813`, `mise.toml:50-55`, `.gitignore:80-90`, worktree-cleanup `reap-policy.ts:358,554,626`.
- equin creates the worktrees itself, so this works for any provider. A rename would migrate live worktrees, refs and Claude's cwd-keyed transcripts (6.2).

**10.2 Worktree locks against Claude's sweep** - P, S. `worktree.ts:517-559`.

**10.3 Legacy ids** - D, S. `claude-<epoch>` conversation and attempt ids are still accepted (`M/core/internal/endpoints.ts:26`, `plugins/infra/plugins/worktree/server/internal/worktree-name.ts:5`). Keep; no migration.

### 11. Installer, doctor and help offers

**11.1 "Fix with Claude"** - P, M. `install.sh:2242-2288` (installs Claude Code, runs `claude -p --permission-mode bypassPermissions`), `:2428-2495`, `:2560-2594`. Wire decisions `fix-cli`, `fix-app`, `show-claude` (`plugins/installer/plugins/window/rust/src/main.rs:77-81,386-388`; `standalone-page/main.ts:39,90-104,263-302,450-471`): the script and window ship together (inference), no migration.

**11.2 `CLAUDECODE` detects a sandboxed agent shell** - R, S. `install.sh:101,391,2247,2252`; `C/plugins/doctor/doctor.sh:63,77`. Another agent's shell gets the normal failure text instead of the sandbox one.

**11.3 Texts** - T, S. `C/plugins/start/cli/run.ts:507,521,922`; `mise.toml:3` (recommends a signed-in Claude Code, while `doctor.sh:4-6` says it is not a prerequisite); `plugins/packages/plugins/spawn-disclaim/deps/internal/disclaim-exec.ts:28,35,72`; `L/env-names` and `L/runtime-env` descriptions; `plugins/reports/plugins/guard-crashed/server/internal/render.ts:8,29`; `G/plugins/agent-policy/bin/run-hook.sh:46`.

**11.4 Host environment withholds `CLAUDE*`** - R, S. The allowlist drops every other name too (`L/runtime-env/core/internal/runtime-env.ts:29,78-89`), so another provider's variables (key, home folder) would not reach a backend either. Silent, by design.

## Coverage

| Plugin | Class | Finding / why N |
|---|---|---|
| gateway | N | tests only: `CLAUDE_*` dropped, user-agent sample |
| install.sh | P, R, T | 11.1, 11.2 |
| mise.toml | T, D | 11.3, 10.1 |
| auth/privileged-access | T | 4.4; records neutral |
| auth/privileged-access/folder-write | T | 4.4 |
| backup/sources/claude-settings | P, D | 6.3 |
| backup/sources/project-memory | P, D | 6.3 |
| config_v2 | D | 9.2; `merge-corpus.json` is test data |
| config_v2/auto-merge | R, T | 9.1, 9.2 |
| debug/browser-recordings | R, D | 1.3, 3.2 |
| debug/browser-recordings/writer | D | 3.2 |
| debug/memory | P | 6.4 |
| debug/worktree-cleanup | D | 10.1; the listed panel file has no Claude mention |
| framework/cli | R | 7.1 |
| cli/call-handoff | R | 3.3 |
| cli/doctor | R | 11.2 |
| cli/git-artifacts | R | 7.1 |
| cli/push | T | text naming the worktree path (`cli/index.ts:72`) |
| cli/run | N | a comment |
| cli/start | T | 11.3 |
| framework/product-name | N | legacy path names as data |
| framework/server-core | D | one-off script matching `claude-web/` refs (`backfill-pushes.ts:127,141`), 10.1 |
| tooling/lint/guard-path-safety | N | lint about guard code, comments |
| checks/generated-artifacts-normalized | R | 7.1 |
| checks/no-gitlinks | N | comment and message |
| checks/plugins-have-claudemd | R | 7.1 |
| checks/tailwind-scan-covers-classes | N | path mention |
| tooling/codegen | R | 2.3, 7.1 |
| tooling/e2e-harness | N | comment |
| tooling/guards | R, P, T | 1.1, 1.2, 2.1-2.5, 3.1, 4.1-4.3, 5.4 |
| guards/agent-policy | R | 2.2, 2.3 |
| infra/host-account | N | comment |
| launcher/agent-sandbox | R, P, T | 5.1, 5.2, 5.5 |
| launcher/agent-scratch | P | 5.4; the scratch folder itself is neutral |
| launcher/env-names | T | 11.3; names neutral |
| launcher/granted-folders | R | 5.3 |
| infra/mcp | R, T | 3.2, 8.1-8.4 |
| infra/mcp/browser | R, P | 3.2; prefer-agent-browser guard |
| infra/paths | P | 6.1 |
| infra/paths/root-migration | P | 6.2 |
| infra/secrets | D | 6.5; its guard: 1.1 |
| infra/worktree | D, P | 10.1-10.3 |
| infra/worktree/spare-pool | N | description only |
| installer/waits | T | one text (`cli/internal/holder.ts:226`) |
| installer/window | P | 11.1 |
| packages/spawn-disclaim | T | 11.3; useful to any agent binary |
| packages/timed-fs | N | lint comment |
| plugin-meta/composition | N | names the `infra.claude-cli` plugin (`core/config.ts:927`) |
| plugin-meta/relocate | R | 7.1 |
| reports/engine | R | 7.4 |
| reports/guard-crashed | T | 11.3; stored tool name is a free string |

Found outside the list: `.claude/settings.json` (2.3, 2.6), `.mcp.json` (8.1), `.claude/skills` (7.4), guards/tool-use-id (3.2), guards/bypass (2.5), launcher/agent-write-places (N), launcher/runtime-env (11.4), infra/ssh (5.2), packages/spawn-priority (5.2), transcript-api (3.4), hints/ask (7.1), primitives/commit-list (10.1), claude-cli/accounts, manage-grant and prototypes guards (1.1), `.githooks/prepare-commit-msg` (N: reads `EQUIN_CONVERSATION_ID`).

## Not checked

- Nothing executed: no Codex, build, test or guard replay. Every "unknown" about Codex stands.
- Left to other areas: stop-gate, compaction-context, runtime-sdk's in-process hooks, transcript views, `infra/claude-cli`.
- Text of each `CLAUDE.md` below the root, and the full text of the skills, for Claude tool names.
- `privileged-access/core/internal/records.ts` was searched for Claude terms, not read in full.
- MCP tool descriptions were searched for Claude terms, not each read.
- Linux: the sandbox does not apply there today; nothing else compared.
