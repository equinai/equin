# Activity tree: live phases and progress for every operation, and the panel that shows them

Asked by the user (task-1797892758-f3e11j). Approved: record live phases and
progress, then build the panel, then push. Prototype: `proto-1797892842-vh43nt`,
direction `board`.

## Context

The active-operations banner cannot say where a push is, and part of the time is
never recorded:

- A push has no row until it asks for the push lock. A push that fails before
  that leaves no record. Over 24 h, 913 of 1,644 push minutes were before the lock.
- Steps are written once, in the terminal record. Nothing live says "checks".
  Steps before the lock are stored at offset 0.
- Builds, tests and browser runs store no steps (0 of 1,089 runs in 24 h).
- Equin's own background jobs (database copies, installs, cleanups) take host
  slots but appear nowhere.

## The model (where this is going)

One concept, the **activity**: a name, a parent, an owner, a start, an end, and
what it waits for. An operation is a top activity; its steps are its children.

1. The launcher opens the top activity, not the command's own code.
2. A lock or a slot records its own wait; a caller cannot forget it.
3. Start and end are written when they happen. Live and finished read the same records.
4. Time no child explains is shown as *unaccounted*, never hidden.
5. A cross-check against the OS process table lists what runs with no activity.

This change delivers rule 3 in full, rule 1 for pushes, and one level of
nesting (operation → step). It extends the existing op log; it adds no second
log. Later stages, not in this change:

| Stage | What | Why later |
|---|---|---|
| 2 | Waits recorded by the lock / slot primitives themselves | touches every acquirer |
| 3 | Jobs, builds' own profile and check records become activities | three formats to migrate, old branches still write them |
| 4 | *Unaccounted* time in the detail pane, OS cross-check | needs 1–3 to mean anything |
| 5 | Delete the old formats | once no checkout writes them |

A test run of 4,000 files stays one activity with a counter, never 4,000 activities.

## Part A: recording

### Op log (`plugins/debug/plugins/profiling/plugins/op-log`)

What a writer types:

```ts
profiler.markRequested();                       // first line of the op
const n = await profiler.step("normalize-inherited", () => normalize());
profiler.progress({ done: 212, total: 318 });   // throttled by the profiler
```

- New v2 events `step-start`, `step-end`, `progress`. Older readers already skip
  unknown kinds, so mixed checkouts are safe.
- `step(name, fn)` brackets the work, so a step that never ends has no spelling.
  `recordStep` stays for work reported after the fact.
- `OpStep` gains `atMs`: wall offset from `requestedAt` (the precedent is
  `OpWait.atMs`). Absent on old rows. `startMs` keeps its meaning.
- `OpFoldState` gains `openSteps: OpenStep[]` and `progress: {done,total} | null`.
  A terminal closes both.
- **Phases are derived, not recorded.** `OP_PHASES` (core) is a closed table per
  op kind: ordered phases, each with a label, the step names and the wait kinds
  that belong to it. `phasesOf(state, now)` returns each phase's state (`done | running | waiting |
  upcoming`) and its time. Because it reads step names, finished pushes already
  stored get phases too, which gives usual durations from day one. An unknown
  step name maps to no phase and a test holds every step a writer uses in the table.

| Kind | Phases |
|---|---|
| push | Prepare (boot, commit, normalize-inherited) · Wait (push-mutex, host-grant) · Rebase (fetch, ff-main, rebase, one-commit, land-boot, normalize) · Checks · Publish (push-branch, push-main, ff-merge) |
| build | Wait (build-lock, host-grant, duress-valve) · Generate · Check · Bundle · Deploy, from the build spans' existing phases |
| check, test, e2e | no phases: a counter, or "running" when the total is unknown |

### Store (`op-store`)

Columns `open_steps` and `progress` (nullable / defaulted; migration by
`./equin build`). A live value gives **usual durations**: per kind and phase, the
median over the last 7 days of successful ops, and the median total per kind.
Recomputed when an op closes, not on every write.

### Writers

- **push**: `markRequested` moves to right after the liveness marker, so every
  push has a row, failed ones too. The rebase stub hands its start time to the
  driver, so the rebase and install before the driver's first line are recorded
  as a `boot` step and the op starts when the user typed the command.
- **push land phase**: its report file gains the step in progress; the driver
  watches the file and emits. The driver stays the op's only writer. Bump the
  hand-off version and keep reading the previous one.
- **build**: the span collector already brackets every span; it forwards them to
  the profiler, so no call site changes.
- **check**: progress from `onCheckDone` over the selected count. **test**: files
  done over files. **e2e**: cases when the script knows them, else none.

## Part B: the panel

Replaces the banner's list in `conversation-view/op-status`. Matches the
prototype's `board` direction in dark, light and phone widths, following
`prototypes/CLAUDE.md` § Matching an app to its prototype.

- **Top line** (folds the panel): this conversation's operation and its place
  or estimate. Folded, it also shows the operation's phases, named, with times.
- **Three groups**: Push queue (landing order) · Builds, checks and tests
  (running, then waiting) · Background ("run by equin itself, not by an agent").
- **Row**: title, progress, status in words, total time. Phased operations draw
  segments; the others one line. Waiting is hollow, running is blue, a phase
  past max(60 s, 3× its usual time) is amber. The own row differs by a light
  tint only. Hovering gives the reason and the time per phase.
- **Estimate**: usual time left of the pushes ahead. Shown only when every
  term is known; otherwise the place in line alone.
- **Background** rows: supervised jobs running now, from a live collection over
  `supervised_job_runs`, plus opportunistic operations (the idle test batch).
  Each job names itself in its own declaration, never in the panel.
- The list stays a DataView; the pure half (`op-lines.ts`) decides groups, order,
  words and segments, and holds the tests. Scripts now show too, in the second
  group, once they have run 10 s.

## Critical files

- `op-log/core/internal/{types,fold,parse}.ts`, new `phases.ts`; `op-log/cli/internal/profiler.ts`
- `op-log/plugins/op-store/{core/internal/schemas,core/internal/resources,server/internal/tables,server/internal/store}.ts`
- `framework/plugins/cli/plugins/push/cli/{run,handoff,land}.ts`, `push/scripts/rebase-first.sh`
- `framework/plugins/cli/plugins/{op-runtime/cli/profiler,build/cli/run,check/cli/run,test/cli/run}.ts`
- `infra/plugins/jobs/plugins/supervised-job/{core,server}`
- `conversations/plugins/conversation-view/plugins/op-status/**`

## Work split

1. **Recording core** (Opus agent): op-log, store, phase table, usual durations.
2. In parallel once 1 compiles: **writers** (Opus agent) and **panel + background jobs** (Opus agent).
3. **Independent review** (Opus agent, given the code and not our conclusions), fixes, push as one commit.

## Verification

- Unit: fold (live steps, progress, terminal closes both, old lines), profiler,
  `phasesOf` on real stored pushes, hand-off v1 and v2, grouping / order / wording / slow rule.
- `./equin build`, then a synthetic push, build and test (`op-status/scripts/synthetic-op.ts`)
  driven through every phase, read back from the row and the panel.
- `compare-diff.ts` against the prototype, light and dark; before/after pair.
- The real push of this change: its own row must show all five phases live.
