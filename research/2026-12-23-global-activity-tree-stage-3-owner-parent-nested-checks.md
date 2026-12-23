# Activity tree, stage 3: who started it, what it is part of, and what a nested check does

Stage 3 of [`2026-12-22-global-activity-tree-live-op-phases.md`](2026-12-22-global-activity-tree-live-op-phases.md),
after [stage 2](2026-12-23-global-activity-tree-stage-2-waits-record-themselves.md).
Asked by the user (task-1797980316-h4pce9). Status: approved, trimmed
(no steps for `e2e` and `script`; their script's name instead).

## Context

The same run is recorded in several places. The question is which of them are
worth unifying. Measured on this machine; 7 days unless said otherwise.

| Record | What it holds that the op log lacks | Cost of keeping it apart |
|---|---|---|
| `supervised_job_runs` | the lock, retry and exit state of a job | jobs run by worktree backends are not in main's panel: about 260 runs, 85 min. Slot waits: 1 min |
| `build-profile-<id>.json` | about 6,300 per-check spans, file calls and memory per span | none: all 1,743 spans also recorded as op steps have the same length, to the millisecond (26 builds, half a day) |
| `build-progress.jsonl` | enter / leave of every span, on disk before the span runs | none measured; the build lock, the install and `await` judge a stall by it |
| `check-progress.jsonl` | each check as it settles, for a nested pass too | a push's pass carries no run id, so it cannot be joined to its push |

What is really missing:

| Gap | Size |
|---|---|
| Ops equin starts, not marked as such | 827 ops, 1,200 min: main's builds 332, fullscreen budget 327, check jobs 168 |
| A nested check is one opaque step | 61 of 159 build min, 26 of 48 push min (half a day, stage 1 writers) |
| `e2e`, `test`, `script` time in no step or wait | 126 of 217, 25 of 133, 11 of 11 min (half a day) |

## What moves

1. **Who started an op, and its parent.** `requested` and the summary gain an
   optional `startedBy` (`agent`, `user`, `equin`) and `parentId` (a job run or an op).
   - One env entry carries it. The supervised-job supervisor sets it on every
     child, from the job's declaration (a run a person asked for says `user`).
     An op replaces it with itself for the processes it starts.
   - A conversation id always wins: the op is the agent's. So an entry inherited
     by a long-lived process cannot relabel an agent's work.
   - Neither present: stored as not known, never guessed.
   - Not `opportunistic`, which changes lane and priority.
2. **A nested check reports to the op it runs in**, over stage 2's socket: its
   count, and as a step `check/<id>` each of its last three checks that keeps it
   waiting 10 s. (First built as every check of 10 s or more: 31 steps and 22 KB
   for one build, about 40 MB a week. Over 199 past passes the last-three rule
   gives 0.22 steps a pass instead of 15.5.) No phase
   lists that group, and sums over steps skip it, like `waiting/`. The parent
   stays the only writer of its lines. A push hands its id down as the run id.
   The count goes with the child: a `count` whose total is 0 says so
   (older readers show it as "0 of 0" until the build's last open step ends).
3. **Three coarse steps for `test`**: `bun:test`, `vitest`, `harvest`. `e2e` and
   `script` get none, since one step around the whole run explains nothing: they
   record the script's path once, as an optional `subject` on the op.
4. **Then the panel**, in a second push once the panel's own redesign has
   landed: what equin started goes to Background, main's builds included.

## What stays, and why

- **Supervised jobs keep their table.** It is their lock and retry state, so it
  would stay beside any op record. A new op kind is unsafe: a reader on older
  code turns an unknown kind into `build`, so jobs would show as builds there.
- **The build profile and both progress logs**: see the table. Their readers
  work, and moving them would put 6,300 lines in the log per half day.
- **Backup, release and deploy ledgers**: 9 runs in 7 days, shown by their apps.

## Compatibility and volume

- No new event, op kind or wait kind. Older readers ignore an unknown field and
  show an unknown step name; older parents skip an unknown socket line.
- New nullable columns in `op_log_ops`, by migration through `./equin build`.
- The log takes about 24 MB in 7 days. Estimate: +0.5 MB for 1, +4 MB for 2 (a
  count every 5 s of about 1,950 builds and pushes, 2.6 KB in a measured
  one-minute pass), +1 MB for 3 (the test steps and the script paths).

## Failure cases to test

Malformed or stale env entry; an agent's op under an inherited entry; parent
already ended; socket gone, or an older parent; check child killed mid-check;
count not left behind once the pass ends; log unwritable; an old line and an old
row read as not known; push stats unchanged by `check/` steps; a job whose child
is an op shown once. Each must leave the op's exit code unchanged.

## Critical files

- `op-log/core/internal/{types,fold,phases}.ts`, `op-log/cli/internal/profiler.ts`
- `op-log/plugins/op-store/{core/internal/schemas,server/internal/tables,server/internal/store}.ts`
- `packages/wait-record/core/internal/{protocol,serve,parent}.ts`, `packages/started-by` (new)
- `infra/launcher/env-names/core/internal/env-keys.ts`
- `infra/jobs/supervised-job/server/internal/{define-supervised-job,run/supervisor}.ts`
- `framework/cli/{op-runtime/cli/direct-op,op-runtime/cli/check-subprocess,check/cli/run,test/cli/run,run/cli/run,push/cli/land}.ts`

The panel (`op-status`) is not touched by the first push: another agent is
editing it.

## Verification

Unit tests above, affected suites, `./equin build`, `./equin check`, then this
change's own build and push read back from `op_log_ops`: count and slow checks
seen live, main's next auto-build and budget run marked `equin` with their job.
Independent Opus review before the push.
