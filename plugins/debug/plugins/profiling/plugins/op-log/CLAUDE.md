# op-log

The **one** durable record for every op that competes for a host resource —
`build`, `push`, `check`, `test`, `e2e`. One record type, one writer, one
reader, one orphan reconciler.

See [`research/2026-07-17-global-op-log-unified-wait-profiling.md`](../../../../../../research/2026-07-17-global-op-log-unified-wait-profiling.md).

## Why it exists

Three ops each hand-rolled their own lifecycle logging (and `check` had none at
all — a standalone `./equin check` takes a host CPU grant, making every
other agent's build queue, while appearing nowhere). The duplication had already
drifted: `PushContentionRecord` existed in **three** independent copies, one of
which had silently lost `opSlug` and the in-flight synth. Adding `check` as a
fourth parallel mechanism would have meant a third orphan reconciler and a fourth
record type. The abstraction was missing.

## `waits` is a list, and that is the whole point

An op genuinely blocks on several distinct resources **in sequence** — a build
waits on the build lock, then the duress gate, then the host CPU grant, and can
re-do the last two N times across requeue cycles. A scalar `waitMs` is what made
a build stall unattributable: a build that queued 5 min and worked 1 min rendered
identically to one that worked 6.

`OpWait.startMs` is relative to the op's `requestedAt`, **not** to the previous
wait: waits are interleaved with real work (a build does migrations and codegen
between releasing the build lock and queueing for the grant), so segments are
painted at their true offsets inside the op's span, never packed head-to-tail.

`waitMs` survives as a **derived** read-model field (`sum(waits)`) so the stats
panes keep working.

## Waits record themselves

A caller of a lock or a slot wires nothing. The primitive says that it makes its
caller wait (`packages/wait-record` `askWait`), and `createOpProfiler` records it
while its op runs, from this process or from one it started:

- A wait with a `WaitKind` (`waitKindOf` in `cli/internal/profiler.ts`) gets
  `wait-start` / `wait-end`. One got at once is a lone `wait-end`.
- Any other, and one that starts while another is open, is a step named
  `waiting/<what>` once it has lasted 1 s. No phase lists that group.
  It overlaps the step whose work waited: a sum over steps skips it
  (`isDetailStep`).
- **Never add a `WaitKind` for one.** Checkouts on older code read this file and
  index their own `WAIT_KINDS` by it: they would break. A step name is free.
- A `test` op's own grant units are left out: its runner queues every file.

`waitStart` / `waitEnd` / `waitPromoted` stay for a synthetic op in a test or
script.

## Who started an op, and what it is part of

Three optional identity fields, on `requested` and the terminal, written only
when there is something to say (an older line has none; the fold reads `null`):

- `startedBy`: `agent` / `user` / `equin`, told through one env entry
  (`packages/started-by`). Read it through `opOwner(identity)`: an op run in a
  conversation is its agent's, whatever it inherited. `null` is not known (a
  command typed in a terminal), never a guess.
- `parentId`: the job run or operation it is part of. A build started by its job
  has the job run's id, so it has no parent.
- `subject`: what it runs, an `e2e` or `script` op's path or a project's command.

It is not `opportunistic`, which says an op yields: most of equin's own do not.

## The event stream (v2) and the one reducer

Since 2026-09-29 the writer emits **change-only events**, one line per state
change — see
[`research/2026-09-29-global-unified-op-status.md`](../../../../../../research/2026-09-29-global-unified-op-status.md):

| event | written when | carries |
|---|---|---|
| `requested` | once, before the first wait | full identity + `pid` |
| `wait-start` | a wait opens | `wait`, `reason` (e.g. the duress trip cause), `cycle` |
| `wait-end` | a wait closes | `startMs`, `durationMs`, `result` (`acquired` / `cleared` / `aborted`; `fail-open` only in ops recorded before the duress gate), and `reason` + `cycle` again so it is self-contained (a fast-path grant emits one with no `wait-start`) |
| `requeue` | a build admitted beside others released its grant (and the duress gate) because duress tripped while it queued, to run alone | the new `cycle` |
| `granted` | the op stops queuing for its ENTRY ticket | — |
| `step-start` | a step opens | `step` (its id in the op), `name`, `atMs` |
| `step-end` | a step closes, or one is recorded after the fact (then with no `step-start`) | `step` and the whole `OpStep` |
| `count` | the counted work under way advances, at most every 5 s | `done`, `total`; a `total` of 0 says nothing is counted any more |
| `completed` | terminal, `by: "self"` or `"reconciler"` | a **self-contained summary**: identity, times, every wait, outcome, steps |

Every event carries a per-op `seq`, the wall instant `at`, and `t` (monotonic ms
since `requested`, the clock every wait offset is on).

`core/internal/fold.ts` is the ONE reducer every reader uses —
`applyOpEvent(state, line)` / `foldOpLines(lines)` → `OpFoldState` (plain data
that maps onto a DB row), `toOpRecord(state, now, sleepNow)` → the read model,
and `liveTimes(state, now, sleepNow)` → waited vs worked vs asleep. Rules: a
terminal wins and every line after it is ignored; a non-terminal event applies only when
`seq > lastSeq` (re-ingest is idempotent); an op whose `requested` was clipped
away is *headless* and renders nothing until its self-contained terminal.

**Who reads what.** Every UI surface — the op-status banner and chip, the
Ops Gantt and detail, the stats/pushes charts — reads the DB fold the
[`op-store`](plugins/op-store/CLAUDE.md) child keeps (`opsInFlight` /
`opsHistory`, `op_log_ops`). `readOpRecords()` / `readOpenWait()` (this
plugin's `cli` barrel, a direct fold of the file) remain for the CLI only —
`./equin await` — which must never depend on the DB.

**Legacy lines** (a pre-v2 CLI's `phase: requested | granted | completed`
snapshots, `requested` re-stamped on every wait open/close) still fold, with the
old semantics, until Phase 5 of the plan removes them: the freshest `requested`
wins for identity and the open wait, and between re-stamps and the `granted`
snapshot the longer wait list wins — wait lists only append, so the longer one
is by construction the newer (`requested.waits ?? granted.waits` would let a
never-re-stamped `waits: []` clobber a populated `granted` list).

### `granted` does not mean "will never block again"

`markGranted()` means *the op stopped queuing for its entry ticket and began
doing its own work*. It does **not** mean the op is done waiting — and for two of
the three kinds the most diagnostically important wait is **post-`granted`**:

| kind | grants at | waits AFTER `granted` |
|---|---|---|
| `push` | the push mutex | its nested rebased-checks subprocess queues for an interactive `host-grant` |
| `build` | the build lock | minutes of migrations/codegen, **then** `duress-valve` + `host-grant`, possibly over several requeue cycles |
| `check` | the host grant | none |
| `test`, `e2e` | the host grant | none — the two direct ops that joined `check` on `withDirectOp` (op-runtime) |

So the wait list keeps growing after `granted`, exactly as before it. Freezing it
there is what made a build parked 5 minutes in `host-grant` render as a
motionless "running" bar — the precise failure this record exists to kill.

The outcome stays `"running"` while parked in a post-grant wait; it does **not**
flip back to `"waiting"`. The op *has* been admitted, the Gantt maps both states
to the same pulse treatment, so the flip would buy nothing and would lie.

Both in-flight branches share one `liveWaits` helper. That sharing is
load-bearing: the two branches having their own copies is exactly how the
post-`granted` waits came to be dropped in the first place.

`toOpRecord` and `liveTimes` take `now` as a **parameter**; they never read the
clock. That is what makes the live synthesis testable (`core/fold.test.ts` for
legacy lines, `core/fold-v2.test.ts` for the event stream).

## Steps, counts and phases

**A step is live.** `profiler.step(name, fn)` writes `step-start` before `fn`
and `step-end` after it, so a step that never ends has no spelling. Work this
process does not call (a span collector's, a child process's) goes through
`openStep(name)` → `{ end }`, and work reported after the fact through
`recordStep`. Whatever is still open when the op ends is closed into the
terminal, whose `steps` replace everything folded before it.

- A step is matched on its `step` id, never its name: a build runs several
  stages at once, and span names repeat. `openSteps` is a list for that reason.
- `OpStep.atMs` is where it started on the wall axis (ms after `requestedAt`);
  `startMs` keeps its old meaning, the offset from the grant, 0 before it. Rows
  stored earlier have no `atMs`. `stepPlacement(record, step)` is the one way to
  place either.
- `recordStep` writes an event only for a kind that has phases. A check records
  one step per check (some 200 a run), so those stay in the terminal.
- `profiler.progress({ done, total })` may be called on every advance; the
  profiler writes the first at once, then at most one `count` every 5 s
  (`PROGRESS_INTERVAL_MS`), and always the latest. The fold
  drops the count when the last open step ends and at the terminal; the next step
  says it again (a test run counts its files across its steps). Who writes
  one: `check` (checks), `test` (files), and a `build` or `push` while its check
  pass runs (checks). A script has none.
- **A check pass inside a build or push** runs in a child that has no record. It
  tells the op its count, and as a step `check/<id>` each of its last three
  checks that keeps it waiting 10 s, timed from when it was down to them, beside the pass's own (`packages/wait-record` `parentOp`). No
  phase lists the group and `isDetailStep` keeps it out of sums. The count goes
  when the child does, though the build has other steps open.
- **`test`** has three: `bun:test`, `bun:dom`, `harvest`. `e2e` and `script` have
  none: `subject` says which script it is.

**A step, a count or a wait never fails the work.** If one cannot be appended,
the profiler says so once and writes no more of them; the terminal still holds
every step and wait. Every other event (`requested`, `requeue`, `granted`,
`completed`) throws into its op when the append fails, as it always has.

**Phases are derived.** `OP_PHASES` (`core/internal/phases.ts`) lists each kind's
phases in order, with the steps and the waits that belong to each; nothing
records a phase, so ops stored before the table existed have them too.
`phasesOf(state, now, sleepNow)` returns every phase's state, its elapsed time
(machine sleep excluded) and its **own** time (`ownMs`: waits in the middle of it
excluded too; the number to compare with its usual duration).

- The table is also the list of step names: `OpStepName<K>` is read off it, so a
  writer's step that no phase lists is a type error.
- A build names a step `<span phase>/<span id>` through `buildStepName`; the
  phase string is matched, the id is only for people. `BuildSpanPhase` is the
  table's own build steps, so the mapping cannot miss one.
- The current phase is the furthest one with an open step. Another may be
  `running` too (a build checks while it bundles).
- A wait belongs to the furthest phase that had a step open during it, which
  then reads `waiting`; with none open, to the wait phase that lists its kind.
- Nothing recorded means nothing claimed: an older CLI writes its steps only at
  the end, so once past its waits its push has no current phase.

## Unaccounted time

`accountOf(record)` (`core/internal/account.ts`) says what no step, wait or
sleep covers: the op's holes of 1 s or more. Derived on every read, never
stored. An op that recorded no steps (`e2e`, `script`) has no such figure: its
whole work is one unnamed stretch, and the reader is told that instead. Nor
has one whose older writer did not say when its steps ran (no `atMs`).

Work running with **no op at all** is not watched for. Measured over 7 days
(2026-12-23, from machine-usage's `health-owners` samples, the largest processes
every 30 s): about 1 % of the CPU time ops used, nearly all test runners and
linters agents started by hand. No `./equin` build, push or test went without
its op for longer than one sample.

## Sleep: a nap is neither work nor waiting

`t` is `performance.now()`, which **pauses while the machine sleeps**; `at`,
`totalMs` and the live tail are wall clock. So every event also carries `sleep`
— the machine's sleep clock (`packages/sleep-clock`: boot id + cumulative
`asleepMs` since boot + last wake). Two stamps of one boot differ by exactly the
sleep between them; `advanceSleeps` (the ONE rule, shared by the reducer, the
writer's running fold, the reconciler's close and the reader's live tail) turns
that into an `OpSleep` on the wall axis — exact when the stamp's `wakeAtMs` falls
in the gap, else pinned to the gap's end (`approx`). A new boot resets the stamp
and invents nothing; a line without a stamp leaves it untouched (a legacy op folds
with `sleeps: []`). Each wait also carries its wall extent (`atMs`/`wallMs`).

`sleepNow` (the reader's current reading, `null` = unknown) is a **required**
parameter so no call site silently drops the live tail. The read model's split
is ONE helper (`breakdown`): asleep = union of sleeps; waiting = the waits' wall
extent minus sleep; working = the rest — so `waitingMs + workingMs + asleepMs ===
elapsedMs` by construction, and `OpRecord.waitMs`/`asleepMs` come from it. Plan:
[`research/2026-10-08-global-op-sleep-accounting.md`](../../../../../../research/2026-10-08-global-op-sleep-accounting.md).

## One identity field: `opSlug`

A record names exactly one thing — the checkout the op ran in — and `opSlug` is
it: `basename(worktree root)`, the op-marker slug `isWorktreeOpActive()` reads.
Every writer derives it from its own git root (`checkoutNamespace(root)`), so it
is true for the process that wrote the line. The op-store reconciler reads the
slug's markers for liveness, and the profiling reader groups a Gantt row on it.

The record used to carry a second field, `worktree`, read from the
retired worktree environment variable — and the reader preferred it. An
environment variable reaches every descendant forever: once the tmux server
inherited main's copy, every agent's build, check and test filed itself under
`main`, and each conversation's own Op profiling pane went empty. Two
fields for one thing meant one of them could be wrong while the other was right.
The variable is gone (see
[`research/2026-09-15-global-retire-ambient-worktree-env-runtime-identity.md`](../../../../../../research/2026-09-15-global-retire-ambient-worktree-env-runtime-identity.md)),
and so is the field.

A line with no slug at all — a foreign writer, or one predating July — is filed
under its branch instead, canonicalized to the same bare shape
(`claude-web/att-x` → `att-x`). That is a fallback for old lines, not a second
identity.

## Vocabulary is borrowed, not invented

`OpKind` **is** the worktree op marker's kind: one declaration, `OP_KINDS` in
`infra/worktree/core`, which this plugin and the marker primitive
(`infra/worktree/server`) both import — identical by construction, not by
convention. Those markers are ephemeral by design (one flocked file per op,
deleted when it ends, no history) so they cannot *be* the durable store — but the durable store speaks
their vocabulary rather than inventing a second one. This barrel deliberately
does not re-export `OpKind`; import it from worktree's `core`. `OutcomeByKind`
is keyed on it, so a kind added there without an outcome vocabulary here is a
type error.

## Two writers, one sink

`opLogSink` (the `server` barrel) is the one declared sink. An op process
writes through the `cli` barrel — `createOpProfiler` appends each event with
`appendOpLogSync`, so a line is on disk before the process can die. The one
backend writer, main's op-store reconciler, appends through the server
barrel's `appendOpLog`, which is asynchronous: a backend never blocks its
thread on the disk (`blocking-fs/no-sync-fs`). Both append whole
`\n`-terminated lines with `O_APPEND` — the async one folds the few lines
queued during a write into its next, still one small append — so a line never
interleaves with another process's.

## Storage

`~/.equin/logs/op-log/op-log.jsonl`, append-only. Append (never rewrite) is load-bearing
even in the reconciler: concurrent CLI processes are writing the same file.

A malformed final line is tolerated (a torn partial append), and **only** that:
a `SyntaxError` is skipped, anything else rethrows.

## Scripts

`scripts/build-wait.ts [days]` — per UTC day, where background builds' wall time
went: the duress-gate wait (share, per-build p50/p90/max, builds killed while
held) and the host-grant wait. Folds the whole log, rotated files included,
through `foldOpLines`. The before/after ruler of
[`research/2026-10-28-global-duress-trip-on-real-trouble.md`](../../../../../../research/2026-10-28-global-duress-trip-on-real-trouble.md).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Unified op log: the one durable record for every host-contending op (build / push / check), its per-resource wait list, the writer, and the merged file reader. Its op-store child ingests it into the DB and owns the orphan reconciler.
- Core:
  - Uses:
    - `infra/worktree.OP_KIND_IDS`
    - `infra/worktree.OpKind`
  - Exports (types):
    - `BuildSpanPhase`
    - `LegacyOpenWait`
    - `LineOp`
    - `LinePosition`
    - `OpAccount`
    - `OpClosedBy`
    - `OpCount`
    - `OpenStep`
    - `OpenWait`
    - `OpEvent`
    - `OpEventKind`
    - `OpFoldState`
    - `OpGap`
    - `OpIdentity`
    - `OpLine`
    - `OpLiveTimes`
    - `OpOutcome`
    - `OpPhase`
    - `OpPhaseId`
    - `OpPhaseState`
    - `OpRecord`
    - `OpSleep`
    - `OpSleepStamp`
    - `OpStep`
    - `OpStepName`
    - `OpSummary`
    - `OpWait`
    - `OpWaitSpan`
    - `OutcomeByKind`
    - `ParsedOpLine`
    - `RawOpRecord`
    - `SleepStamp`
    - `TerminalOutcome`
    - `WaitKind`
    - `WaitKindMeta`
    - `WaitResult`
    - `YieldsTo`
  - Exports (values):
    - `accountOf`
    - `advanceSleeps`
    - `applyOpEvent`
    - `awakeWithin`
    - `BEHIND_LONE_BUILD_REASON`
    - `buildStepName`
    - `checkStepName`
    - `compareInLine`
    - `emptyOpState`
    - `foldOpLines`
    - `grantPoolOf`
    - `hasPhases`
    - `isDetailStep`
    - `isOpEvent`
    - `isTerminalState`
    - `linePosition`
    - `linePositionText`
    - `liveTimes`
    - `OP_PHASES`
    - `opOwner`
    - `ordinal`
    - `orphanedOps`
    - `parseOpLine`
    - `parseOpLines`
    - `phasesOf`
    - `reconcilerCompletedEvent`
    - `stepPlacement`
    - `sumWaits`
    - `toOpRecord`
    - `toOpRecords`
    - `WAIT_KINDS`
    - `waitersAhead`
    - `waitingStepName`
    - `waitLineOf`
    - `yieldsTo`
- Cli:
  - Uses:
    - `framework/cli/build-progress.BuildRunProgress`
    - `framework/cli/build-progress.readBuildProgress`
  - Exports (types):
    - `OpenStepOptions`
    - `OpProfiler`
    - `OpProfilerOptions`
    - `OpProgress`
    - `OpStall`
    - `StepHandle`
  - Exports (values):
    - `appendOpLogSync`
    - `createOpProfiler`
    - `judgeOpProgress`
    - `OP_QUIET_MS`
    - `opLastProgress`
    - `PROGRESS_INTERVAL_MS`
    - `readOpenWait`
    - `readOpenWaitInLine`
    - `readOpRecords`
    - `readOpStall`
    - `readOpStates`
- Cross-plugin:
  - Imported by:
    - `conversations/conversation-view/op-status`
    - `debug/profiling/op-log/op-store`
    - `debug/profiling/ops`
    - `debug/profiling/ops/op-gantt`
    - `framework/cli/await`
    - `framework/cli/build`
    - `framework/cli/check`
    - `framework/cli/op-runtime`
    - `framework/cli/push`
    - `installer/waits`
    - `stats/pushes`
- Server:
  - Exports (values):
    - `appendOpLog`
    - `OP_LOG_FILE`
    - `opLogSink`
    - `readSleepNow`
- Sub-plugins:
  - **`op-store`** [exempt] — Op-store web presence: eagerly registers the boot-critical op-store.in-flight.all live collection so boot-snapshot can hydrate it before first paint. Op-log read model: every serving backend ingests…

<!-- AUTOGENERATED:END -->
