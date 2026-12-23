# test

`./equin test [paths...]` — runs the tests under the given paths with
**both** runners and reports on both.

The repo's test suites are split by file location: co-located `*.test.ts(x)` run
one process per file (`bun:test`), `web/__tests__/` runs in one
`bun test --parallel` with jsdom (`bun:dom`). Both are Bun, set up differently
(`bunfig.toml` has no DOM, `test/bunfig.dom.toml` does), so either one on its own
is *correct but partial* — it prints green while the other half never ran.

vitest ran the DOM suites until 2026-12-23. It is still installed and
`DOM_TEST_RUNNER` (`test-layout/core`) still switches back to it: one line.

So this command's real output is not the pass/fail, it is the two-line summary:
it names both buckets every time, including the empty one. "no jsdom tests
under this path" is the sentence that stops `bun test <plugin-dir>` from being
mistaken for a full run.

Three failures are explicit rather than implied:

- a test file in **neither** runner's scope (exit 1 — such a file looks tested
  and never runs; `test-layout:runner-split` rejects these repo-wide, so it can
  only be a file the check has not seen),
- **no** test files under the given paths (exit 1 — a green result for tests
  that never ran is the same lie the command exists to prevent),
- either runner exiting non-zero — exit **2** (`TESTS_FAILED_EXIT`): the
  tests ran and some failed, a verdict about the code, told apart from exit 1
  (the run could not be done) so a supervisor of runs (declared in `plugins/record`; Debug → Tests' Run now
  and idle batches, `verdictExits`) never files a verdict as a broken job.

It takes paths and nothing else. Every flag it could forward is a flag that
reaches one runner, and reaching one runner is the partial result above.

## A test run is an op

Like a direct `./equin check`, a test run takes a host CPU grant (its queue
time visible as a `host-grant` wait), plants the worktree op marker — the
conversation reads `working`, the banner reads "Test — Testing", or "Idle test run — yields to work" for
an opportunistic run (`EQUIN_OP_OPPORTUNISTIC`, see op-runtime) — and lands an
op-log record for the Ops Gantt. The lifecycle is `withDirectOp("test", …)` from
`op-runtime`, shared with `check` and `run`.

The grant is the elastic share (a ceiling of the run's own fan-out — one unit
per test file, at most `cpuBudget().B`; the acquire hands back what it could
get), and each runner in turn spends all of it: bun:test as that many
concurrent one-file processes, bun:dom as that many workers (at least two, below).

Its op records three steps, `bun:test`, `bun:dom` and `harvest`, and one count, test files done of all files, over both runners.
bun:test files count as their processes end; the DOM workers' lines (next
section but one) are followed live. Where that watch cannot be armed the count
moves once, at the end.

The two classification failures (a file in neither scope, no files at all) are
refused **before** the op, so a wrong path never queues for a host slot to be
told it was wrong.

## One bun:test process per test file

bun:test runs every file in a process of its own (`runBunFiles`, `cli/run.ts`),
each one `grant.run` of one unit: `<units>` at a time, and more as the grant
grows — the files not started yet wait in the grant, which takes the slots the
host frees (host-admission's growing share; the run prints `now N at a time`).
Sized once at the start, a full suite granted 1 slot during a minute of paging
ran one file at a time for 37–44 min (2026-12-14; 10.5 min at 6). A file is the unit a suite owns, and a process is the only
boundary that scopes everything a suite can leave behind: module state and
process-wide registries, `globalThis` / `window`, `process.env`, signal
handlers, and the processes it spawned. When files shared one process, each of
those leaked into whichever file ran next — a partial `ConversationRuntime`
fake registered by `turns-stop-typed.test.ts` crashed `spawn-dead-letter.test.ts`
(`runtime.subscribe is not a function`), fixture entities one file defined at
module scope appeared in another's "real derived layer", and a suite's result
depended on which files ran before it.

`bun test --isolate` (a fresh global per file, one process) was measured first
and rejected: over the whole suite the process grew to 55 GB. A process costs
~0.65 s to start (the preload included), spread over the grant's units.

Each file's output goes to a file of its own and is printed whole only when the
file fails (concurrent files never interleave; a progress line every tenth of
the run); its JUnit report is merged into the run's.

## The DOM files: one `bun test --parallel`

`cli/dom-bun.ts`, one worker per unit of the grant. bun prints a failing file's
output as the file ends (`--only-failures`) and writes one JUnit report.

- **At least two workers.** With one worker, or one file, bun runs the tests in
  the runner's own process, so ending a stuck file would end every result.
- **The pool is sized once.** A grant that grows while it runs is not used.
- **bun's default isolation** (a fresh global per file), not `--isolate=modules`:
  that mode keeps the globals, so a file sees what another changed on them, and
  has a failure of its own, `ModuleGraph has been disposed`, when an import
  outlives its file. It saved 5–6 s of a 29 s full run at 6 workers (2026-12-23).
- **A file missing from the report fails the run.** bun reports even a file with
  no case, so a missing one never ran.

### A stuck file is ended, named, and the others go on

bun's 5 s limit is a timer on the test's own event loop, so a test that loops
(in microtasks too) is never timed out, and `--parallel` then waits for its
worker for ever. But when a worker is killed, bun fails the file it held and
gives the rest to a new worker. So the preload, which runs once per file in the
worker, appends a line per step to one file of the run's (`start`, `loaded`, a
`beat` every 10 s, `end`; `core/internal/dom-progress.ts`), and
`cli/dom-watch.ts` ends a worker, its stack sampled first
(`test-wedged-<opId>-dom-<pid>-sample.txt`), when:

- it spent **60 s of CPU** with its loop not turning once. CPU, not the clock: a
  starved host makes a worker slow, never a loop;
- its file is still **loading after 10 min** (a top-level `await` that never
  settles: the loop turns, and no test limit applies yet);
- it gave **no sign of life for 10 min** (parked in native code).

The file is recorded as failed, case `(stuck)`. Should nothing write a line
for 10 min although no worker is left to end, the run is killed and no file gets
a verdict. `cli/dom-watch.test.ts` drives a real `bun test --parallel` over such
files, so a Bun release that changes any of this fails there.

**Each bun worker leads a process group of its own.** Killing the runner's group
leaves them, and a looping one spins on for good, reparented to pid 1. So
whatever ends the run ends every worker's group (`cli/dom-workers.ts`):

- this CLI, on its way out: a normal exit, one on an error, Ctrl-C, SIGTERM (a
  throw in a callback does not end it: Bun prints it and the watch goes on);
- this CLI, once bun's runner is gone, crashed or not;
- bun, when this CLI is SIGKILLed (`--no-orphans`), for a run of two files or
  more;
- the keeper (*A file leaves no process behind*, below), whichever of them is
  gone. Only it covers, with this CLI SIGKILLed, a looping file run alone (the
  runner is then the process that loops), what a test's own child started, and a
  looping worker whose runner was SIGKILLed too. **Not covered on Linux**, which
  has no keeper.

`cli/dom-watch.test.ts` holds each.

### What it does not trace to a file

The workers share one TMPDIR (`dom-tmp`) and one data root, as vitest's did:
temp-dir churn is counted for all DOM files together. bun itself ends what a
test started when its file is over, without a line unless the test timed out;
what outlives that (a grandchild, say) and is still in a worker's group when the
run ends is killed and named for the run (killed only, on Linux).

## A test process starts from a sealed environment

The runners start from the runtime tree's declared allowlist
(`cli/sealed-env.ts` → `pickRuntimeEnv`: host facts and the installation's
forwarded settings, PATH with mise's shims first), this checkout's toolchain
pin (`toolchainPin`, as every backend pins its own) and the output-format
variables (`TERM`, `NO_COLOR`, `FORCE_COLOR`, `CI`) — never the launching
shell's whole environment (its `MISE_*`, `BUN_*`, `NODE_OPTIONS` included) —
plus what the run hands them itself (the grant share, one unit per bun:test
file process, TMPDIR, the heartbeat). A run a
backend started used to carry the gateway's `EQUIN_GATEWAY_PORT` (the install.sh
stream test then read port 8700 where it expects the port file's absence); an
agent's carried its conversation id and data-root declaration. HOME stays the
user's: it locates the toolchains suites run for real; a suite that must not
touch it names its own HOME for its child.

The namespace is not sealed by the environment — the preload declares the
checkout's. A suite whose premise is a namespace ("in a worktree") declares it
itself (`resetRuntimeNamespaceForTest` + `declareRuntimeNamespace`), which a
per-file process scopes to that file.

## A runner whose event loop stopped is ended, loudly

bun enforces each test's timeout on the test process's own event loop, so a
test stuck in native code is never timed out — and a handed-off run then
lives forever: on 2026-11-09 a file-watcher run spun 31 h in a native addon
(the JS thread waiting in a destructor), holding its host CPU slot, until a
human killed it. So the bun:test preload stamps the **awake** clock into a
heartbeat file every 30 s (`EQUIN_TEST_HEARTBEAT`, set by this command), and
the runner arms a one-shot timer re-armed from each stamp: a loop that has not
turned for 10 min of awake time is wedged — its stack is `sample`d into
`test-wedged-<opId>-bun-<n>-sample.txt` in the worktree data dir, it is killed,
and the run fails naming the sample (`core/internal/loop-heartbeat.ts`). Each
per-file process has its own heartbeat and watch.

The loop, never the wall clock: a wall-clock ceiling on an op misfired under
host duress and killed healthy builds
(`research/2026-07-28-global-retire-op-wedge-watchdog.md`); duress slows a
turning loop by seconds, and a slow run runs as long as it needs. Awake time,
so a machine that slept mid-run is not a stopped loop. darwin only (the awake
clock); elsewhere the run says it is not watched. The DOM workers have a watch of
their own (above); its CPU bound works on Linux too.

## A file leaves no process behind

Each bun:test file's process, and the DOM runner, runs under a **keeper**
(`spawnKept`, `infra/spawn/plugins/keeper`): a small native parent that, once
the file has ended, SIGKILLs whatever it started that still runs (SIGKILL: an
`install.sh` child ignores SIGTERM). That holds however the file ended — a
failed assertion, a timeout, a crash, a wedge — and when this CLI dies, SIGKILL
included. Which processes are the file's is the macOS kernel's answer, so one
that detached (`setsid`, `detached: true`) is ended too, and one the file did
not start is never touched. What it cannot reach is listed in the keeper's doc.

- **Why not the process group alone.** It was, until 2026-12-23. A child that
  detaches leaves the group, and every bun worker of a `bun test --parallel` a
  test drives does: one failed run of `dom-watch.test` left five processes, two
  of them at a full core for 40 minutes. A SIGKILLed CLI ended nothing at all.
- **Earlier leaks**: 15 `install.sh --dry-run` children of a timed-out test, 5
  days (2026-11-23); three helper servers of a failing `socket-client.test`, 45
  h (2026-11-08).
- **Compiled once per machine**, before the op (`cli/keeper.ts`). Where there is
  none (Linux, a broken compiler) the run says so and ends the process group
  only.
- A detached loop a test starts on purpose still bounds itself: a killed keeper
  reaches the program's own group only.

What was killed is printed (`<file> left N processes behind …`, pid and
command line) and recorded per runner as `leftBehind` in the run's record.
Not a failure — a helper a test is still tearing down can be caught mid-exit —
but each names a suite that leaks a process; fix that suite.

## A run's scratch dirs die with the run

Both runners get `TMPDIR` (and `TMP` / `TEMP`) pointed at a run-scoped root,
`<os tmpdir>/equin-test-tmp/<pid>-<random>`, removed when the run ends
(`cli/run-tmpdir.ts`). Every dir a test makes through `os.tmpdir()` — a
fixture's `mkdtemp`, a spawn's capture dir, anything the code under test writes
— lands inside it, so a fixture needs no cleanup of its own for its dirs not to
outlive the run, and a runner killed mid-file leaks nothing. A run whose CLI
died before its `finally` is reclaimed by the next run's sweep (a root whose pid
is gone). A test that hardcodes `/tmp` escapes this — use `os.tmpdir()`.

Each bun:test file's `TMPDIR` is a subdir of its own (`file-<n>`); the DOM
workers share `dom-tmp`.

## A test runs on a data root of its own

Each bun:test file gets an empty `root-<n>` of the run's scratch as its
`EQUIN_DIR`, and the DOM workers one between them, so nothing a suite does under the
data root touches the one every running app uses. What a test still uses of the
machine is declared where it is defined: infra/paths CLAUDE.md, § A test's data
root. Both runners refuse to start without it.

## vitest's module cache lives outside the checkout

Only when `DOM_TEST_RUNNER` is switched back. The dirs of gone namespaces are
still removed after every run with DOM files.

vitest caches each transformed module on disk (`fsModuleCache`, on by default
since vitest 5), by default in `<checkout>/node_modules/.vitest-cache`. That is
under the checkout root, which main follows with an FSEvents stream per agent
worktree (`infra/git/checkout-watch`; `node_modules` is dropped only in JS),
and each entry is written as a temp dir, a file and a rename: a cold run of two
jsdom files made 28,186 events under the root in under a minute. Of the 37
"Events were dropped by the FSEvents client" drops on main's agent-worktree
streams on Dec 9–15, 36 fell inside a test run in that worktree, and the main-slot
drops fell inside main's post-build test runs. Each drop is an `onLost`, so a full resync of that checkout.

So the runner passes `--fsModuleCachePath=<data root>/cache/vitest-modules/<namespace>`
(`cli/vitest-cache.ts`, the `vitest-modules` data dir): one dir per namespace,
since vitest's key holds the module's absolute path and root, so checkouts
never share an entry. Measured on two jsdom files: 19.4 s cold, 4.6–7.9 s warm.
Before a run with jsdom files, the runner:
- moves the checkout's old `node_modules/.vitest-cache` out in one rename and
  deletes it there;
- drops the namespace's dir once it holds more than 40,000 entries (~550 MB).
  vitest never evicts, and main's namespace, shared by its slots, never dies.

Once the verdict and the harvest are written, it removes the dirs of namespaces
whose registry dir (`worktreeDataDir`) is gone, plus any `.retired-*` leftovers,
and names any entry that is not a namespace instead of failing. A bare `vitest`
still writes the default: `./equin test` is the only way to run tests.

## Each file's temp-dir churn is counted

`cli/tmp-churn.ts`: one recursive `fs.watch` (FSEvents) on the run's root
counts, per file subdir, the **distinct new paths** (and the events). The
summary prints the heaviest five, and the run's record keeps all of them
(`tmpChurn`). Every path there is new (the root is unique per run), and new
paths are what fseventsd pays for: on 2026-11-30 test clones per run pinned it
at 100 % CPU and 4–5 GB.

- A flush cookie waits ≤10 s at the end. If it is late, fseventsd is behind:
  the counts are printed as lower bounds.
- darwin only. Paths outside `os.tmpdir()` are not seen.
- A guard: it shows the cost and stops nothing. The fix for a per-run tree is
  a shared fixture (task-1796078307-mczsj6).

## Where a failure stands on main

Under a failing run (outside main's own checkout) the command prints, per
failing file, where it stands on main (`plugins/main-standing`): already
failing there — main's `test-failing` report (and its task, if someone took it up), so it is not
diagnosed and filed again — or not, so it is most likely this checkout's
change. The push gate, which judges failures itself, turns it off for the
runs it spawns (`EQUIN_TEST_NO_STANDING`).

## The run's record

Every run writes `test-status-<opId>.json` in the worktree data dir
(`worktreeArtifacts.testStatus(slug, opId)`: `running` at start, then the
verdict) listing each runner's failures as stable identities (`<file> > <suite>
> <case>`, or `(<runner> exited <n>)` when no failing case explains the exit),
plus `unreported`: files JUnit never mentions — a load crash and a file with no
registered cases look identical there. Both runners
write JUnit for it. Per-op, not one fixed file: concurrent runs used to
overwrite each other's verdict. `await` reads a run by its `opId`; the deps
upgrade gates, which spawn `test` and never learn the id, read the newest
(`readLatestTestStatus`). `toolchain upgrade` diffs two of these to tell a
regression from a failure that was already there. Pruned to the newest 50.

## A sandboxed run files only clean passes

The harvest record (`cli/harvest.ts`, read by Debug → Tests and by
`main-standing`) files each verdict under the test file's digest: "this code
fails", for every checkout. A run inside the Agent Bash sandbox
(`insideOsSandbox()`, `packages/os-sandbox`) can fail for the sandbox's own
reasons (no `ps`, no signal to an outside process, no write outside the write
list, no browser), so a file that failed or did not load there gets no row
(`harvestable`) and the run says so. Measured 2026-12-20: one sandboxed run
of a clean checkout filed 10 passing files as failing at the merge base's
code. A pass is filed only when the file skipped no case: a suite that tests
what the sandbox forbids skips there, and one pass at a digest clears the file
for every checkout. The lines printed under the failing run say the same
(`standingLines`'s `failuresRecorded`).

## Identical concurrent runs share one

Keyed on the resolved test FILES plus the tree hash (`withDirectOp`'s flight,
see `op-runtime/CLAUDE.md`): a duplicate joins the in-flight run instead of
queueing for a grant, writes its own record (the leader's runners,
`adoptedFrom: <leaderOpId>`), prints the same failure summary `await` renders
(`testFailureLines`), and exits with the leader's verdict.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: `./equin test` — the ONLY way to run tests: both runners (bun:test for co-located logic suites, bun:dom for jsdom suites), with a summary naming both buckets so a green-but-partial result is impossible.
- Core:
  - Uses:
    - `framework/cli/test/record.TEST_FAILURE_DETAIL_MAX`
    - `framework/cli/test/record.TEST_SLOW_CASES_PER_FILE`
    - `framework/cli/test/record.TestCaseFailure`
    - `framework/cli/test/record.TestCaseTiming`
    - `framework/cli/test/record.TestFileResult`
    - `infra/paths.pruneWorktreeTestArtifactsSync`
    - `infra/paths.worktreeArtifacts`
    - `infra/paths.worktreeDataDir`
    - `packages/timed-fs.existsSync`
    - `packages/timed-fs.readdirSync`
    - `packages/timed-fs.readFileSync`
  - Exports (types):
    - `DomProgress`
    - `DomProgressStep`
    - `JunitFailure`
    - `JunitFileStats`
    - `JunitSummary`
    - `RunnerHarvest`
    - `RunnerHarvestInput`
    - `StuckBounds`
    - `StuckWorker`
    - `TestRunnerName`
    - `TestRunnerOutcome`
    - `TestStatus`
  - Exports (values):
    - `createDomProgress`
    - `DOM_BEAT_EVERY_MS`
    - `fileResults`
    - `formatDomProgress`
    - `formatLoopHeartbeat`
    - `JunitPathMismatchError`
    - `LOOP_HEARTBEAT_EVERY_MS`
    - `LOOP_STOPPED_AFTER_MS`
    - `parseJunit`
    - `parseLoopHeartbeat`
    - `readLatestTestStatus`
    - `readTestStatus`
    - `STUCK_BOUNDS`
    - `testFailureLines`
    - `withStuckFiles`
    - `writeTestStatus`
- Cli:
  - Uses:
    - `framework/cli/op-runtime.DirectOpFlight`
    - `framework/cli/op-runtime.followingFile`
    - `framework/cli/op-runtime.withDirectOp`
    - `framework/cli/test/main-standing.FailingFile`
    - `framework/cli/test/main-standing.mainSlug`
    - `framework/cli/test/main-standing.standingLines`
    - `framework/cli/test/main-standing.standingOnMain`
    - `infra/file-watcher.FileWatcher`
    - `infra/file-watcher.watchForCommand`
    - `infra/jobs/supervised-job.cliExecContext`
    - `infra/spawn/keeper.KeptChild`
    - `infra/spawn/keeper.spawnKept`
    - `plugin-meta/plugin-records.openRecordStore`
- Cross-plugin:
  - Imported by:
    - `debug/tests`
    - `framework/cli/await`
    - `framework/cli/test/main-standing`
    - `infra/deps/updates`
- Exemptions:
  - Exempts itself from:
    - `boundaries/no-platform-api` — `core/internal/test-status.ts` (debt)
    - `blocking-fs/sync-named` — `core/internal/test-status.ts` (sanctioned)
- Sub-plugins:
  - **`digest`** — The test digest: each test file's import-closure Merkle key plus its runner's inputs (plugin-records' module graph), the key a harvested `./equin test` verdict is stored under — and `./equin…
  - **`main-standing`** — Where a failing test file stands on main — the one notion of "already failing on main" (judgeFailure over the harvested verdicts: at the merge base's digest by majority, else main's own newest)…
  - **`record`** — The test harvest's file formats, as zod schemas: TestRunRecord (one `./equin test` run's per-file verdicts under their digests, written to the host-global test-runs dir) and CheckoutDigests…

<!-- AUTOGENERATED:END -->
