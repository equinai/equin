# system-prompt

What equin appends to an agent's system prompt — the channel for **context
about this agent and its task**: its Mandate, the global page instructions, its
task tree. How to use a tool is the tool's own description; this is everything
else an agent must know from its first token.

```ts
SystemPrompt.Section({
  id: "source-page", label: "Source page", heading: "Source page",
  followsMandate: false,
  render: async (conversationId) =>
    renderConfigPrompt(sourcePagePromptsConfig, "sourcePage", { url }),
})
```

## Instructions are config, not code

Every word an agent is told here is the user's to read and edit. A section's
body is one or more **prompt fields** (`config_v2/prompts`' `promptField`, in
its plugin's config, shown in Settings → Config), filled with the data the code
computes: `render` returns a `PromptText`, which only rendering a prompt field
makes (`renderConfigPrompt` / `fillPrompt`, joined with `joinPrompts` /
`promptList`), so a sentence written in code does not type-check. The code
decides only **whether** the section applies (`null`) and **the data** it is
filled with — never the words. `Mandate.Capability`'s `describe` follows the
same rule.

- **Data stays in code.** A generated listing the agent reads — the task
  tree's lines, the roles list, the page instruction cards (their authors'
  words), the filing grant's tracks — is a variable's value, or a whole
  section's `listing` (data only, never an instruction). The line: a sentence
  telling the agent what to do, or what something means, is prose → a prompt.
- **Headings are titles.** `heading` is data the composer writes as
  `## {heading}`; the words under it are prompts.
- **A user's override is their decision.** Never route around one: no copy of
  a prompt's text in code, no sentence appended after their text. Guidance
  every user must get goes in a new prompt field of its own; a changed default
  reaches a user who overrode the old one through the config conflict and
  auto-merge flow (`config_v2/auto-merge`), never by putting it in code.

- **Two halves.** This plugin's `server/` is the contribution only — light, so
  a contributor's (portable) closure stays small. [`composer`](plugins/composer)
  composes, records and serves the read; the conversations core calls it.
- **Rendered at every spawn** of the agent's process — first launch (the spawn
  job), fork / reuse-attempt (`finishConversation`), every resume
  (`respawnResume`) — by `composeSystemPromptAppend(conversationId)`, called
  right before `runtime.create`. Never at enqueue: a spawn job retried after a
  restart starts on what is true now.
- **Composed** as the preprompt (`<special_instructions>`, first — the
  transcript's prompt-snapshot reader lifts it from there) then every section in
  id order, each wrapped `<equin-context id="…" label="…">`
  (transcript-source's `wrapContextSection`). `null` / blank adds nothing.
- **Shown in the transcript**: the parser reads every part back out of the
  `prompt_snapshot` (`parseSystemPromptAppend`) into the `preprompt` event, and
  its Instructions card folds each part on its own.
- **A section that throws** is reported (crash report) and replaced by a notice
  that its guidance is missing; the agent still starts.
- **Recorded**: each spawn rewrites the conversation's
  `conversations_ext_system_prompt` row — every part's id, label and length.
  The context card reads it (lookup-only `conversations.system-prompt`) and
  lists the parts under its **System prompt** row, each `~chars/4` tokens, with
  Claude Code's own prompt as the measured remainder.

## Why not MCP server instructions

They were the channel until 2026-11-12. Claude Code cuts MCP server
instructions at **4,096 characters, silently**: a supervisor's Mandate (2 KB)
plus the page section (2.2 KB) cut a global instructions card mid-header —
recorded as received, so no later read re-sent it — and dropped the Task tree
whole. The system prompt has no such cap, survives a compaction, and is the
right place for instructions to the agent rather than about a server's tools.
`Mcp.instructions` was deleted with the move.

## Stated bounds

- **Fixed for the life of a process.** A change while the agent runs reaches it
  as an event turn from the plugin that owns it; the next spawn renders the new
  state anyway. Every section declares `followsMandate` (required): the mandate
  change notice (`tasks/orchestration/mandate/change-notice`) re-renders each
  one that does through the composer's `refreshSections` and sends them
  all — so a task switched to Supervisor gets the Supervisor prompt, not just
  the `## Mandate` lines — naming those its process carried that no longer
  apply. A section that depends on other state sends its own notice through
  the same path (change-notice's `sendSectionNotice`, picking its own id):
  e.g. `tasks/background-supervisors` re-sends the Background supervisors list when a
  listed role is created, edited or deleted.
- **Which version an agent follows** (composer's `held`, per section). A
  notice says its `<equin-context>` replaces the system prompt's section of
  the same id, and it stays in the conversation across restarts, so the agent
  follows the latest notice still in its context, else its system prompt. The
  composer records both versions (a hash each) and every notice sends only
  what differs, so each version reaches a conversation once:
  - **a prompt edit** (any config holding a prompt field, settled 10 s) sends
    every running agent the prompt-written (`render`) sections it follows in
    another version (change-notice's `change-notice.prompt-edit`);
  - **a restart under an older notice** (its fresh system prompt carries
    another version than a notice still in the conversation) emits
    `conversations.system-prompt.notice-stale`, and the current version goes
    out as a notice again — before, the old notice kept replacing it
    (conv-1795653794-h8y31i quoted a supervisor prompt from an 11-26 notice
    on 12-02, five days and a restart after the user's edit);
  - **a compaction** folds the notices away (`forgetNotices`): what the
    system prompt carries in an older version is sent again.
  A `listing` (the task tree) is data as of when it was sent, never recorded
  as followed: a restart's fresh tree is never stale against an old notice.
- **runtime-sdk's own relaunches** (moving to another launch account, a rewind
  through `stop`) replay the options file of their spawn, append included.
- **Every character is paid on every turn.** Write a section only for what no
  tool description, gate or CLAUDE.md already says, and point at long material
  (a global instructions page goes as a pointer) rather than inlining it.

Design: `research/2026-11-12-conversations-system-prompt-sections.md`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: What equin appends to an agent's system prompt: the SystemPrompt.Section contribution — a plugin's context about this agent and its task (mandate, global page instructions, task tree), rendered at every spawn of its process and joined in id order inside <equin-context id> after the preprompt (system-prompt/composer composes and records it). The channel for agent context instead of MCP server instructions, which Claude Code cuts at 4,096 characters.
- Core:
  - Uses:
    - `fields/json/config.jsonField`
    - `infra/entity-extensions.defineExtensionShape`
    - `network/live.liveCollection`
    - `packages/list-bound.wholeList`
    - `packages/list-bound.wholeRecord`
  - Exports (types):
    - `ConversationSystemPrompt`
    - `HeldSection`
    - `SystemPromptSectionRecord`
  - Exports (values):
    - `conversationSystemPrompt`
    - `conversationSystemPromptShape`
    - `estimateTokens`
    - `HeldSectionSchema`
    - `PREPROMPT_SECTION_ID`
    - `SystemPromptSectionRecordSchema`
- Cross-plugin:
  - Imported by:
    - `auth/privileged-access`
    - `conversations/conversation-view/jsonl-viewer/transcript-stats/context`
    - `conversations/system-prompt/composer`
    - `conversations/workspace/repo`
    - `page/annotations/agent-access`
    - `tasks`
    - `tasks/background-supervisors`
    - `tasks/orchestration/mandate`
    - `tasks/task-request`
    - `tasks/task-source-url`
- Server:
  - Exports (types): `SystemPromptSection`
  - Exports (values): `SystemPrompt`
- Sub-plugins:
  - **`composer`** [exempt] — Composes what equin appends to an agent's system prompt at a spawn: composeSystemPromptAppend (the preprompt, then every SystemPrompt.Section in id order inside <equin-context id>, a throwing…

<!-- AUTOGENERATED:END -->
