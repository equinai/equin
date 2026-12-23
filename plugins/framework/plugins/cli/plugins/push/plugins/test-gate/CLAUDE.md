# test-gate

**Disabled: `./equin push` does not call it** (task-1797887316-f92tyr, at the
user's request: a `bun.lock` change made every push run the whole suite).
What follows describes the gate as it ran.

The push's test gate: `./equin push` (worktree mode) runs the tests its change
affects and refuses a change that newly breaks one. Design and measurements:
[`research/2026-11-23-framework-push-affected-tests-gate.md`](../../../../../../../../research/2026-11-23-framework-push-affected-tests-gate.md).

Why: between 11-12 and 11-20 about two persistent test breakages a day landed
on main, each from one commit in a different plugin from the test it broke.
Agents run the tests they think of; nothing ran the tests the change reached.

## What it does, in order

1. **Refuses a dirty tree** — its verdicts are about HEAD's tree only.
2. **Affected = the test digest moved** between the merge base with local
   `main` and HEAD (`test/plugins/digest`: the file's whole import closure, its
   runner's inputs, the npm resolutions, the Bun `mise.lock` pins), or the
   file is new. The Bun is each side's PIN, never the Bun computing the
   digests: both sides are digested in this one process, so keyed by the
   running Bun a change moving only `mise.lock`'s bun gave identical digests
   and ran no test (task-1797871548-o0yjs7). Such a change now moves every
   digest and runs every test. The base is read
   from git objects (`commitSnapshot`), never the working tree; its `root`
   names the commit, so plugin-records' producers read their own code from the
   running checkout rather than keying it by the past tree's version of it.
3. **Reuse**: a file whose newest conclusive verdict at its HEAD digest — any
   checkout's harvested run, usually the agent's own — is a pass that ran at
   least one case is not run again.
4. **The worktree's database is set up for HEAD's code first**
   (`cli/internal/schema.ts`). Suites that drive the checkout's own database
   run on whatever schema it holds, and only its owner — the serving
   backend, at boot — sets it up, so it holds the migrations of the code its
   backend last booted. On 2026-12-01 a push rebased onto a main that added
   `task_handoffs`, take.test.ts failed with `relation "task_handoffs" does
   not exist`, and the gate blamed the change (task-1796166527-kvarst). Now
   when the ledger lacks a migration of HEAD's files (`pendingMigrationFiles`,
   the boot verifier's read), the gate restarts the checkout's backend
   (`restartBackend`: a deploy start, `./equin build`'s restart step without
   the build). It boots HEAD's code, its schema layer applies them as the
   owner (the last contract deferred, as always), and it answers once that
   committed. The gate never runs the migration runner itself: it does not
   own a database a backend serves. Whatever the restart answered (a late or
   ambiguous answer included), the ledger read again decides. Refused only
   when the migrations are still missing then: no backend registered (never
   built: run `./equin build`), the gateway down (the user's `./equin start`),
   or HEAD's backend failing to boot here. Side effect: the push leaves the
   worktree's backend on HEAD's code while its web dist stays the last
   build's.
   **Only when a test to run can drive that database** (`cli/internal/db-reach.ts`):
   its import closure — static and dynamic — loads `db`
   (`WORKTREE_DB_MODULE`, the database plugin's driver module; the gate throws
   if it moved). A `createTestDb` throwaway or a suite opening a named
   database does not need it. Otherwise the schema is neither checked nor set
   up: on 12-04 three pushes from worktrees never built were refused here,
   one over a single guard test (task-1796417536-ht7b21); about 1 test file
   in 10 loads `db`. The same rule holds the merge-base run's fork check
   (step 6). Blind spot: a process a test spawns can reach the database
   without its file loading `db` (the digest's blind spot too).
5. **One `./equin test <files>`** over the rest. Its results are read back from
   the harvest (`test-runs` records), never from its exit code: the new records
   whose `treeHash` is HEAD's tree (the run it led, or the identical in-flight
   run it joined). A file with no such verdict, or a `not-loaded` one (the
   runner never reached it), refuses the push (`NO VERDICT`) — a wedged runner,
   a failed harvest, an edit mid-run — never an assumed pass. A pass with zero
   cases (every case skipped here) is accepted at HEAD but never reused.
   An unreadable file in the shared records dir is named and left out, so one
   truncated write cannot refuse every push on the machine.
6. **Each failing file is judged** (`judgeFailure` from
   `test/plugins/main-standing` — the one notion of "already failing on main",
   shared with `./equin test`; per file, never per case):
   - not at the merge base → new;
   - verdicts at its merge-base digest (any checkout; `not-loaded` ignored — an
     interrupted runner leaves it for every file it did not reach) → by
     majority, a tie counting as failing. Only a FAILING majority settles the
     file (pre-existing). A passing one never refuses on its own: the digest
     leaves out the host (tzdata, locale, OS, installed binaries), so a pass
     recorded before the host changed would blame the host's break on the
     change — on 2026-12-01 a macOS tzdata update broke
     `wall-clock.test.ts` on every checkout, and a pass from the night before
     refused an unrelated push (task-1796124815-r9h3s7). Such a file is
     re-established like the next case;
   - **no verdict there, or only a passing one → the gate establishes one on
     this host now** and judges on that run alone — the records of the
     scratch checkout's own namespace: older verdicts at the same digest
     cannot outvote it, nor can another checkout's run finishing meanwhile.
     When that run fails where recorded runs passed, the file is settled as
     pre-existing with a WARNING naming the overruled passes (the host
     changed, or the test needs what a fresh checkout lacks — then the change
     may still break it), and its "Not blocking" line prints the gate's own
     judgement, never one re-made over every record. Every such file runs
     with `./equin test` in a throwaway detached checkout of the merge base
     (`cli/internal/scratch-checkout.ts`: `infra/worktree`'s crash-safe add,
     deleted afterwards; ~1.5 min with its install) — then it is judged again
     on that run's own records (its unique namespace), each file
     under the digest the run recorded (`ownRunDigest`) — never re-found under
     the base digest the gate computed. When a digest folded in the Bun that
     made it, the scratch checkout (on the base's own Bun) keyed its run apart
     from the gate's base digests (on HEAD's), and a Bun upgrade's every
     failure was refused as `NO VERDICT AT THE MERGE BASE`
     (task-1797870673-f5t0q7). Digests name the pinned Bun now, so the keys
     agree; a base pinning none is keyed by the Bun that ran it.
     The checkout gets a database forked from main's (`./equin db fork`, as
     every agent worktree starts with), so suites that drive the checkout's
     own database do not fail there for want of one; its namespace is stamped
     first, so a killed push leaves it to the worktree reaper. That fork holds
     main's last boot's ledger: when it lacks a migration of the merge base
     (main's build has not applied it yet, or failed) and a file to run there
     loads `db` (step 4), the run is not made —
     a failure of the base's schema would settle a break this change made as
     "already failing" — and the push is refused, saying to re-run once main's
     build succeeded. Still no
     verdict (`NO VERDICT AT THE MERGE BASE`) refuses the push. Because that
     checkout's environment is fresh, a failure there settles the file as
     pre-existing only when it failed every case that fails here; a case
     failing only here makes it a suspect (step 7).
   Main's own newest verdict at another digest (`judgeFailure`'s last rung,
   `restsOnMergeBase` false) never decides here: on 2026-11-23 the idle
   runner's last verdicts were from 11-21, two breakages had landed since,
   and the gate refused an unrelated push on them as "passing on main".
   Pre-existing failures are printed loudly, with main's `test-failing` report
   (and task, if any) for each (`standingLines`) and any failing case no run on
   main saw fail — a warning, not a refusal.
7. **Each suspect runs again on its own** (its own runner process). Passing
   there = another file's state leaked into it in the shared bun process: a
   warning, not a refusal (both verdicts are harvested, so Debug → Tests shows
   it flaky). Failing again = refused, with the command that reproduces it —
   unless step 8 shows it a known flake.
   **A suspect for the cases failing only here (`casesOnlyHere`) is judged on
   cases, at HEAD as at the base** (`core/internal/suspect.ts`,
   `reproducesSuspect`): a run here reproduces it only when it fails a case
   the base was not seen failing (any one, not only the first run's: a break
   hitting a varying subset is a break), or ran fewer cases (a crash
   mid-file), or names no case. A run failing only cases the base fails too
   counts as a pass, in this step and in step 8's reruns — the base's reruns
   already counted only the suspect cases. On 2026-12-18
   live-changes.test.tsx (5 s timeouts hitting a different subset of its
   windowed cases each run, at HEAD as at the base) was suspect for one case;
   a rerun here failed only a case the base fails too, counted as failing,
   and the push was refused.
   **An upstream update is judged against the release it merges too**
   (`core/internal/release.ts`, `failsAsInRelease`). Such a HEAD holds two
   codes the branch did not write: the merge base and the release
   (`releaseMergedSince`, `upstream/core`: the newest upstream release tag
   merged into HEAD that `main` lacks — the same read the format pass uses).
   Each file still refused here, when HEAD merges one, runs alone in a scratch
   checkout of the release; one that fails there every case failing here
   (the cases the merge base was not seen failing) is the release's: warned,
   not refused. On 2026-12-04 an update's first push was refused on ~100
   tests the release itself fails on that Linux machine, and the agent had to
   patch the gate inside the update (task-1796593216-8oqwv9). The release's
   checkout gets a fork of main's database, which lacks the release's own
   migrations whenever it adds some: a file that loads `db` is then not run
   there (named, and judged against the merge base alone). A run there that
   cannot be made leaves every file judged against the merge base alone.
8. **A known flake is not refused on two runs** (`core/internal/intermittent.ts`).
   When main already knows the file fails sometimes (its `test-failing`
   report is `open` / `regressed`, a run at the merge-base digest recorded a
   failure, or at some OTHER digest — neither the base's nor HEAD's — recorded
   runs from another checkout both passed the file and failed EVERY case
   failing here — this checkout's own earlier digests hold the change, and a
   case it breaks for good beside a flaky one must not borrow the evidence),
   the gate's one
   passing base run proves little. The last is the only evidence a file with
   a wide import closure gets: its digest moves on nearly every commit, so
   runs at exactly the base's code are rare, and main's runner reports only
   two failures in a row. On 2026-12-04 doc-rank.test.ts (one seeded case
   failing ~1 run in 8 in every checkout, main's and the gate's base runs
   included; 26 digests had shown it both ways, none had a report) refused a
   change to `infra/worktree`, which its closure reaches only through the
   server plugin registry (task-1796412352-kcasmr).
   Such a file runs alone up to `INTERMITTENT_RERUNS` (3) more times, stopping
   at the first pass:
   - one pass → warned as a known flake, not refused;
   - all runs fail → **the merge base runs it as many times too** (alone, in
     a new scratch checkout, stopping at its first failure). One base run
     failing a case that fails here (for a `casesOnlyHere` suspect: one of
     those cases, never one the base already failed) → warned as a known
     flake, not refused.
     Every base run passing → refused ("failed all N here, passed all N at
     the merge base"). One passing base run against N failing ones was not
     a comparison: on 2026-12-02, enrichment.test.ts (a race failing ~80 %
     of runs in every checkout, main's included, its report open) failed 5
     of 5 here, passed its one base run, and refused a change to a function
     it never calls (report-1796171001-alfjwi). Symmetric, a flake failing
     with any rate p refuses at most p⁵(1−p)⁵ ≤ 1/1024 of the time.
   A rerun with no verdict, or a pass that ran no case, does not count. A
   base failure naming no case (a load error) is no evidence; the gate's own
   scratch run failing at the base (a `casesOnlyHere` suspect) is. Only
   files about to refuse pay. A file nothing marks as flaky still refuses
   on two failing runs: the change may have made it flaky.

## Placement and known gaps

Before the push mutex: the gate is the slowest step (median ~2 min of test
time, ~17 min when the lockfile or the bun preload's closure moves — every
test), and every queued push would wait on it inside the mutex. No budget cap:
a cap would let exactly the wide changes through untested.

- It tests HEAD against its merge base, not the rebased tree that lands: a
  conflict with what main gained since is main's idle runner's to catch.
- The digest's blind spots are the gate's (files read from disk, spawned
  processes, env, `import.meta.glob`, …; `digest/CLAUDE.md`). Tests that scan
  the live repo are being made checks or synthetic fixtures instead.
- A test already failing on main can gain new failing cases unblocked (warned).
- A file this change makes leak state into OTHER files in a batch shows as a
  batch-only failure of those files: warned, not refused.
- A change that makes a known-flaky file fail MORE often passes when one
  rerun passes, or the base fails once in as many runs (warned); the flake's
  report task owns it.
- Only migrations are compared. The derived layer (views, rollups,
  triggers) a restart also rebuilds is not checked on its own: a worktree
  whose ledger matches HEAD but whose views are an older build's (main
  changed a view, no migration) still runs on them.
- The last migration group's contract (a dropped column, a new constraint)
  runs only after the restarted backend's predecessor drained, so it may not
  have run when the tests start: a test of exactly that contract can still
  fail at HEAD for the schema. The ledger read counts it as applied, as boot's
  own verifier does.
- The merge base's fork may hold migrations main gained after the merge base
  (main moved while the gate ran): a superset, which the base's code ignores.
- `--from-main` is not gated.
- Only Bun is keyed of the pinned toolchain. Go, Rust and uv reach a test
  only through a process it spawns (the digest's blind spot), so a change
  moving only their pins runs no test.
- A run on a Bun other than its checkout's pin (mise missing, its install
  failed) is not harvested: its verdicts would be filed as the pin's.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The push's test gate: before the push mutex, run every test file whose test digest moved since the merge base (a pass already recorded at the same digest counts), and refuse the push when one newly fails — telling a test that already fails on main (its verdict at the merge base, established by running it there in a scratch checkout when none is recorded) from one this change broke, and a batch-only failure (passes when run again alone) from a real one.
- Cli:
  - Uses:
    - `debug/tests/failing-report.KnownTestReport`
    - `debug/tests/failing-report.readKnownTestReports`
    - `framework/cli/test/main-standing.listTestRunOpIds`
    - `framework/cli/test/main-standing.mainSlug`
    - `framework/cli/test/main-standing.readTestRunRecords`
    - `framework/cli/test/main-standing.standingLines`
    - `framework/cli/test/main-standing.standingOnMain`
    - `plugin-meta/plugin-records.openRecordStore`
    - `plugin-meta/plugin-records.OpenRecordStore`
  - Exports (types): `TestGateResult`
  - Exports (values): `runTestGate`
- Core:
  - Exports (types):
    - `CaseSuspicion`
    - `Intermittence`
    - `MainReport`
  - Exports (values):
    - `affectedTests`
    - `describeIntermittence`
    - `failsAsInRelease`
    - `flakedAtOtherCode`
    - `INTERMITTENT_RERUNS`
    - `knownIntermittence`
    - `ownRunDigest`
    - `reproducesSuspect`

<!-- AUTOGENERATED:END -->
