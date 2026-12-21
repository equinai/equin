# mcp

HTTP MCP server at `POST /api/mcp/:conversationId`. Every request builds a
fresh, stateless `McpServer`; the conversation id from the URL is the context
(`McpToolContext`) handed to every contribution — or, as the reserved id
`unattached` (`MCP_UNATTACHED_ID`), a session equin did not launch (see
*Unattached sessions*).

## Two halves

- `server/` — the contribution API only (`Mcp.tool` / `Mcp.scope`, the types,
  the in-process registry). SDK-free, so a plugin that contributes a tool stays
  portable (a browser host registers its
  contributions into a registry nothing serves).
- `machine/` — everything that answers agents: the `POST /api/mcp/:conversationId`
  route (`@modelcontextprotocol/server`), the `mcp.catalog` and `mcp.health` values.
  The route serves both protocol eras statelessly: 2026-07-28 (each request
  carries its version and the client's capabilities in `_meta`, no handshake;
  `server/discover`) through the SDK's `createMcpHandler`, and the 2025 ones
  (`initialize`, then plain requests) through a transport of its own. Its GET
  is answered 405 — no standing stream — never a 404, which a client takes
  for an older server and probes.
  All three are declared `needsMachine` — agents run on the computer — so the
  SDK (and ajv) never reach a browser host's bundle, and a host without the
  computer shows Debug → MCP tools and the health row as not available here.

## Contributing

Both factories return a `Registration` token that goes in the plugin's server
`register: [...]` array. Duplicate names/ids throw at register time.

- `Mcp.tool({ name, description, inputSchema, when?, handler })` — a tool the
  agent can call. `when(ctx)` gates it per conversation: when false the tool is
  not registered on that request's server, so it is absent from `tools/list`
  and a call to it is an unknown-tool error (the handler never runs). It runs
  on **every** MCP request (all gates in parallel), so keep it a cheap lookup;
  a `when` that throws hides only that tool (see *Failure isolation*).
  Omitted: visible everywhere.
  `inputSchema` is strict (`machine/internal/input-schema.ts`, the one
  builder both the listing and every call read): a call naming a parameter
  the tool does not declare is refused, naming the key and the parameters the
  tool accepts — never run without it (a stale tool list, a typo, a renamed
  parameter used to be silently stripped). Its JSON Schema carries
  `additionalProperties: false`.
  Optional `liveDescription(ctx)` appends a LIVE section to the fixed
  `description` (after a blank line), rendered only for a `tools/list` request
  — i.e. the data as of when the client listed the tools, typically at connect.
  For facts held in the database that an agent needs while using the tool (a
  vocabulary to pick from). `null` adds nothing; a throw is isolated (see
  *Failure isolation*).
- `unattached: true` also serves the tool to a session equin did not launch
  (see *Unattached sessions*); its handler's `conversationId` is then
  `string | null`.
- `profiles?: readonly string[]` on a tool reserves it for those scopes (scratch
  profiles): never listed in the default scope, listed for a profile only when
  that profile's allowlist also names it.
- `Mcp.scope(resolver)` — THE one resolver of a conversation's scope
  (`{kind:"default"}` or `{kind:"profile", profile, tools}`), registered by
  `conversations/workspace/scratch` (inverted so this plugin knows nothing of
  conversations). A profile scope sees exactly its `tools` (an unknown or
  foreign-reserved name throws); `when` still applies on top. Pure filter: `machine/internal/scope.ts`.

## What a session holds

A client lists the tools when it connects and keeps that list: a tool added
since (a deploy) or whose `when` turned true since is not in it until it
reconnects. So every `tools/list` to a conversation records the names it
listed (`mcp_listed_tools`, 30-day retention; the record's failure is isolated
like a contribution's), and `toolCallableBy(conversationId, toolRegistration)`
(server) answers whether the agent can call a tool now — listed to it and its
`when` still true — or why not (`never-listed` / `not-listed` / `hidden`).
`Mcp.tool` returns an `McpToolRegistration` (it names its tool), so a reader
refers to a tool by its declaration, never a spelled name. Its reader: a stop
gate's `tools` (`conversations/stop-gate`), so a gate never demands a tool
the session lacks.

The record also tells a client its list moved (on a tool call, in its
already-streaming answer — see the next section). Each listing records a
fingerprint of what it handed over — every tool's name, fixed description and
input schema (`machine/internal/fingerprint.ts`, memoized per tool: a process's first
request converts every schema, later ones pay one hash over the digests). When a conversation's request (not a
`tools/list`, `initialize` or lone notification) mounts a set whose fingerprint
differs — a tool added, hidden, reworded or reshaped — or none is recorded, its
JSON answer is re-sent as an SSE stream with `notifications/tools/list_changed`
before the reply — still stateless, the stream closes with the reply. Claude
Code re-lists at once. Under 2026-07-28 the spec's channel for this is a
`subscriptions/listen` stream, and a request's stream should carry only
notifications about that request; Claude Code (2.1.332, 2026-07-28 era) still
re-lists on the inline notice (verified on a real session, 2026-12-06), and a
stateless server has no standing stream to push on, so the inline notice stays. A live description section is not in the fingerprint:
it is the data as of the listing by definition. A failed read is reported and
sends no notice.

## A tool call's answer opens at once

Claude Code abandons an HTTP MCP request whose response has not begun within
60 s (a first-byte timeout; `MCP_TIMEOUT` / `MCP_TOOL_TIMEOUT` raise it) with a
bare "The operation timed out.", while the tool runs on. So a `tools/call` is
answered as an SSE stream opened before the tool runs (`openedStream`,
`machine/internal/handle-mcp.ts`): a comment at once, the `list_changed`
notice when due, the SDK's 15 s keep-alives, the reply. The request's
`McpServer` closes when the stream ends. Other requests stay one JSON reply.

- A long tool still owes a deadline of its own that names what it waited on.

## A tool whose work outlives the request: `Mcp.runTool`

A tool call is a request to ONE backend, and main's backend is swapped out on
every push. A call still open at the swap is waited for (the gateway's drain,
at most 30 s — on main, the old slot held all that time) and then cut, its
answer lost: on 2026-12-10 three `run_project_command` calls held two main
switches 30 s each and were all cut, though the project run they waited on
went on in its own process (report-1795631244-jxa565).

So work that can take minutes is a RUN — a supervised job that outlives any
backend — and the tool only waits on it, declared with
`Mcp.runTool({ name, description, inputSchema, when? | unattached, start, resume, wait })`
(`server/internal/run-tool.ts`):

- `start(args, ctx)` starts or joins the run (`{ kind: "run", runId }`), or
  answers at once (`{ kind: "answer", answer }`: a refusal, or — words or the
  whole answer's blocks — work that needed no run);
- `resume(runId, ctx)` checks a `runId` the agent passed back is its own;
- `wait(runId, until, ctx)` waits until the run ends (`done`) or `until`
  aborts (`running`, where it stands) — never cancelling the run. `ctx` is
  the call that waits: after a switch, the resuming call, so what the run
  produced is recorded under the call that answers it.

The framework adds the `runId` parameter and owns the wait: at most 9 minutes
(awake time), and **at once when the gateway swaps the backend out**
(server-core's `serverRetiredSignal`, set by the gateway's retire notice —
`framework/http-router`'s `RETIRE_NOTICE_PATH`). Either way the answer says
the run goes on and to call again with its `runId`; the new backend answers
that call. A run tool's handler has no wait of its own to write, so it cannot
hold a request past a switch. `done` answers words (one text block) or the
whole answer's blocks (`generate_image`'s images). Users: `run_project_command`,
`land`, `generate_image` (its run: the image request's `image-gen.run`, a
supervised child), `register_before_after` (its run: a capture in the
agent-browser host, `infra/mcp/browser` — two pages each waiting until ready
held a main switch 30 s on 2026-12-15 and the call was cut), and every
`browser_*` tool (its run: the call in the agent-browser host — an agent's
script, a navigation, a wait for a browser slot: p50 2–4 s but p99 30–60 s,
up to 4 min; a `browser_javascript` sleeping 20 s held main's old slot 16 s
past a switch on 2026-12-17).

The declared `inputSchema` stays the tool's: the framework LISTS each of its
parameters optional (a resuming call passes `runId` alone) and checks a
starting call against the declared shape, required parameters included — so a
run tool never relaxes its own schema by hand. A run tool may be
`unattached: true` (its steps then get `McpCallerContext`).

A plain `Mcp.tool` whose work can take minutes can still hold a switch: make
its work a run first.

## A listen stream is standing

A 2026-07-28 client opens a `subscriptions/listen` stream as soon as the
server advertises `tools.listChanged` (Claude Code does, once per session),
and holds it open: the SDK's handler acknowledges it and sends keep-alives
every 15 s. The server publishes nothing on it (the stale-listing notice rides
each request's own answer, above). It is answered `standingResponse`
(`framework/http-router`), so a hot restart does not wait on it but cuts it at
the swap, and the client listens again on the new backend. Before, each one
held main's old backend the drain's full 30 s (report-1795631244-jxa565).

## Unattached sessions

A `claude` started in a terminal — the usual way to recover a broken main —
carries none of the variables equin hands the agents it launches
(`EQUIN_PARENT_URL`, `EQUIN_CONVERSATION_ID`). `.mcp.json` falls back to main's
origin and the `unattached` id for them, so such a session still reaches the
server (the gateway reads a request with no `Origin` / `Sec-Fetch-Site` as the
owner — a local tool). The check `mcp:mcp-json-in-sync` pins `.mcp.json`'s URL
to `MCP_UNATTACHED_ID` and main's `namespaceUrl`, since JSON cannot import them.

- An unattached request is served exactly the tools declared
  `unattached: true`. No scope resolver, `when` or live description runs: each
  is a function of a conversation, and an unattached tool may declare none of
  them (`?: never`).
- Such a tool's handler gets `McpCallerContext` — `conversationId: string |
  null`, `null` when unattached — so tsc makes it answer without a
  conversation. Whatever it would read off the conversation (its worktree, its
  deploy) defaults to main. Every other tool keeps `conversationId: string`.
- Opt a tool in only when it is read-only and means something with no
  conversation: the debug reads (`get_timeline`, `query_db`,
  `get_queue_health`, `get_runtime_profile`), `read_page`, the `browser_*`
  tools. Writes that are credited to a conversation (page notes, task filing)
  and tools about the agent's own conversation or task tree stay out.
- Making a terminal session a real equin conversation (task, worktree, mandate,
  system-prompt sections) is a separate, parked idea (the Parking page).

## Catalog

`mcp.catalog` (core, a `liveValue` fixed for the process) lists every tool
and the scope resolver with the plugin that declared each
(recorded via `registeringPlugin()` at register time). Each tool's input schema
is read off a real `tools/list` over an in-memory client (`machine/internal/catalog.ts`),
through the same `mountTool` the request path uses — so it is exactly what
agents receive. Shown by Debug → MCP tools (`debug/mcp-tools`).

## No server instructions

The server sends no MCP server instructions, and there is no way to contribute
one. `Mcp.instructions` existed until 2026-11-12 and carried the Mandate, the
global page instructions and the Task tree — until Claude Code was seen cutting
the instructions at **4,096 characters, silently**: a supervisor's Mandate and
page section filled the budget, a global instructions card was cut mid-header
while recorded as received, and the Task tree never arrived
(`research/2026-11-12-conversations-system-prompt-sections.md`).

- **How to use a tool** goes in its `description` (or `liveDescription`).
- **Context about the agent and its task** is a `SystemPrompt.Section`
  ([`conversations/system-prompt`](../../../conversations/plugins/system-prompt/CLAUDE.md)):
  appended to the agent's system prompt at every spawn, uncapped, its size shown
  in the context card.

## Failure isolation

Every per-connection contribution callback — a `liveDescription`, a `when`
gate — runs through `runContribution`
(`machine/internal/isolate.ts`): a throw stays that contribution's failure, never
the connection's. It is reported (server log + a `crash` report via
server-core's `reportServerError`) and rendered where the contribution would
have been:

- live description → the fixed description plus a "section unavailable" notice
  naming the error, so the agent knows guidance is missing;
- `when` → the tool is hidden for that request (fail closed: a gate that cannot
  answer never grants).

Why not fail the whole request: these are independent contributions from
unrelated plugins. Failing the connect for one of them (as it did until
2026-10-28) let a single broken contribution — the tree-digest instructions
section, since moved to the system prompt — take down every equin
tool for every agent for over an hour, including `exit_clean` / `flag_raise`, the
very tools an agent would use to report it. Loud means *reported and visible*,
not *blast radius of everything*. The scope resolver stays global: there is one,
and without it no tool set can be computed.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Registers the MCP agent-instructions config (the hint appended to a tool's refusal) for Settings → Config. The MCP contribution API, SDK-free: Mcp.tool / Mcp.scope register a tool or THE scope resolver, and Mcp.runTool a tool whose work is a run outliving the request (start / resume / wait — the framework owns the wait: at most 9 minutes, and it answers at once with the run id to wait on again when the gateway swaps the backend out, so no tool call holds an old backend's drain) (no server instructions: context about an agent is a conversations/system-prompt section) into the in-process registry the desktop half (machine/) serves over HTTP — so a plugin contributing to the MCP server stays portable. Registers the agent-instructions config (the hint appended to a tool's refusal). Owns mcp_listed_tools (the tools last listed to each conversation — what its client holds) and toolCallableBy(conversationId, toolRegistration): whether a conversation's agent can call a tool now (listed to it and its when still true), or why not.
- Load-bearing: yes
- Web:
  - Contributes: `ConfigV2.WebRegister` "agent-instructions"
  - Uses: `config_v2.ConfigV2`
- Server:
  - Contributes:
    - `ConfigV2.Register` "agent-instructions"
    - `resource.declare` "mcp.catalog"
    - `resource.declare` "mcp.health"
  - Uses:
    - `config_v2.ConfigV2`
    - `database.db`
    - `infra/retention.defineRetention`
  - DB schema: `plugins/infra/plugins/mcp/server/internal/tables.ts`
  - Exports (types):
    - `McpCallerContext`
    - `McpConversationTool`
    - `McpRunStart`
    - `McpRunTool`
    - `McpRunWait`
    - `McpScope`
    - `McpScopeResolver`
    - `McpTool`
    - `McpToolCallContext`
    - `McpToolContext`
    - `McpToolRegistration`
    - `McpToolResult`
    - `McpUnattachedRunTool`
    - `McpUnattachedTool`
    - `ToolReach`
  - Exports (values):
    - `Mcp`
    - `toolCallableBy`
  - Register: `defineJob('retention.mcp_listed_tools')`
  - Resources:
    - `mcp.catalog` (push, fixed, whole: every Mcp.tool the code registers — fixed for the process, a hundred or so, whole: the scratch profiles a tool is reserved for — one or two, whole: one JSON Schema object's top-level keywords (type, properties, required, …) — a handful)
    - `mcp.health` (push, notified, capped: MCP_HEALTH_MAX_DEGRADED)
- Machine:
  - Uses:
    - `infra/endpoints.machineHandler`
    - `network/live.serveValue`
  - Routes:
    - `POST /api/mcp/:conversationId`
    - `GET /api/mcp/:conversationId`
- Core:
  - Uses:
    - `config_v2.defineConfig`
    - `config_v2/prompts.promptField`
    - `infra/endpoints.defineEndpoint`
    - `network/live.liveValue`
    - `packages/list-bound.cappedList`
    - `packages/list-bound.wholeList`
    - `packages/list-bound.wholeRecord`
  - Exports (types):
    - `McpCatalog`
    - `McpCatalogTool`
    - `McpDegraded`
    - `McpHealth`
    - `RunStillRunning`
  - Exports (values):
    - `agentToolName`
    - `formatRunStillRunning`
    - `MCP_HEALTH_MAX_DEGRADED`
    - `MCP_SERVER_NAME`
    - `MCP_UNATTACHED_ID`
    - `mcpCatalog`
    - `McpCatalogSchema`
    - `McpCatalogToolSchema`
    - `McpDegradedSchema`
    - `mcpHealth`
    - `McpHealthSchema`
    - `mcpPromptsConfig`
    - `mcpRequest`
    - `mcpStream`
    - `readRunStillRunning`
    - `RUN_TOOL_RESUME_PARAM`
- Cross-plugin:
  - Imported by: 39 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `conversations` ×11
    - `tasks` ×9
    - `apps` ×6
    - `debug` ×6
    - `infra` ×2
    - `auth/privileged-access`
    - `database/query`
    - `hints/ask`
    - `media/image-gen/images`
    - `page/annotations/agent-access`
  - Endpoint callers: `health`
- Exemptions:
  - Exempts itself from:
    - `endpoints:no-raw-json-handlers` — `machine/internal/handle-mcp.ts` (sanctioned)
    - `no-raw-sse` — `machine/internal/handle-mcp.ts`, `machine/internal/handle-mcp.test.ts` (sanctioned)
- Sub-plugins:
  - **`browser`** [exempt] — The health report's Agent browser row: whether the machine's agent-browser host runs, its sessions (what each is for — its task's title — its tab count, and how long until it closes if left idle), a…
  - **`health`** — The health report's MCP server row: critical while the latest MCP request failed (agents launched from here have no equin tools), attention while a per-connection contribution (a tool's gate or live…

<!-- AUTOGENERATED:END -->
