# runtime-sdk

The `sdk` conversation runtime — the only one (track: wiki *Mental model →
Agent Manager → SDK Claude*). Design:
[`research/2026-10-19-conversations-sdk-runtime-phase1.md`](../../../../research/2026-10-19-conversations-sdk-runtime-phase1.md);
spike: [`research/2026-10-19-conversations-sdk-agent-spike.md`](../../../../research/2026-10-19-conversations-sdk-agent-spike.md);
the default flip and the tmux runtime's removal:
[`research/2026-10-20-conversations-sdk-default-and-tmux-removal.md`](../../../../research/2026-10-20-conversations-sdk-default-and-tmux-removal.md);
agents without tmux, per-namespace paths, the Claude Code health row:
[`research/2026-10-20-conversations-sdk-tmux-removal.md`](../../../../research/2026-10-20-conversations-sdk-tmux-removal.md).

- `machine/` — the runtime (`sdkRuntime`): launch detached
  (`agent-process.ts`: one `runtime-sdk.agent` daemon instance per agent,
  followed by its pid file, re-attached after a restart; stop = `shutdown`,
  SIGKILL when it will not), liveness = its pid file names a live pid and the
  socket answers `hello` — asked of every sdk row whatever its status
  (`runningAgentIds`), since the status is what the reconciler derives from it
  (a `gone` row whose agent runs is resurrected, never hidden), the `events.jsonl` consumer (one file watcher, DB
  cursor, reads rotated generations, reports a seq gap), questions into
  question-relay, and the partial message (`partial-stream.ts`: one
  `subscribe` connection per watched conversation, reconnected when the
  consumer sees the agent's `ready`). `agent-processes.ts` serves
  `runtime-sdk.agent-processes`, the agents running here and in every other
  namespace, and how many run on each Claude account (one watch of the pid
  files; an agent's pid file is its pid, then its account —
  `core/agent-pid-file.ts`). **Temporary**: an agent started before pid files
  named their account counts on no account until it restarts. `attempt-ended-job.ts` (main
  only): when an attempt's last conversation is closed (`done`), SIGTERMs
  every agent its worktree's backends launched — the conversations an agent
  started in its own build while testing, which nothing else reaps once that
  backend stops (`stopCheckoutAgents`, the one cross-namespace command: by pid,
  never by socket).
- **A stalled consumer is loud, never silent** (incident 2026-10-25: main's
  consumer applied nothing of one conversation for the backend's lifetime, no
  report — [`research/2026-10-25-conversations-turn-identity-and-fresh-projection.md`](../../../../research/2026-10-25-conversations-turn-identity-and-fresh-projection.md)).
  - Launch (`launchAgent` / `waitForStart` in `sdk-runtime.ts`): waits for the
    consumer to apply this launch's `started` line (the projection's
    `agentPid`, with `statusAt` past the launch, so a predecessor's unapplied
    pid does not count), bounded at 60 s of awake time (`projection-waits.ts`:
    a sleep spends none of it — a `started` written 0.2 s before a 15 min nap
    read as a stall on the wake, 2026-11-22), then asks `hello` once. Outcomes:
    `ready`; `slow` (no answer yet — not a failure, left to the readiness
    waiters); `consumer-behind` (it answers at a seq past the row's cursor —
    reported as `sdk-consumer-stalled`, NOT thrown: the agent took the launch
    prompt, and a failed launch would release the turn to be sent twice); a
    process exit still throws `AgentStartError`. A `ready` start then waits
    for its Claude Code's initialize (the projection's `cliReady`, reset by
    every `started`; the agent writes `ready` only after `started`) or the
    agent's exit, bounded the same: a CLI that dies before initializing
    (2026-11-10: a clone named for a title ending in ".ts" run by Bun as
    TypeScript) fails the launch with its output — a spawn failure, "Failed to
    start", and the task's watcher hears "agent failed to start: <why>" —
    instead of a launch that succeeded and an agent that silently ended. `waitUntilReady` is the same
    wait with no launch in hand, and Stop's rewind relaunch goes through
    `launchAgent` too (it used to wait on `agentPid` alone, which the
    predecessor's unapplied pid satisfied). The agent writes `started` only
    once its socket listens, so the `hello` after it answers.
  - A wedged consumer ends the launch wait in seconds, not 60 s: the events
    watch notifies `onEventsAppended(id)` listeners before (and whatever)
    catch-up does; the wait gives each append a bounded catch-up
    (`catchUpWithin`, 10 s), and one that does not settle stops the wait —
    the `hello` then names `consumer-behind`. Push-only: no timer runs unless
    the agent writes.
  - Inspect (`inspectAgents`, every reconcile and the minute sweep): `hello`
    first, the rows after; a row whose `cursorSeq` is behind `hello.seq`
    gets `catchUpWithin(id, 5 s)` and a re-read, and one still behind is
    `{ kind: "unverified" }` — the reconciler then marks the conversation
    `statusUnverifiedSince` instead of planning from the stale projection.
    An agent that holds its socket but does not answer `hello` within 10 s
    (`AgentUnresponsiveError`) is `unverified` too — that conversation only,
    never a throw of the whole `list()` (2026-10-30: one agent starved by host
    duress made every sdk conversation unknown and filed a crash). A stretch
    of misses past 5 min (`unresponsive.ts`, in memory) is reported once as
    `sdk-agent-unresponsive`.
  - Catch-up (`consumer.ts`): each run is `runTracked("runtime-sdk:catch-up")`
    and watched by a one-shot deadline (`packages/deadline`, 30 s); past it,
    one `sdk-catch-up-overdue` report per run names the step it is parked in
    (`lease`, `report`, `effect:<kind>`, `write-projection`, `signal`). No
    cancellation — the run keeps the coalescer slot until it settles. An events
    file with no row is reported (`SdkEventsWithoutRow`); only "no row, no
    file" (create has not prepared it) is silent. `isOurs` caches only a yes:
    a cached no would skip a conversation forever.
  - **The boot catches each agent up once** (`boot-hold.ts`): while
    `startConsumer` runs, what a follow hears (its open's re-read, an append,
    a loss) only marks the agent, and the boot's `catch-up` step takes every
    marked or live agent; what is heard after the pass took an agent is
    caught up when the boot ends. The pass reads every row's stored position
    in one query and fully catches up (8 at a time) only an agent whose live
    events file moved past it (another inode, another size —
    `eventsMayHaveLinesPast`, one `stat`); an agent already current costs that
    stat, and only a running agent is asked `hello` for its open questions
    (13:19 UTC the same day: 53 full catch-ups found 1 event between them,
    415 ms). **The boot's per-agent awaits run together, not in series**: the
    follows' opens, the stats and the `hello`s are each one syscall or round
    trip, and onReady shares its event loop with every tab's restart replay
    (the gateway swaps the backend in at ready), so each serial await paid a
    loaded loop's turn — 13:27 UTC: 23 follow opens took 1,194 ms in series,
    23–30 ms on a quiet boot. Before, each follow the boot's
    scan opened started its own catch-ups at once, unbounded, and the pass
    then ran them all again (2026-11-26: `follow-scan` 494 ms of a 705 ms
    onReady). Each boot writes one line to the `runtime-sdk-consumer-boot`
    log (`boot-tally.ts`): follows opened and their time,
    catch-ups run, their summed and slowest time, bytes and events read, and
    any agent read from the start of its file family.
- **One writer per agent row** (`machine/internal/agent-row-lease.ts`). Every
  write of `conversations_ext_sdk_agent` — a catch-up's projection, a launch
  preparing the row (`prepareLaunchRow`), a relaunch naming its session
  (`recordLaunchSession`) — runs under the agent's lease (a keyed mutex), which
  holds the row as last written. A catch-up starts from the held row: a batch
  costs its one update, a batch with nothing new no query at all (before: a
  re-read per batch: 2,411 of the 4,534 acquires of 2,348
  catch-ups on main, 2026-11-06 — and a catch-up that read
  just ahead of a relaunch wrote the old `sessionId` back over it). Other
  reads take `currentAgentRow` (held, else read after the writes in flight).
  Only writers hold; a catch-up of an agent no longer followed releases it.
  Sound because one backend per DB serves the runtime and nothing else writes
  the table.
- **A batch that moved only the cursor is not written at once**
  (`lease.advance`, typed to the cursor and read position). The reducer says
  so (`cursorOnly`: no other projection field moved, no effect, gap,
  malformed line or stall). The move is held and written with the row's next
  write, by a one-shot flush within `CURSOR_FLUSH_MS` (10 s), or on release.
  A restart finding the stored cursor behind re-reads at most 10 s of such
  lines per agent — a no-op by construction. A batch that moves state is
  written at once. ~92% of batches are cursor-only (one UPDATE each before).
- **The per-batch checkpoint is out of the change feed; the stop is its own
  row** (`server/internal/tables.ts`, `rows.ts`). `conversations_ext_sdk_agent`
  (cursor, read position, the projection) moves on every batch an agent writes
  and is read only through the lease, so the server barrel excludes it from the
  feed (`ExcludeFromChangeFeed`). The fields a live surface reads — `stoppedAt`,
  `stopError`, `account` (the runtime-sdk.error-stopped collection, auto-resume)
  — live in `conversations_ext_sdk_agent_stop`, written in the SAME statement
  as the batch's checkpoint (`writeAtomically`) and only when one of them moved
  (`STOP_FIELDS`). Before: every batch was a feed change — trigger, changelog
  row, NOTIFY, routing pass reaching no reader (2026-11-08: ~6,500/h on main).
  The file watch and catch-up per append remain: each append is an event to
  apply.
- **A stop is a turn that ENDED on an API error** (`reducer.ts`). The CLI's
  synthetic assistant message with an `error` is held as the checkpoint's
  `turnError` and becomes the stop (`stoppedAt` / `stopError`) only at the
  turn's `result`; a reply or tool result after it clears it. The CLI writes
  the same notice for a request it gets past (`Your computer went to sleep
  mid-response`, stop reason `tool_use` — it then runs the tools or asks
  again), so recording it at the notice listed a working agent as stopped.
- **A turn lost with its process is a stop too** (`interrupted`,
  `core/error-stopped.ts`): the agent died mid-turn without writing `exited`
  (a crash, a reboot, a kill). Recorded by whichever sees it first — the
  reconciler's pass (`machine/internal/lost-turns.ts`, from `list()`: a row
  `working`, no stop, no pid file, after catching its file up) or the reducer
  at the next `started` over a `working` projection. So after a crash every
  cut-off conversation is in the Claude Code row's stopped list with Resume
  all, and its resume turn says the last tool call may not have finished. A
  stop lasts until a turn runs (`turn_started`); a process restart alone (a
  resume on open, an account move) keeps it.
- **The consumer signals the status reconciler only when the runtime's answer
  moves** (`machine/internal/runtime-info.ts`): `infoOf` is the one derivation
  of what `inspect` reports from a projection, and a batch signals only when
  `reportedStateChanged(before, after)` (any `RuntimeInfo` field, or the agent
  pid) — a turn starting or ending, background work, a new session, a start or
  exit. Assistant text and tool lines move the cursor only. What their effects
  move signals from its own store (turn-ledger's `onStatusEvidence`, the
  question relay's `requestStatusReconcile`). An inspect that answers
  `unverified` owes the agent's next batch a signal (`signalNextBatch`), so the
  mark clears when it catches up, not at the sweep. Before: one reconcile per
  batch, ~1/s per working agent, almost all no-op plans.
- **Every agent path is under the launching backend's namespace**
  (`machine/internal/paths.ts`, which reads `runtimeNamespace()` itself): a
  worktree's DB is a fork of main's, and with paths keyed by conversation id
  alone a worktree backend found main's agents answering and commanded them.
  Layout: `state/sdk-agents/<ns>/<id>/` (launch.json, events.jsonl, agent.log),
  `locks/sdk-agents/<ns>/<id>.pid`, `sockets/agents/<ns>/<id>.sock`.
- **The seq continues from the DB, not from the events file.** Every start
  writes the row's `cursorSeq` into launch.json as `seqFloor`
  (`startAgentProcess`, a per-start field like `claudeBin`), and the agent
  numbers its events past `max(seqFloor, the file's last seq)` — so a launch
  whose events file is gone cannot restart at seq 1 under the cursor, where
  the reducer would skip every line.
- **An agent directory lives as long as its attempt's workspace**
  (`machine/internal/agent-dirs-reclaim.ts`, wired in `agent-dirs-job.ts`). A
  reaper that deletes workspaces announces it (`Workspace.Reclaimed`,
  conversations/workspace); this plugin's handler removes those attempts'
  agent directories — their conversations' in this namespace, and the whole
  `<attemptId>/` namespace a worktree's own build launched agents under —
  skipping any whose agent runs (its pid file). The daily main-only
  `runtime-sdk.agent-dirs-reclaim` is the backstop with the same rule
  (workspace not on disk via `Workspace.pathFor`, agent not running), for
  reaps before the announcement or a handler that failed; input `{ dryRun:
  true }` only counts. What the DB cannot place (no conversation or attempt
  row, a namespace that is no attempt) is kept. Never by age: a held task's
  idle agent keeps its directory while its workspace does.
- `server/` — the `conversations_ext_sdk_agent` and `…_stop` side tables, the pure event
  reducer, the launch → options-file mapping.
- Conversations left on the retired tmux runtime were moved by the data
  migration `retire_tmux_rows` (`runtime='sdk'`; a live row hibernated, so its
  next Send resumes it from its transcript).

- `bin/agent.ts` — one detached agent process per conversation: the Agent SDK's
  `query()` in streaming-input mode, commands over its socket, every SDK
  message unchanged as a numbered line of its `events.jsonl`, its pid file, a
  readable log on stdout (`agent.log`, for debugging).
- **The pid file exists exactly while the agent is alive, and one agent runs per
  conversation.** The agent removes it only as it really exits (an `exit`
  listener, or its hard exit just before self-SIGKILL); the backend only after
  killing it. So "alive" is the pid file naming a live pid whose argv carries
  that pid file, never the agent's `exited` line, written before the exit. The
  exit always happens: `process.exit` returning, a 5 s watchdog, or a SIGTERM
  mid-exit run the hard exit, which samples the process (`/usr/bin/sample` →
  `exit-stall-*.txt`), writes `exit_stalled` (reported as
  `SdkAgentExitStalled`), then SIGKILLs the CLI (spawned by the agent via
  `spawnClaudeCodeProcess`, so it holds the handle) and itself. That hard exit
  is JavaScript, so it cannot end an exit that wedged the JavaScript thread —
  inside `process.exit`, after the `exit` listener removed the pid file, where
  no backend can see the agent any more (conv-1794147656-9o6et2, ten days).
  That is the **exit watchdog**'s (`bin/exit-watchdog.ts`): a bash helper
  started before the pid file is written, holding the read end of a FIFO only
  the agent writes. EOF (the agent died, however) → it exits; armed (one
  `writeSync` from `shutdown` and the `exit` listener, before the pid file
  goes) and still open after 30 s (a wake in between, per `kern.waketime`,
  restarts the grace — bash has no awake clock) → it samples the agent, appends
  `exit_stalled` (`trigger: "wedged"`) and SIGKILLs the agent's children and
  it. A child's `stdin.write` would not do: in an exit listener it is
  buffered and never sent. The backend's
  `stopAgent` waits for the process (pid-file watch), not the event, and a kill
  there (`SdkAgentKilled`) or a launch finding a live predecessor
  (`SdkAgentDuplicate`) is reported too. Why:
  [`research/2026-10-21-conversations-sdk-agent-exit-guarantee.md`](../../../../research/2026-10-21-conversations-sdk-agent-exit-guarantee.md).
- **No agent process outlives its pid file** (`machine/internal/orphan-agents.ts`,
  the hourly main-only `runtime-sdk.orphan-agents`). Every backend reaches an
  agent through its pid file, so a process the file no longer names (absent,
  or naming another pid) is invisible to all of them — it ran until reboot.
  That happened when the exit stalled after the `exit` listener removed the
  file and the hard exit never fired (2026-10-20; conv-1794147656-9o6et2 on
  2026-11-08, found alive ten days later with its Claude Code) — now the exit
  watchdog's to end; the sweep stays as the backstop for an agent started
  before it, or one whose watchdog died. The sweep
  finds agents by argv (`--pid-file <locks/sdk-agents>/<ns>/<id>.pid`, one
  `ps`), and SIGKILLs each one older than 10 min of AWAKE time
  (`readProcessAwakeAge`, sleep-clock — never `ps etime`, which made a start
  the machine slept through look hours old; ten times the launch's 60 s wait
  for `started`, so never a start in progress) that its pid file
  does not name, CLI first (`killAgentPid`), reported as `SdkAgentOrphaned`.
  The agent's directory goes with its workspace as usual.
- `core/protocol.ts` — the wire: commands, replies, event lines, `PROTOCOL_VERSION`.
  An addition an older peer can ignore does not bump the version (an agent
  refuses a `hello` of any other version, so a bump would cut the backend off
  from every running agent); the agent advertises it in `hello` instead.
- **Turn identity.** Every turn carries its turn-ledger row id: `sendTurn`
  sends `{ type: "turn", turnId, text }` and a launch writes `prompt:
  { turnId, text }` into launch.json; the agent echoes the id in the
  `turn_started` it writes when the SDK dequeues the turn, beside the user
  message's uuid (`promptUuid`, the transcript line's uuid) — the turn id's own
  uuid (`transcriptUuidOfTurn`), so a reader holding the id finds the line
  without waiting for the confirmation; a turn without an id gets a fresh one. The reducer turns
  it into a `prompt-submitted { turnId, promptUuid, at }` effect and the
  consumer calls turn-ledger's `confirmTurn` — no text matching; an id the
  ledger does not hold for this conversation is a `turn-unknown-id` report.
  Relaunches (Stop's rewind, an account switch) write `prompt: null`, so a
  confirmed launch prompt is never queued twice. **Temporary**: an agent
  started before turn ids (`hello.turnIds` / `started.turnIds` absent, the
  projection's `turnIds` false) put no id on its launch prompt; its id-less
  `turn_started` is confirmed by EQUAL text (`prompt-submitted-by-text` →
  `resolvePromptSubmit`, the oldest unsettled row whose typed text is the
  prompt). An id-less turn from an agent with `turnIds` is a
  `turn-without-id` report. The fallback, the `turnIds` column and
  launch.json's bare-string `prompt` reading go once no such agent runs (no
  live row with `turn_ids` false) — the last step of
  [`research/2026-10-25-conversations-turn-identity-and-fresh-projection.md`](../../../../research/2026-10-25-conversations-turn-identity-and-fresh-projection.md).
- **Stop answers a uuid, not text.** `stop` interrupts the running turn and,
  when it got no reply and the caller's `mayTakeBack` agrees (an app message
  stays, interrupted), relaunches on the session rewound to before it
  (`relaunchOptions`, a `rewind` session; a first turn has nothing to resume
  at, so its session starts over — below), answering `{ returnedPromptUuids }` — the
  sends of the transcript line holding the projection's `lastPromptUuid`.
  The conversations server returns the ledger rows confirmed as them and
  hands back the rows' own text; the agent's prompt text is never read back.
- **Stop empties the CLI's queue before it interrupts** (`withdrawQueued`,
  `bin/agent.ts`): the CLI starts the next queued turn in the same millisecond
  the running one ends, so asking afterwards is too late. Each queued message is
  cancelled by its uuid (`cancelAsyncMessage`: in the SDK's `Query`, missing from
  its types), and `false` means the CLI is taking it (or cancelled it itself, which its
  `cancelled` lifecycle says). Each cancelled turn is a
  `turn_unqueued` event, on disk before the command's reply; `stop` applies them as
  soon as it has that reply, so before any relaunch (conversations' `holdUnqueuedTurn`). The CLI silently skips a uuid it
  was already sent, so a withdrawn turn sent again to the same process gets a
  fresh one (measured 2026-12-23, SDK 0.3.354, against a fake API). The CLI gets
  3 s to answer for the whole queue (`bin/withdraw-queue.ts`), then the interrupt
  is sent regardless (its own reply is still waited for, within the socket's 10 s). A turn with no answer is
  a `turn_unanswered` event, failed with that reason and never resent. A plain
  `interrupt` (Send now) leaves the queue alone.
- **A launch's session is one `LaunchSession`** (`server/internal/launch-options.ts`:
  `new`, `fork`, `resume`, `rewind`, `start-over`), and `sessionFields` is the
  only place an intent's `resume` / `resumeAt` / `resumeDropsTurn` / `fork` /
  `sessionId` are spelled. Only `new` (a conversation's first start) and `fork`
  (a new conversation) mint an id; a relaunch (`relaunchOptions`) takes a
  `RelaunchSession`, which has no spelling for one. Every fresh start of an
  existing conversation is a `start-over` under its OWN session id, its
  transcript off disk first (`machine/internal/start-over.ts`: set aside into
  the agent dir by a Stop taking back the session's first turn, before the
  agent stops — that move is the drop, so nothing is owed, and the copy is the
  record a later start reads to start over too; moved by a rewind to the first message; or never written, a resume
  of an unwritten fresh start). A new id would leave the row on the old session
  until the new one wrote a line, and a resume before that brought the
  taken-back turn back (rewind: conv-1797608609-5afjap; Stop:
  task-1797609981).
- **A Stop whose relaunch fails still ends the turn in a defined state**
  (`launchRewound`, `machine/internal/pending-rewind.ts`). The drop is written
  as the agent's pending rewind (`pending-rewind.json`, beside launch.json)
  before the relaunch and cleared by the start that settles it. When the
  rewound start fails (Claude Code refusing the drop — `Resume rejected by
  --resume-drops-turn:`, deterministic — or anything else), the session is
  resumed plainly, as the SDK asks:
  - it starts: the turn is KEPT in the session (no text handed back, so
    nothing is sent twice), the debt cleared, the failure reported with the
    CLI's words;
  - nothing starts: the turn is RETURNED (its text back in the draft) and the
    drop stays owed — the next `create` resuming that session applies it
    (`SdkStopRelaunchFailed`), the same way, so the user's next message never
    runs on top of the prompt they took back.
  Either way `stop` resolves with `relaunchFailure` (never a bare 500), which
  the Stop endpoint carries to the composer's error toast.
  conv-1795608764-h27peb (2026-11-25): the relaunch died, Stop answered 500,
  the row stayed `accepted` and the next message resumed with the prompt in.
- **The rewind resumes at the prompt's parent in the transcript**
  (`machine/internal/rewind-anchor.ts`): `resumeSessionAt` is the entry the
  dropped prompt's `parentUuid` names in the session file — the kept turn's
  last chain entry, as the SDK asks beside `resumeDropsTurn` — never the last
  assistant message the agent relayed: the CLI writes entries the agent never
  relays (an agent shut down mid-stream), and refuses a resume that would drop
  them, so the relaunch dies at initialize.
- **The context window is pushed, never asked.** The agent measures it
  itself (`getContextUsage`, summary detail) once its CLI is ready and after
  every `result` (a compaction ends a turn too), one measure at a time, and
  writes a `context_usage` line (`context_usage_failed` when the measure
  threw). The reducer keeps a batch's latest as a `context-measured` effect,
  which the consumer records with conversations/context-usage's
  `recordContextUsage`; a
  failure is reported (`SdkContextUsageFailed`), a reading that does not parse
  is a malformed event. `conversations.context-usage` reads that row — no
  loader waits on the agent. Why: 2026-11-04, a host under duress starved an
  agent past the 10 s socket bound, and the read that asked it (`hello` +
  `contextUsage`, once a second per open tab) failed as a loader crash every
  time. An agent started before it measured itself reports nothing until its
  next start (the ring says "No reading yet").
- **The context nudge** (`core/context-nudge.ts`, `bin/agent.ts`): once the
  main thread's context passes `firstAt` tokens (default 500k), and again
  every `every` tokens past it (default 100k) — `contextNudgeConfig`,
  Settings → Config, read into launch.json's `contextNudge` at every process
  start — the agent's in-process `PostToolUse` hook (an SDK callback, no
  spawn) adds a note to the next tool result: "Your context is XX / YY …
  when you finish the step you are on, call `compact_context`". So the
  compaction lands at a break between steps, not mid-step like Claude's
  automatic one. The size is the last main-thread assistant message's input
  tokens (fresh at every API call — the `context_usage` measure moves only
  at turn end); the window is that measure's `rawMaxTokens`. One nudge per
  threshold crossed; a compaction lowers the mark silently, so the sequence
  starts over. Subagents' tool calls are never nudged. In memory: a
  restarted agent still past a threshold is nudged once more.
- `core/partial.ts` — token streaming: the agent folds the SDK's
  `stream_event`s (`includePartialMessages`) into frames — never written to
  `events.jsonl` — and streams them on `subscribe` connections; the backend
  folds the same frames into the `conversations.partial-message` value.
  Design: [`research/2026-10-20-conversations-token-streaming.md`](../../../../research/2026-10-20-conversations-token-streaming.md);
  every block (thinking, text, tool input) since
  [`research/2026-10-21-conversations-stream-every-block.md`](../../../../research/2026-10-21-conversations-stream-every-block.md).
- `web/` — the health report's Claude Code row: Claude Code (its own verdict,
  with the in-app sign-in from `infra/claude-cli/sign-in` — the row's Sign in
  remedy, the run's panel heading the detail, "Signing in…" while it runs —
  except that the computer signed out is not critical while an added account
  is active: agents launch on its own credential, so the row stays ok and its
  summary says the computer's own login is signed out),
  and the agents running here and elsewhere
  (each other worktree as its task's chip, in the expanded detail) and on
  which Claude account (every worktree's, by account name), the
  active Claude account's usage limits as meters, named by the account
  (glance: the week collapsed, the session too expanded; the row is
  `attention` while its limit is reached), the conversations an API error
  stopped (Resume all), and **Manage accounts** — which opens the agent
  manager and its account menu. The row lists no accounts itself.
- The account menu lives in the agent manager's sidebar foot
  (`components/claude-account-foot.tsx`, a `Shell.Sidebar` item placed last
  in `config/shell/sidebar.jsonc`, under the filling conversation list): the
  active account with its weekly quota — or, for an API-key account, what
  equin's agents spent on it today and this UTC month
  (`components/account-spend-glance.tsx`, conversations/usage's
  `account-spend`); open, its session and week meters,
  then the account picker (`components/claude-accounts.tsx`: every account
  with its weekly room — the computer's own login, the only plan account, and
  the API keys added —, Add an API key, remove / switch,
  auto-resume, and a limit banner when the active account is limited — its
  "Continue on …" switch shown to a developer only, `ForAudience`). Its open state is page-wide (`internal/account-menu.ts`) so
  the health row can open it.
- Claude accounts (`infra/claude-cli/accounts` owns the list and the tokens):
  `machine/internal/agent-process.ts` picks the launch account at every agent
  process start (`nextLaunchAccount`: always the active one — nothing moves
  an agent to another account because a limit was reached; see
  `infra/claude-cli/accounts`) and passes
  `--account <id>`; `bin/agent.ts` fetches that account's token from the
  secrets store itself and gives it to Claude Code only, as
  `CLAUDE_CODE_OAUTH_TOKEN` in the SDK's `env`. A running agent keeps its
  account until its process restarts — so a turn to an idle agent (no turn,
  no background task in flight) running on another account than a launch
  picks now restarts it on its session's end first (`moveToNextLaunch`):
  after a switch, the user's next message goes through on the new account,
  never answered by the old one's limit notice. Which account a running agent is on is
  read from its pid file (`runningAgentAccount`), never from the stop row's
  `account` copy, which can be stale.
- Model: `conversations.model` is what every agent start runs on. Switching it
  (the header's model chip) writes the row only; the same `moveToNextLaunch`
  restarts an idle agent on it at its next turn, and a hibernated or closed one
  resumes on it. An agent mid-turn, or with background tasks in flight, stays
  on the model it was started with until the first turn after they end.
- Granted folders (`launcher/granted-folders`, the `folder.write` permission):
  read at every agent start into its write list, and kept in launch.json's
  `grantedFolders`. Claude Code reads the list once, so `moveToNextLaunch` also
  restarts an idle agent whose folders changed (granted, removed, expired). One
  that asked for a folder it does not have yet, or on which the user closed one
  (Close now), is restarted even with background tasks in flight, and the turn
  says so. A turn
  already running keeps the list it started with.
- Usage limits: every agent turn's `rate_limit_event` carries
  `rate_limit_info.unifiedWindows` (`five_hour`, `seven_day`: utilization and
  reset) — not in the SDK's types, so `core/claude-usage.ts` parses it. The
  agent overwrites its account's machine-wide file
  (`state/claude-usage/<accountId>.json`, `--usage-file`, the system account's
  per login — below; the limits are the
  account's), which `machine/` watches and serves, every account's at once, as
  `runtime-sdk.claude-usage`. `core/usage-limits.ts` reads a report against
  now (limit reached, weekly room, the roomiest account). A window reset since
  the last report shows as such, never as empty.
- **The system account's readings are kept per login, by file name.**
  "This computer" is whatever claude.ai login the computer's Claude Code has
  now, so one shared file can hold another login's limits after a sign-in
  elsewhere (2026-11-30: a spent login's 100% held "Resume all" disabled after
  the user signed in to one with room). Every writer names the file by the
  login it read (`claudeUsageFileName`: `system@<login>.json`; `readSystemLogin`,
  `~/.claude.json`'s `oauthAccount.accountUuid`): the agent's `--usage-file`
  chosen at its start (none while the computer is signed out), the on-demand
  read before its session. The served value — and the limit hold and
  auto-resume, which read the same loader — reads only the current login's
  file (`usageAccountOfFileName`); another login's, or the unkeyed
  `system.json` agents started before wrote, is no reading (unknown, never a
  reached limit). A name, not a stamp inside one shared file: with the stamp,
  agents started before it kept rewriting the file unstamped, and the sidebar
  foot flickered between the quota and "No usage reading yet" (2026-12-01).
  The value is re-read after every Claude Code probe, and a login that
  becomes another one is itself probed (claude-cli/availability's
  system-login watch), wherever the sign-in happened: the served value, the
  quota watch and the on-probe usage read all follow the new login at once.
  Until 2026-12-21 they waited for a probe that a `ready` → `ready` swap never
  asked for, so the previous login's reached limit held "Resume all" until an
  agent started under the new login wrote a reading.
- **Work held at a usage limit wakes when quota is back**
  (`machine/internal/limit-hold.ts`, `quota-watch.ts`). `heldAtClaudeLimit`
  waits (`ctx.waitFor`) on `claude.quota-available` (server barrel), bounded
  by the limit's reset; its recheck reads the same account whose limit
  decided the wait (the call's own, after a hit — else a fresh limit reads as
  room and the call loops into it). The quota watch judges the active
  account's `limitReached` on every usage-file write, Claude Code probe and
  accounts-file rewrite, and fires when it reads room after a reached limit
  (and once at boot). Auto-resume runs on it too. A lift no reading sees
  waits to the reset: reading usage on a timer would be polling. A fixed
  sleep to the reset kept every held job asleep 9 h after quota came back
  (2026-12-03). The browser reads the same state as `useClaudeQuota()`: a
  surface showing held work says "waiting for quota".
- **Every watchdog here counts awake time** (`packages/sleep-clock` § Judging
  an age): socket replies, the stop's exit wait, the disclaim install wait,
  the agent's 5 s hard exit (`armAwakeDeadline`), the unresponsive stretch and
  the catch-up overdue report (`awakeClock`). A bare `setTimeout` as a bound
  fires at the wake as if the nap were a hang.
- Usage limits on demand (`machine/internal/usage-probe.ts`): an SDK session
  that sends no prompt asks Claude Code its `get_usage` control request (what
  `/usage` shows — no model call, ~1 s) under the account's sign-in, and writes
  the same file (`writeClaudeUsageFile`, beside the reader).
  Triggered by `POST /api/claude-usage/refresh` (the account picker, after
  adding or picking an account) and by every fresh Claude Code probe (Check
  again, a launch's re-check) for the active account — signing in as someone
  else changes the system account's limits and announces nothing
  else. A reply without plan limits (an API key, a token without the profile
  scope) is `unavailable`, shown as such, never written. The SDK method is
  experimental (`usage_EXPERIMENTAL_…`): an SDK bump that renames it fails
  tsc. Design: [`research/2026-10-22-conversations-claude-usage-on-demand.md`](../../../../research/2026-10-22-conversations-claude-usage-on-demand.md).

- Which Claude Code: the build the Agent SDK ships (`bundledClaudeBin()`,
  `infra/claude-cli/sdk`), resolved by `startAgentProcess` at every start —
  `claudeBin` in launch.json is never carried over, so a relaunch from an
  options file written for the computer's own `claude` moves onto it. The
  computer's install is never run.
- macOS permission prompts and the Activity Monitor name
  (`machine/internal/named-launcher.ts`): each start copies the disclaim-exec
  helper (packages/spawn-disclaim, 35 KB) to
  `<agent dir>/bin/equin · <conv-id> · <title>` (`namedLauncher` in
  launch.json) and the agent spawns
  `disclaim-exec <that copy> --exec-named <claude> …`. The disclaim makes the
  copy the responsible process; the copy names the process after its own file
  and becomes the one bundled claude (same pid). So a prompt says which agent
  asks, TCC keys the grants by the copy's path (each conversation's are its
  own), and Activity Monitor lists the conversation; `ps` shows the name as
  argv[0], `top` says `claude`. The name is chosen at the conversation's
  first start and kept across relaunches (read back from the previous
  launch.json).
- **A name that did not take is reported, never a reason not to start.** The
  launcher can only print a `disclaim-exec: display name not set (…)` line
  (agent.log) before it becomes claude, so once the CLI is `ready` the agent
  reads the registry back itself (`bin/display-name.ts`: `lsappinfo find
  pid=` + `info -only name`, ~20 ms, never awaited by the start) — one check
  for a call that failed and one that "succeeded" while the name did not
  stick. A mismatch is a `display_name_unset` line, reported by the consumer
  as `sdk-agent-display-name`, fingerprinted by its cause (unregistered /
  unnamed / other-name / unreadable), so a macOS update that breaks every
  agent's name is one row, not one per agent.
  `info -only name` prints the name as a `"LSDisplayName"="…"` line up to
  macOS 26 and as the record header `"…" ASN:…:` on macOS 27
  (`parseDisplayName` reads both); output in neither shape is `unreadable`
  with its first line, never `unnamed` — the macOS 27 header misread as
  unnamed reported every named agent (report-1796299086-cl809s).
- **No per-conversation copy of claude** (until 2026-11-25 the named file was
  an APFS clone of claude itself). macOS scans a new executable file on its
  first exec, for a time that grows with the file: 3.3 s for the 344 MB
  claude at every new conversation's first start and again after every
  Claude Code upgrade (which a `warm-claude-clones` job pre-paid for
  hibernated conversations), ~0.15 s for the launcher. Measured 2026-11-24
  with the real claude: tccd logs `responsible_path` = the launcher and
  `binary_path` = claude, and prompts for the launcher's path; the
  LaunchServices display name set before the exec stays the pid's. The
  bundled claude is scanned once per install, in the build
  (claude-cli/sdk's `scanBundledClaudeNow`).
- **The launcher outlives its process** (`<agent dir>/bin/`), so a later
  start finds it current and already scanned (`cloneNamedBinary`). The daily
  `runtime-sdk.agent-dirs-reclaim` removes what is not a current copy of the
  helper (`pruneStaleClones`, never a running agent's): a launcher a helper
  rebuild replaced, and the claude clones older starts left. The whole folder
  goes with the workspace.
- **The launcher is ad-hoc signed**, so TCC ties a grant to its exact bytes:
  a rebuilt helper (its C source or the compiler changed) makes every
  conversation ask again, as did the move from claude clones to launchers.
  A Claude Code upgrade no longer touches the identity.
- **The agent's bun is shared**: `equin · agent`, one clone per machine and Bun
  version (packages/process-name `cloneSharedBun`, beside the CLI verbs), so a
  new conversation's first start no longer scans a fresh bun (~1.7 s). The
  same daily reclaim removes the shared clone of a Bun version that is no
  longer this backend's (`pruneStaleSharedBuns`) unless a running agent's
  launch.json names it, and the per-conversation bun clones older starts left
  in `bin/`.

- **A sandboxed session's commands** (launch settings with `sandbox.enabled`)
  get no shell prefix (`taskpolicy -b` is a `setpriority`, which Claude
  Code's sandbox refuses), and two variables in their place, set on the CLI:
  `EQUIN_NO_SPAWN_PRIORITY=1`, so repo code they run (`infra/spawn`) does not
  demote its own children either, and `EQUIN_BOOT_SESSION`, the boot id the
  agent read unsandboxed (packages/sleep-clock cannot read it inside).
  Measured 2026-12-20 with `./equin build` and `./equin test` run inside the
  sandbox (task-1797771379-mliv6b).

- **The Agent Bash sandbox is decided at every start** (`bashSandboxOf`,
  `machine/internal/agent-process.ts`): when the switch
  (`infra/launcher/agent-sandbox`, this backend's setting) is on, the launch's
  workspace lets it decide (`bashSandboxBySwitch`: a worktree, a registered
  repository — launch.json's `bashSandboxWorkspace` keeps whether push runs
  outside and the repository's declared folders) and the launch
  carries no `sandbox` of its own, launch.json gets `bashSandbox` — the CLI's
  `sandbox` settings built from the write list the session's environment
  delivers (decoded back from `EQUIN_WRITE_PLACES`: the value the Write/Edit
  guard reads), and the scratch, output and home folders. A per-start field,
  never carried over: the switch off unsandboxes an agent at its next start
  (a running CLI never re-reads its launch's settings; the user's own settings file it does, see agent-sandbox). On another system than macOS
  it does not apply. `bin/agent.ts` merges it into the
  settings and adds one in-process hook on `PostToolUse` and
  `PostToolUseFailure` (a refused write shows only the tool's "Operation not
  permitted"; a call like `mkdir ~/x; echo ok` succeeds, so both are read):
  on refusal words, what the kernel denied during the call decides whether
  it was one (`bin/sandbox-denials.ts`), a printed log being none;
  the agent gets where the file should go (`sandboxRefusalHint`), and a
  `sandbox_refused` line (at most 50 per process) the consumer records as an
  `agent-sandbox-refusal` report, one row per cause; a limit no setting opens
  (`ps`, a signal, a priority) gets the note only. Not seen: a
  refusal whose output the command discarded.

Gotchas the spike hit:

- The socket cannot sit next to `events.jsonl`: a kqueue watch of that
  directory opens every entry, and `open(2)` on a socket fails (EOPNOTSUPP).
- `fs.watch` under bun never reports appends; watch with the file-watcher
  engine (`writesWhileOpen`).
- `canUseTool` must stay set: the SDK warns it is shadowed under
  `bypassPermissions`, but it still fires for AskUserQuestion — and without
  it the CLI removes AskUserQuestion from the tool set.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The health report's Claude Code row: Claude Code itself (critical while the computer is signed out, with the in-app Sign in — claude-cli/sign-in, 'Signing in…' while it runs — and Check again), the agent processes running — here, and in every other worktree (each as its task's chip) — the active Claude account's usage limits as meters (named by the account; the week collapsed, the session too expanded; attention while its limit is reached), the conversations an API error stopped (Resume all), and Manage accounts. The agent manager's sidebar foot: the Claude account new agents launch on with its weekly quota, opening the account menu (its session and week meters; each account's weekly room — the computer's own login, the only plan account, and the API keys added — add an API key / remove / switch, auto-resume when a limit resets, and — for a developer only — Continue on another account when the active one is limited). In the narrow sidebar's icon rail the foot is the account's avatar (the same menu) with its week as a ring above it. The sdk runtime's portable half: the conversations_ext_sdk_agent side table (each agent's event cursor and the projection of its events — session id, busy/idle, the open question, the last turn and whether it was answered — out of the change feed, being the consumer's per-batch checkpoint) and the conversations_ext_sdk_agent_stop side table (the part a live surface reads: the API-error stop and the account, written only when it changes), the pure event reducer, and the mapping of a launch onto the agent's options file; the runtime-sdk.error-stopped collection (active conversations whose agent's turn an API error stopped — a usage limit, a server error, a lost connection — with the CLI's kind of failure); the auto-resume setting (Resume agents when their usage limit resets); the context-nudge thresholds (when an agent is asked to compact at its next clean break); the claude.quota-available trigger event (the active Claude account has room again — what work held at a usage limit waits on).
- Web:
  - Contributes:
    - `HealthReport.Row` "Claude Code" → `ClaudeCodeRowDetail`
    - `Shell.Sidebar` "Claude account" → `ClaudeAccountFoot`
    - `ConfigV2.WebRegister` "runtime-sdk-auto-resume"
    - `ConfigV2.WebRegister` "runtime-sdk-context-nudge"
  - Uses: 67 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/css/ui-kit` ×8
    - `network/live/live-state` ×5
    - `infra/claude-cli/availability` ×4
    - `infra/endpoints` ×4
    - `primitives/css/meter` ×4
    - `primitives/setup-steps` ×4
    - `config_v2` ×3
    - `infra/claude-cli/sign-in` ×3
    - `primitives/data-view` ×3
    - `shell/health-report` ×3
    - `apps-core/tabs` ×2
    - `network/live` ×2
    - `primitives/avatar` ×2
    - `primitives/css/control-panel` ×2
    - `primitives/css/rigid` ×2
    - `audience/developer-mark.ForAudience`
    - `conversations/conversation-view.conversationPane`
    - `fields/date/format.useDateFormatter`
    - `primitives/css/center.Center`
    - `primitives/css/clip.Clip`
    - `primitives/css/fill.Fill`
    - `primitives/css/line.Line`
    - `primitives/css/spacing.Stack`
    - `primitives/css/text.Text`
    - `primitives/icon-button.IconButton`
    - `primitives/loading.Loading`
    - `primitives/pane.useOpenPane`
    - `primitives/relative-time.useNow`
    - `primitives/text-editor/inline-chip.renderInlineChip`
    - `shell.Shell`
    - `ui/icons.Icon`
  - Exports (types): `ClaudeQuota`
  - Exports (values): `useClaudeQuota`
- Server:
  - Contributes:
    - `resource.declare` "runtime-sdk.agent-processes"
    - `resource.declare` "runtime-sdk.claude-usage"
    - `resource.declare` "runtime-sdk.error-stopped"
    - `resource.declare` "runtime-sdk.error-stopped:groups"
    - `resource.declare` "runtime-sdk.error-stopped:rows"
    - `change-feed-exclusion` "conversations_ext_sdk_agent"
    - `ConfigV2.Register` "runtime-sdk-auto-resume"
    - `ConfigV2.Register` "runtime-sdk-context-nudge"
    - `trigger` "runtime-sdk.attempt-ended"
    - `trigger` "runtime-sdk.auto-resume"
    - `Workspace.Reclaimed` "runtime-sdk.agent-dirs"
    - `conversations.stop-waiver` "background-work"
    - `report-kind` "agent-sandbox-refusal"
    - `report-kind` "sdk-agent-display-name"
    - `report-kind` "sdk-agent-unresponsive"
    - `report-kind` "sdk-catch-up-overdue"
    - `report-kind` "sdk-consumer-stalled"
    - `report-kind` "turn-unknown-id"
    - `report-kind` "turn-without-id"
  - Uses:
    - `config_v2.ConfigV2`
    - `conversations/agent-launch.agentLaunchPolicy`
    - `conversations/agent-launch.LAUNCH_CLI_SETTINGS`
    - `conversations/agent-launch.mergeLaunchSettings`
    - `database.db`
    - `database.writeAtomically`
    - `infra/entity-extensions.defineExtension`
    - `infra/events.defineTriggerEvent`
    - `network/live.serveCollection`
    - `network/live.ServeCollectionOptions`
    - `network/live/change-feed.ExcludeFromChangeFeed`
    - `tasks/tasks-core._attempts`
    - `tasks/tasks-core._conversations`
    - `tasks/tasks-core._tasks`
  - DB schema:
    - `plugins/conversations/plugins/runtime-sdk/server/internal/tables-quota-event.ts`
    - `plugins/conversations/plugins/runtime-sdk/server/internal/tables.ts`
  - Entity extension of:
    - `tasks/tasks-core` (table `conversations_ext_sdk_agent`)
    - `tasks/tasks-core` (table `conversations_ext_sdk_agent_stop`)
  - Exports (types): `ClaudeQuotaAvailablePayload`
  - Exports (values): `claudeQuotaAvailable`
  - Register: `defineTriggerEvent('claude.quota-available')`
  - Resources:
    - `runtime-sdk.agent-processes` (push, notified, whole: one entry per namespace on this machine with a live agent — at most its worktrees, whole: one entry per Claude account on this machine — a handful)
    - `runtime-sdk.claude-usage` (push, notified, whole: one entry per Claude account signed in on this machine — a handful)
    - `runtime-sdk.error-stopped` (keyed, window)
    - `runtime-sdk.error-stopped:groups` (push)
    - `runtime-sdk.error-stopped:rows` (keyed, point)
- Machine:
  - Uses:
    - `conversations/compaction-context.compactionHookEntry`
    - `conversations/question-relay.holdQuestion`
    - `conversations/question-relay.retireQuestion`
    - `conversations/stop-gate.stopGateHookEntry`
    - `infra/claude-cli/accounts.readClaudeAccounts`
    - `infra/claude-cli/accounts.readSystemLogin`
    - `infra/claude-cli/accounts.watchClaudeAccounts`
    - `infra/claude-cli/sdk.bundledClaudeBin`
    - `infra/endpoints.implementMachine`
    - `infra/launcher/agent-output/resolve.agentOutputDir`
    - `infra/launcher/granted-folders.folderGrantsPlaces`
    - `infra/launcher/granted-folders.foldersClosedOn`
    - `infra/launcher/granted-folders.grantedFoldersOf`
    - `network/live.serveValue`
    - `packages/process-name.cloneNamedBinary`
    - `packages/process-name.cloneSharedBun`
    - `packages/process-name.isCurrentCloneOf`
    - `packages/process-name.RUNNING_BUN`
    - `packages/process-name.sharedBunDir`
    - `packages/process-name.sharedBunsNamed`
  - Exports (types): `ClaudeCallHold`
  - Exports (values): `heldAtClaudeLimit`
  - Register:
    - `defineFileWatcher('runtime-sdk.events')`
    - `defineDaemon('runtime-sdk.agent')`
    - `defineJob('runtime-sdk.attempt-ended')`
    - `defineJob('runtime-sdk.auto-resume')`
    - `defineJob('runtime-sdk.agent-dirs-reclaim')`
    - `defineJob('runtime-sdk.orphan-agents')`
  - Routes:
    - `POST /api/claude-usage/refresh`
    - `POST /api/runtime-sdk/resume-stopped`
- Core:
  - Uses:
    - `config_v2.defineConfig`
    - `fields.nullable`
    - `fields/bool/config.boolField`
    - `fields/date/config.dateField`
    - `fields/int/config.intField`
    - `fields/text/config.textField`
    - `infra/claude-cli/accounts.SYSTEM_ACCOUNT_ID`
    - `infra/endpoints.defineEndpoint`
    - `network/live.liveCollection`
    - `network/live.LiveRowsCollection`
    - `network/live.liveValue`
    - `packages/list-bound.wholeList`
    - `packages/list-bound.wholeRecord`
    - `packages/sleep-clock/stamp/schema.SleepStampSchema`
    - `tasks/tasks-core.conversationsEntityRef`
  - Exports (types):
    - `AgentAnswer`
    - `AgentCommand`
    - `AgentEvent`
    - `AgentLaunchIntent`
    - `AgentLaunchOptions`
    - `AgentLaunchPrompt`
    - `AgentLifecycle`
    - `AgentProcesses`
    - `AutoResumePlan`
    - `ClaudeUsage`
    - `ClaudeUsageRead`
    - `ClaudeUsageRefresh`
    - `ClaudeUsageWindow`
    - `CommandReply`
    - `ContextNudgeThresholds`
    - `DisplayNameUnset`
    - `ErrorStoppedConversation`
    - `HelloReply`
    - `LaunchCandidate`
    - `OpenRequest`
    - `PartialFrame`
    - `PartialMessage`
    - `ResumeStoppedResult`
    - `SandboxRefused`
    - `UsageLevel`
    - `UsageWindowId`
    - `UsageWindowView`
    - `WeekRoom`
  - Exports (values):
    - `AGENT_EVENTS_FILE`
    - `AGENT_OPTIONS_FILE`
    - `AgentAnswerSchema`
    - `AgentCommandSchema`
    - `AgentEventSchema`
    - `AgentLaunchOptionsSchema`
    - `AgentLifecycleSchema`
    - `agentPidFileAccount`
    - `agentPidFileText`
    - `AgentProcessesSchema`
    - `API_ERROR`
    - `applyPartialFrame`
    - `AUTH_FAILED_ERROR`
    - `AUTO_RESUME_MARGIN_MS`
    - `AUTO_RESUME_RETRY_MS`
    - `autoResumeConfig`
    - `claudeUsage`
    - `claudeUsageFileName`
    - `claudeUsageOf`
    - `claudeUsageOfReply`
    - `ClaudeUsageReadSchema`
    - `ClaudeUsageRefreshSchema`
    - `ClaudeUsageSchema`
    - `CommandReplySchema`
    - `contextNudgeConfig`
    - `contextNudgeText`
    - `ContextNudgeThresholdsSchema`
    - `DismissReplySchema`
    - `errorStoppedConversations`
    - `HelloReplySchema`
    - `INTERRUPTED_ERROR`
    - `limitReached`
    - `mainThreadContextTokens`
    - `nextNudge`
    - `nudgeBucket`
    - `OpenRequestSchema`
    - `partialFrameOf`
    - `PartialFrameSchema`
    - `PartialStreamLineSchema`
    - `planAutoResume`
    - `PROTOCOL_VERSION`
    - `refreshClaudeUsage`
    - `resumeStoppedConversations`
    - `ResumeStoppedResultSchema`
    - `resumeTurnText`
    - `roomiestAccount`
    - `sdkAgentProcesses`
    - `stopErrorLabel`
    - `SubscribeReplySchema`
    - `TurnReplySchema`
    - `USAGE_LIMIT_ERROR`
    - `usageAccountOfFileName`
    - `usageLevel`
    - `viewUsageWindow`
    - `weekRoom`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --destructive`
    - `ui/tokens/color-palette --faint-foreground`
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --warning`
    - `ui/tokens/density --space-sm`
    - `ui/tokens/density --space-smd`
    - `ui/tokens/density --space-xs`
    - `ui/tokens/density --space-xsm`
    - `ui/tokens/font-family --font-mono`
    - `ui/tokens/shape --radius`
    - `ui/tokens/shape --spacing`
    - `ui/tokens/sidebar-metrics --sidebar-icon-size`
  - Imported by:
    - `apps/events/sources/url-extract`
    - `apps/mail/facts`
    - `apps/mail/sorting`
    - `apps/pages/auto-icon`
    - `apps/places/places-core`
    - `conversations/conversation-view/jsonl-viewer/api-error`
    - `infra/paths/root-migration`
    - `tasks/background-supervisors`
    - `tasks/background-supervisors/spend`
    - `tasks/task-title`
- Exemptions:
  - Exempts itself from:
    - `ids:pk-declared` — `server/internal/tables-quota-event.ts` (debt)
    - `react-compiler:no-silent-skips` — `web/components/claude-accounts.tsx` (debt)

<!-- AUTOGENERATED:END -->
