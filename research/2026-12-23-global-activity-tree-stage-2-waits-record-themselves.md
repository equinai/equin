# Activity tree, stage 2: what makes something wait records the wait

Stage 2 of [`2026-12-22-global-activity-tree-live-op-phases.md`](2026-12-22-global-activity-tree-live-op-phases.md).
Asked by the user (task-1797980307-phapjz).

## Problem

An op's waits are recorded by its callers: `profiler.waitStart`, `wait`,
`grantHooks` around each lock. A caller that forgets leaves a hole nobody sees.
Holes exist today (below).

## Inventory (op log, 2026-12-16 → 12-23)

Recorded today, by the caller:

| wait | minutes in 7 days | longest |
|---|---|---|
| host CPU / e2e slot (test, build, check, e2e, push) | 7,083 | 2,533 s |
| push mutex | 421 | 1,497 s |
| duress gate | 22 | 215 s |
| in-flight twin (check, test) | 16 | 198 s |
| build lock | 7 | 386 s |

Recorded by nobody in the op log (measured from build profiles and transcripts):

| wait | minutes in 7 days | longest |
|---|---|---|
| a build's frontend waiting for units of its own grant, held by its check pass | 219 | 1,316 s |
| type-check worker slot, inside a build's nested check | 51 | 800 s |
| type-check worker slot, other checks | 18 | 679 s |
| type-check waiting for units of its own grant | 6 | not split |

Not measured, since nothing records them: install lock, optional-dependency
install lock, web-artifacts lease, main-slot leases, deploy lock,
plugin-records writers line, one check waiting for the same check of another
run, `layout-geometry`, `heavy-read` and the other small pools.

Time inside operations covered by no step and no wait: e2e 4,381 min (75 %),
push 2,916 (63 %), test 2,507 (41 %), build 2,492 (50 %), script 470 (100 %),
check 29 (1.7 %). Nearly all of it is ops that recorded no steps (written
before stage 1, or kinds that have none), so it is mostly missing STEPS, not
missing waits. This stage can explain about 294 of those minutes, plus the
unmeasured rows. The rest is stage 4's.

## Design

**One seam, `packages/wait-record`**, a leaf with no npm package. A primitive
that is about to make its caller wait says so:

```ts
const wait = askWait({ kind: "slot", pool: "push", priority });
wait.blocked(reason);       // it could not be had at once
wait.promoted();
wait.end("acquired");       // or "aborted" / "cleared"
```

With no op around, `askWait` returns one shared object that does nothing. An
error in a recorder is said once and recording stops; it never reaches the lock.

**The primitives call it**, so a caller has nothing to pass:

| primitive | covers |
|---|---|
| `host-semaphore` | every host pool, and the per-repository push lock |
| `checkout-lock` | build lock, install lock |
| `single-flight` | identical runs, identical checks |
| the duress gate | agent builds |
| `Grant.run` | waiting for units of the op's own grant |
| `infra/deps` lock | optional-dependency installs |
| `waitForFlock` | every other cross-process lock, named by its path |

A primitive built on `waitForFlock` or `ticket-line` passes its own wait as
`within`, so one wait is recorded once.

**`createOpProfiler` is the recorder** while its op runs:

- The waits the log already has a kind for keep their events (`push-mutex`,
  `host-grant`, `build-lock`, `duress-valve`, `in-flight` before `granted`).
  One got at once is still one lone `wait-end`: the push stats need it.
  While another wait is open it is in the terminal only, since any `wait-end`
  closes the reader's open wait.
- Every other wait, and any that starts while one of those is open, is an
  ordinary live step named `waiting/<what>`. No phase lists that group.

So **the log format does not change**: old readers show a step they know no
phase for, old lines read as before, no migration. A new `WaitKind` was
rejected: old readers index their own table by it and would break.

**Child processes** (a nested check, a push's land phase, a script) report to
the op over a unix socket named in the env. The op stays the only writer of its
lines. The op closes a wait when the child's connection ends, so a killed child
leaves none open. The socket goes with the op, so a leftover descendant records
nothing. An op started inside another op records its own waits.

**Bounds.** A `waiting/` step is recorded only once it has lasted 1 s, and at
most 200 per process.

**Never fails the work.** `wait-start` / `wait-end` join steps and counts: a
line that cannot be written is said once. The terminal still holds every wait.

## Left out

- **Waits under 1 s**: noise.
- **In-process mutexes and semaphores** other than `Grant.run`: no other
  process is involved; what they wait for is the op's own work.
- **`Grant.run` in `test`**: the runner queues every file by design.
- **Locks inside test runners**: suites exercise locks as their subject. Their
  sealed environment does not carry the socket.
- **Locks before the op exists** (install lock in the CLI bootstrap): a push has
  them in `boot`. A nested command's install lock is recorded.
- **Waits on a daemon** (Postgres, a backend's boot, a deploy): not locks. Stage 4.

## Tests

Recorder throws; log unwritable; child killed mid-wait; op gone before the
child; malformed child line; two waits at once; cancelled acquire; under 1 s;
over the cap; no op; real pool, flight and checkout lock recorded once. Then
`post-rebase-handoff.ts`.

## After (2026-12-22/23, this change's own runs)

| kind | runs | minutes | in no step or wait | waits newly named |
|---|---|---|---|---|
| build | 3 | 13.0 | 0.0 | 8 waits, 3.4 min |
| push (in a clone) | 4 | 4.9 | 0.0 | 5 waits, 1.4 min |
| check | 5 | 8.1 | 0.2 | none |

In the same hours, ops of checkouts without this change had almost no unexplained
time either (builds 0.4 of 68 min): stage 1's steps already cover it. So these
waits were not missing time but time counted as WORK, inside the step that
waited. The week's large unexplained totals are from before stage 1, and from
`test`, `e2e` and `script`, which have no steps.

Seen for the first time: a build's or push's wait for its own grant units, for
`layout-geometry` and for a type-check worker slot, all in child processes.
