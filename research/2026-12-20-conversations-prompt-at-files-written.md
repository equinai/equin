# A launch's first prompt goes at files-written, its first tool call waits for the install

Task: task-1797772798-zessiw (under task-1797771984-8jffi4, "Diagnose slow conversation startup time").

## Context

conv-1797771984-pjjmhv took 120 s from request to first token. The agent's CLI was ready
at +14 s, in the checkout's written files, then sat idle for 105 s: the spawn
(`conversations/server/internal/spawn-job.ts`) types the launch prompt only once the
workspace's `prepare` returns, and `prepareWorktree` (`conversations/workspace/worktree/
server/internal/prepare-wait.ts`) returns only once the `worktree.prepare` run ENDED —
after dep-store (52 s), install (6 s), fsmonitor start (48 s) and index refresh (1 s).

Why the hold exists (research/2026-11-17-global-launch-and-build-latency-benchmark.md fix 6):
"guard hooks need node_modules, so the first tool call must wait for install". Nothing
finer than "the run ended" said "installed", so the prompt stood in for that gate — and
fsmonitor and the index refresh, which are only speed-ups, came along with it.

What needs the checkout's `node_modules` in a first turn:

- The PreToolUse guard (`guards/bin/guard.ts`, bootstrap builtins only). Missing install
  stamp → `CheckoutNotInstalledError` → main's guard runs, with a notice. Guarded, but
  not the checkout's own guard; a half-installed tree (no stamp yet) is the same case.
- `./equin`: its bootstrap's `ensureDeps` installs on a missing stamp — racing the prepare
  child's dep-store adoption and install. It only runs through the Bash tool, whose call
  passes the guard first.
- Nothing else: MCP is HTTP to the parent backend, the system prompt is composed in the
  backend, Stop / SessionStart hooks run main's durable checkout, the DB fork is its own job.

## Design

### 1. The install gate (infra/worktree) — the one fact "this checkout is being installed"

An exclusive flock on `<checkout admin dir>/install-gate.lock`
(`checkoutAdminDir`, infra/paths; inside the git dir, so no checkout carries it).

- `setupWorktree` takes it itself, right after the files are written and locked and
  BEFORE it calls `onWritten`, and releases it when `installCheckout` settled (thrown or
  not). fsmonitor and the index refresh run after the release. So "announce the files
  before gating the install" has no spelling: the caller never sees the gate.
- Held by the prepare child; the kernel drops it if the child dies.
- `checkoutInstall(path)` (new, read-only): `installed` (stamp `node_modules/.equin-deps`,
  gate free) | `installing` (gate held) | `not-installed` (no stamp, gate free).

### 2. The guard waits for the gate (guards/bin/bootstrap.ts)

Before `assertCheckoutInstalled`, the bootstrap takes the checkout's gate SHARED (blocking
`flockSharedSync`, already in the bootstrap; released at once). Free → no wait (one open
and flock). Held → the call waits exactly for the install, then judges with the checkout's
own guard. The gate released with no stamp (install failed, child died) → today's
backstop (main's guard + notice). Every Bash call (so every `./equin`) passes the guard
first, so it cannot race the install either. A hook still waiting at Claude Code's hook
timeout is blocked (`onFailure: "block"`), never run unguarded. File name pinned to
infra/worktree's by `bootstrap.test.ts`, like the stamp.

### 3. The spawn's prepare returns at "files written, install gated" (prepare-wait.ts)

New dep `installState()`. `prepareWorktree` returns once the files read `complete` and a run
holds the gate (`installState() === "installing"`) — not at the run's end. A stamp alone
(`installed`) counts only once a run of this spawn ended 0: a claimed spare and a resume carry
an older stamp their run re-installs under the gate (caught in review: the spare's stamp read
usable in the window before its gate was taken). Missing a short re-install's window costs the
wait for the run's end, as before. On a replay (each wait suspends the spawn and re-walks the
loop) `request` is unknown until the loop reaches its memoized step, so the rule reads no
`request` (the first build of this change waited for the run's end on every replay).
Then the spawn types the launch prompt and hands the row over as today
(`typeLaunchTurn`, `handOverStarting`). A resume (files and stamp already there) requests
its run and returns once that run holds the gate. Before the files, the loop and its retry ladder are
unchanged; the `moved` recheck also watches the install state.

After the return, the run is no longer the spawn's business: a failed install dead-letters
the run (loud, built-in ledger) and the agent's guard falls back to main's with a notice
naming the missing install (and `./equin` installs it). Same for a superseded run between
its death and its re-run.

## Not changed

- The agent still starts at `filesReady` (no prompt), and the row stays `starting` until handover.
- fsmonitor / index refresh still run in the child, after the gate's release; the refresh
  publishes by compare-and-swap, so an agent writing the index meanwhile makes it `index-changed`.

## Verification

- Unit: prepare-wait.test.ts (returns at installing; not at not-installed; resume
  requests first), an infra/worktree test that `onWritten` runs with the gate held and
  it is released after the install (and on a throw), bootstrap.test.ts (waits on a held
  gate; constants pinned).
- Build, then two launches on this build (cold: spares drained; spare): marks from
  `conversations_ext_launch`, `conversation_turns.submitted_at`, and the transcript's
  first tool_result. Host load stated.
- A first tool call issued during the install: the guard's wait shown (hook timing in
  the transcript / guard log) and its verdict from the checkout's own guard.
