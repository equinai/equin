# call-handoff

An op an agent runs in a Bash call — `build`, `push`, `check`, `test`,
`deps upgrade`, in the foreground or the background — made unable to die at the call's time limit,
whenever and however that limit comes, a sleeping Mac included.

## Why

The harness ends a call at its `timeout`: 600 s in the foreground, at most 2 h
in the background. It does so by killing the call's whole process tree, and
the limit runs on the **wall clock** — a Mac that sleeps through it fires it
the moment it wakes. An op that is a descendant of the call dies with it,
however little of its time was awake:

- On 2026-11-22 (on battery, the Mac asleep most of every hour) four agent
  builds were SIGTERMed at 31, 61, 121 and 121 min of wall clock after 0.9,
  0.5, 2.4 and 1.0 min awake (op log: `build-1795314400-qbng8n`,
  `-1795322586-osbieh`, `-1795343567-5hlm5g`, `-1795344567-lbj1mk`); a build
  needs about 10 min awake. Their agents read "stopped at the 2 h limit, do not
  restart" and parked the work.
- A foreground `check` / `test` is killed at 600 s with `Command timed out` and
  nothing else: no task id, no verdict.

A `setsid` / own-process-group child does not escape: measured 2026-11-24, the
harness's kill reached a `setsid` grandchild of a background call; a child
re-parented to launchd (its parent gone) survived.

## How

1. The `call-deadline` guard (tooling/guards) sees a call running a hand-off op
   (`HANDOFF_COMMANDS`: a call whose positional words start with one of an
   op's command paths — `deps upgrade npm` runs `upgrade`), raises a foreground call's timeout to 600 s (a background
   one is at 2 h already, `background-timeout`) and exports
   `EQUIN_CALL_DEADLINE` = now + timeout − `HANDOFF_MARGIN_MS` (60 s).
   A call that is one bare `./equin push …` gets the same instant as the
   push's first argument (`callDeadlineArg`: `--call-deadline=<ms>`), which
   `bin/cli.ts` turns back into the variable before commander parses
   (`adoptCallDeadlineArg`), because an `export` in front of a push makes it
   run inside the Agent Bash sandbox (launcher/agent-sandbox). This is a
   contract across versions: the guard that judges a checkout is that
   checkout's own, or main's while it installs, so a checkout whose CLI is
   older than the argument (before 2026-12-20) can get it from main's guard
   and refuse it as an unknown option. Rebase the checkout.
2. The CLI mapper (`cli/bin/register-commands.ts`) **takes** the deadline in
   every command (`takeCallDeadline`: read, then removed from `process.env`),
   and on a hand-off op's command — its exact path, `handoffOpOf(path,
   "exact")` — calls `runHandedOff` instead of the action. The deadline is the call's, for the commands the call runs, never
   for what they spawn: a command that is no hand-off op used to pass it on,
   and on 2026-12-14 `./equin deps upgrade`'s gates (`./equin test` /
   `check`), run in a call that also ran a `build`, handed themselves off at
   it and exited 70 — the upgrade aborted after ~1 h of gates. A child of an
   `./equin` command lives or dies with that command, whose own hand-off
   already decides that.
3. `runHandedOff` re-runs the same argv **off the call**: through
   `cli/internal/op-wrapper.ts`, whose `detach` role (a session leader) starts
   the `wrap` role and exits, so `wrap` and the op under it are re-parented to
   launchd. `wrap` writes the op's `{ code, signal }` to a status file when it
   ends, however it ends. Output goes to a temp file the launcher streams to
   its own stdout; the deadline was taken in step 2, so nothing below the op
   hands off again. `OP_HANDED_OFF` names the op's owner — the agent's Claude Code
   process (`CLAUDE_PID`) — and its orphan guard follows that pid.
   - The op finishes in time → its exit code is the call's (from the status
     file). Indistinguishable from running in place.
   - The deadline comes first → print the hand-off (`./equin await <op>`, the
     output file), exit **70** (`await`'s "still running"), leave the op
     running.
   - A signal reaches the launcher **at or past the deadline** → that is the
     harness's own limit (after a sleep it fires on wake, possibly before the
     launcher's timer): same hand-off. A SIGKILL that leaves the launcher no
     handler costs only the notice — the op is out of the call's reach, and
     `wrap` judges a launcher gone past the deadline the same way.
   - A signal **before the deadline** (Esc, TaskStop) → SIGTERM the op's
     group, as an in-place op would have died: a hand-off is the limit's
     answer, not an interrupt's (`isCallLimitSignal`, the one judgement).
     The launcher's handlers do it for a catchable signal; `wrap` watches the
     launcher's pid (every 2 s) and does it for every other way the launcher
     can die before the deadline — a SIGKILL, a crash.
   - The reader of the launcher's stdout goes away (`| head`) → streaming
     stops, the op does not: its output stays in the file.
   - The wrapper vanishes with no status (killed on its own) → the rest of
     the group is stopped, said so, exit 1; a 15 s heartbeat finds it, since
     the wrapper is no child to wait on.
4. A handed-off op ends (exit 140, its group with it, its grant released) once
   its owning agent is gone: `./equin await` is the agent's only handle on it,
   so nobody could ever read its verdict. Before that rule, a `./equin test`
   handed off under a `| grep | head` spun for 11 h on a cpu slot after its
   conversation had ended (2026-11-23).

The launcher is not an op: it writes no marker and takes no grant. The op is
the op, so `./equin await` finds it by its marker like any other.

`HANDOFF_COMMANDS` (`core`) is the one list both the guard and the mapper
read: each hand-off op with the command paths that run it (`upgrade`: `deps
upgrade` and its alias `toolchain upgrade`), so an op need not be a top-level
verb. An op on it must be an op (`OpKind`) whose command writes a marker
(`withDirectOp`), or `./equin await` has nothing to find. `upgrade` joined on
2026-12-14: a dependency upgrade (two full check + test rounds, plus probes,
unbounded by design) was killed at the 2 h background limit, its suites run one
file at a time on a paging host (37–44 min each, against 10.5 min calm).

`FOREGROUND_OPS` is the subset `background-ops` lets run in the foreground
(`check`, `test` — `build` / `push` would hand off on most runs).

A checkout runs its own guards with its own CLI (main's guards judge only
while a checkout's own fail to load), so the env name could change with no
transition: a checkout not yet rebased uses the old name on both sides.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Op hand-off: a build / push / check / test an agent runs in a Bash call — foreground or background — runs off the call (re-parented, so the call's wall-clock time limit, which a sleeping Mac reaches on wake, cannot kill it), streams its output like any command, and at the call's limit hands itself off — still running — exiting 70 naming `./equin await <op>`.
- Cross-plugin:
  - Imported by: `framework/tooling/guards`
- Exemptions:
  - Exempts itself from: `watcher-safety/no-raw-fs-watch` — `cli/handoff.ts` (sanctioned)
- Core:
  - Exports (types): `HandoffOp`
  - Exports (values):
    - `CALL_DEADLINE_FLAG`
    - `callDeadline`
    - `callDeadlineArg`
    - `callDeadlineOfArg`
    - `FOREGROUND_OPS`
    - `HANDOFF_COMMANDS`
    - `HANDOFF_OPS`
    - `handoffOpOf`
    - `isCallLimitSignal`
    - `isForegroundOp`
- Cli:
  - Exports (values):
    - `adoptCallDeadlineArg`
    - `runHandedOff`
    - `takeCallDeadline`

<!-- AUTOGENERATED:END -->
