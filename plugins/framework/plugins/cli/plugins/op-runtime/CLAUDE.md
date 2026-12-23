# op-runtime

The machinery an **op command** runs on — the shared half of `build`, `check`,
`test`, `push`, and `run`.

Broadcasts, the deploy receipt, fatal-signal exits, signal-origin attribution,
lane classification, the op profiler (its spans feed the `build-progress`
sibling's durable log), the duress
gate (`admission-valve.ts`), the nested-check subprocess, build-output rendering
— and the whole lifecycle of a **direct op**. (The crash record is the
`cli-crash` sibling's: the CLI host loads it on every call, so it is no part
of this barrel.)

## `withDirectOp` — one lifecycle for the ops whose only ticket is the host grant

`check`, `test` and a script run (`./equin run <script>`; kind `e2e` for an
`e2e/` script, `script` for any other) are the same op shape: nothing to lock but the host CPU grant.
`upgrade` (`./equin deps upgrade`) is NEVER admitted (`OP_POOL`'s `pool:
"none"`, with its `why`): an orchestrator whose every check, test and build is
an op taking its own grant — its body gets `null`, and it is recorded only.
`script` is the one kind whose admission is OPTIONAL (`OP_POOL`): always a
marker and an op-log record, and a `cpu` share only when its caller found the
script heavy (`framework/cli/run`, from that script's own measured peaks).
Run with `admitted: false` its body is handed `null` (`OpGrant<K>`), so it has
no slots to spend and none to pass down; `rigid: true` makes a heavy one's
share exactly its units where a rigid share exists (background lane, normal
priority). Before
`direct-op.ts` the check command hand-rolled the sequence — identity, the
broadcast banner, the interrupted-predecessor warning, the lane, the per-op
liveness marker (a flocked `ops/<opId>.json`, published before `requested` and
released only after `completed` is appended), the op-log profiler (`requested` →
`granted` → `completed`), a graceful exit on a catchable fatal signal with
signal-origin attribution, and the grant — and `test` / `e2e` would have been
the second and third copies. It is one function:

```ts
const outcome = await withDirectOp("test", { max: cpuBudget().B }, async (grant, ctx) => {
  // run the work under `grant`; `ctx` carries slug / branch / lane / opId /
  // nested / profiler
  return ok ? "success" : "failed";
});
if (outcome !== "success") process.exit(1);
```

The command owns only what is genuinely its own: what to run under the grant,
what the outcome means, and its own exit code (the primitive never calls
`process.exit`). Nesting is handled once, inside: a parent's grant in the
environment (`inheritedGrant()`) means no marker, no record, no handlers — the
parent owns all three — and the body spends the inherited units.

### Run-level single-flight (`opts.flight`)

`check` and `test` opt in: N identical requests in one worktree at once cost
one run (2026-10-09: ~14 subagents each ran `check type-check`, 11 concurrent
15–20 GB workers). The command computes a key — its selection plus the
**tree hash** (the correctness bar: a verdict is only adopted from a run that
started on the tree the joiner saw) — and `withDirectOp` wraps the grant step in
`packages/single-flight` under `worktreeArtifacts.opFlights(slug)`:

- **Joined BEFORE the grant**, because a `Grant` cannot be released early: a
  duplicate that queued first would hold host CPU for a run it never does. A
  joiner still writes its marker and `requested`, opens an `in-flight` wait
  (reason `<kind> <leaderOpId>`), never calls `withHostGrant`, and completes
  with the leader's outcome via `flight.adopt` (the command prints the leader's
  transcript / failure list).
- **Only `success` / `failed` are shared.** `error` says nothing about the work;
  a joiner whose leader died, threw or published nothing leads itself.
- **A nested op leads but never waits** (`tryLead`). A top-level leader can be
  queued for a host grant whose units the nested op's parent holds; joining it
  would deadlock. Busy → the nested op runs unshared.
- `--no-cache` / `EQUIN_CHECK_NO_CACHE=1` and a fail-open (null) tree
  hash mean no flight. `e2e` is not opted in (live browser, arbitrary args).

`build` and `push` are **not** direct ops (build lock + duress gate + host grant;
the push mutex) and keep their own lifecycles. Every seam is injectable
(`DirectOpDeps`), which is how `direct-op.test.ts` asserts the order and the
nested gating without a flock or a marker file.

## The duress gate (`admission-valve.ts`)

How an agent (background-lane) build is admitted. While the
host duress latch is fresh, agent builds run **one at a time, in arrival order**;
while calm, any number run together. There is no timeout: some build always
holds the gate and finishes, so the line always moves.

- One host-wide readers/writer flock, `locks/agent-build-gate/gate.lock`
  (`data-dirs/`): calm admission takes it **shared**, duress admission
  **exclusive** (granted once every running agent build has released it).
  Duress waiters queue for it in a `packages/ticket-line` FIFO.
- An exclusive hold excludes only **while the duress lasts**: when the latch
  clears, the build swaps it for a shared one (`aloneWhileDuress`) and the
  builds behind it start. It used to last to the build's verdict — on
  2026-11-18 a build admitted alone in a 6-minute episode hung in its check
  pass and ten agent builds waited an hour on a calm host. A build that hangs
  while the duress LASTS still stops the line; that is the hang's to fix.
- Taken **before** the host CPU grant, once per build right after its
  `.build.lock`, and released with the grant at the verdict (build's
  `withBuildAdmission`). The build re-checks duress once its grant is held: a build admitted
  shared that now sees duress releases grant and gate and is admitted again,
  exclusively (`mustRequeue`) — a hold that is still exclusive is never
  re-checked; one that went shared on a cleared latch is.
- Main (interactive lane), the detached auto-build and push are not gated
  (`valveGates`). When the machine watcher is down the latch cannot go up, and
  the build says so (`checkValveGuard`).

It replaced the duress *valve* (2026-10-21), which held every agent build while
duress lasted and bounded that with a 30-min fail-open a requeue reset — a
flapping latch starved a build for over an hour.
[`research/2026-10-21-cli-duress-admission-one-at-a-time-v2.md`](../../../../../../research/2026-10-21-cli-duress-admission-one-at-a-time-v2.md).

## Admission priority (`priority.ts`)

`opPriority(root, kind, isMainCheckout)` decides the host-admission `Priority`
an op acquires at: `low` when the checkout is the worktree of a task on the
**sidequest** track (`tasks/task-track`'s `checkoutTrack`, read from the main
database at acquire time), `normal` otherwise. A `low` op takes a host slot only
while no `normal` op of the same pool is waiting (`packages/host-semaphore`), so
the sidequest track never delays the main track. Applied where an op acquires:
`withDirectOp` (check / test / e2e — asked only when it really acquires, never
when nested or joining a flight), `build`'s heavy-section grant, and `push`'s
mutex. Push's grant inside the mutex stays `normal`: every queued push waits out
the holder. A main database that cannot answer is printed and admits at
`normal` — priority orders a queue, it bounds nothing.

## A build's profile spans are its op's live steps (`profiler.ts`)

`recordBuildSpansOn(op)` binds the span collector to the build's op: from then on
each `buildProfilerStart` opens the step `<phase>/<id>` and its end closes it, so
no call site records twice. A span's phase is a `BuildSpanPhase`: one the op
log's phase table does not place is a type error. Not steps:

- **a span that is a wait** (`opStep: false`): the lock or slot records it itself
  (`packages/wait-record`),
  and a step open around a wait would hand that wait to the step's phase;
- **`pushBuildSpan`**: one check's span, reported once the whole pass is over.
  The pass is one step, `build:checks/pass`, opened by `asCheckPassStep` around
  the subprocess;
- **spans before the bind** (a deploy's preflight) and a hermetic build's, which
  has no op: in the profile only.

## Following a file for a live display (`followingFile`)

`followingFile({ file, look, … }, fn)` runs `look` on each write to `file` while
`fn` runs, and once at the end. A display never fails the work: a watch that
cannot be armed is said once and `fn` runs anyway, and the watch is stopped when
`fn` throws (an open one keeps the process alive for good). The push's land-phase
steps and the DOM tests' file count go through it.

## Direction of the dependency

Commands import this; **nothing here may import a command.** The `cli` runtime's
import graph has to stay a DAG, and this is the node everything else hangs off.

It does not import `bootstrap` either, and `bootstrap` does not import it.
Keeping the two apart is what lets the bootstrap closure stay npm-free while this
one is unconstrained. The one place they nearly met is the build lock's
wait policy, which wants the build-progress log (the `build-progress` sibling):
`acquireCheckoutLock` takes an `observeHolder` hook instead, and
`app-artifacts` — which already has the log loaded — supplies it. There is no
edge between the two plugins in either direction.

## The receipt has a `core` barrel

Everything else here is CLI machinery, but the deploy receipt
(`build-status.json`) is a **record**, and reading a record is not a CLI act.
The e2e harness has to prove that the deploy answering its target is the build
the checkout it runs from actually published, and the `e2e` runtime may reach a
plugin's `core` barrel but never its `cli` one. So `build-receipt.ts` sits in
`core/internal/` and `cli/build-receipt.ts` is a one-line shim onto it. Writing
the receipt is still the op commands' job; only the reading grew a second door.

`core/` here means runtime-neutral **Node**, not web-safe: the module reaches
`node:fs` and `paths/core`, whose module scope calls `homedir()`. Nothing in
`web/` may import it.

## No path re-exports

There used to be a `paths.ts` here whose entire content was re-exporting
`worktreeArtifacts` / `PG_LOG_FILE` / `MAIN_WORKTREE_NAME` / … from the plugins
that own them. That was only ever legal because `bin/` sits outside the boundary
rules: a `cli/` barrel surfacing another plugin's names is a
`cross-plugin-reexport` violation, and the detector follows indirect chains, so
hiding the proxy behind an internal file would not have helped.

Consumers now import from the owning barrel —
`@plugins/infra/plugins/paths/server` for the worktree paths,
`@plugins/database/plugins/embedded/server` for `PG_LOG_FILE`. Most of the tree
already did (`db`, `start`, `app-artifacts`, `legacy-dist-reap`); only three
files used the proxy. Two of its re-exports (`worktreesDir`,
`DATABASE_CONFIG_PATH`) had no consumer at all.

This also honours the deleted file's own stated rule better than it did: a path
is named once, by the plugin that owns the directory, and never re-derived.

## Why a plugin, not files in `bin/`

Once every command is its own sub-plugin, a sibling cannot reach the host's
`bin/`, and `shared/` is plugin-private. A `cli/` barrel is the sanctioned way
for one CLI plugin to share code with another — the same shape `e2e/` uses for
the shared Playwright harness.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Shared machinery of the op commands (build / check / test / push / run): broadcasts, deploy receipt, fatal-signal exits, lane, op profiler, progress log, admission valve, nested check, build output, and the direct-op lifecycle (withDirectOp).
- Core:
  - Uses:
    - `infra/paths.worktreeArtifacts`
    - `infra/paths.worktreeDataDir`
    - `packages/process-alive.isProcessAlive`
    - `packages/timed-fs.readFile`
    - `packages/timed-fs.readFileSync`
  - Exports (types):
    - `BuildReceipt`
    - `BuildReceiptStatus`
    - `ResolvedReceipt`
    - `TranscriptSegment`
  - Exports (values):
    - `interruptedPredecessorWarning`
    - `parseStepBlocks`
    - `readBuildReceipt`
    - `readBuildReceiptSync`
    - `reportInterruptedPredecessorSync`
    - `resolveBuildReceiptSync`
    - `writeBuildReceiptSync`
- Cli:
  - Uses:
    - `debug/profiling/op-log.createOpProfiler`
    - `debug/profiling/op-log.OpProfiler`
    - `debug/profiling/op-log.readOpStates`
    - `framework/cli/build-progress.buildProgressSpanEnd`
    - `framework/cli/build-progress.buildProgressSpanStart`
    - `infra/file-watcher.FileWatcher`
    - `infra/file-watcher.watchForCommand`
    - `infra/jobs/supervised-job.cliExecContext`
    - `installer.enterBuildSubStep`
    - `tasks/task-track.checkoutTrack`
  - Exports (types):
    - `BuildProfile`
    - `BuildReceipt`
    - `BuildReceiptStatus`
    - `BuildSpan`
    - `BuildStepLog`
    - `CheckSubprocessOptions`
    - `CheckSubprocessResult`
    - `DirectOpContext`
    - `DirectOpDeps`
    - `DirectOpFlight`
    - `DirectOpOptions`
    - `FatalSignal`
    - `FatalSignalExitOptions`
    - `ForeignOpIdentity`
    - `GateHold`
    - `GateMode`
    - `HoldResult`
    - `JoinedRun`
    - `OomPreference`
    - `ResolvedReceipt`
    - `SignalOriginTapOptions`
    - `SignalTermination`
    - `SpanOptions`
    - `ValveDeps`
    - `Verdict`
  - Exports (values):
    - `admitThroughGate`
    - `asCheckPassStep`
    - `buildProfilerStart`
    - `checkBroadcasts`
    - `checkValveGuard`
    - `createValveDeps`
    - `emitVerdict`
    - `FATAL_SIGNAL_EXITS`
    - `followingFile`
    - `installFatalSignalExit`
    - `installVerdictGuard`
    - `laneFor`
    - `mustRequeue`
    - `OP_OOM_SCORE_ADJ`
    - `opPriority`
    - `preferOomKill`
    - `printStepBlocks`
    - `publishLane`
    - `pushBuildSpan`
    - `readBuildReceiptSync`
    - `recordBuildSpansOn`
    - `renderVerdict`
    - `reportInterruptedPredecessorSync`
    - `resolveBuildReceiptSync`
    - `runCheckSubprocess`
    - `signalOriginTap`
    - `valveGates`
    - `withDirectOp`
    - `withForeignOp`
    - `writeBuildProfile`
    - `writeBuildReceiptSync`
- Cross-plugin:
  - Imported by:
    - `apps/desktop/fullscreen-budget`
    - `build/build-logs`
    - `build/failure-report`
    - `conversations/workspace/repo/project-runs`
    - `database`
    - `framework/cli/await`
    - `framework/cli/build`
    - `framework/cli/build/build-steps`
    - `framework/cli/check`
    - `framework/cli/push`
    - `framework/cli/release`
    - `framework/cli/run`
    - `framework/cli/test`
    - `framework/tooling/e2e-harness`
    - `infra/deps/updates`
- Exemptions:
  - Exempts itself from:
    - `watcher-safety/no-raw-fs-watch` — `cli/admission-valve.ts` (sanctioned)
    - `boundaries/no-platform-api` — `core/internal/build-receipt.ts` (debt)

<!-- AUTOGENERATED:END -->
