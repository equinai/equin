# push

`./equin push` — the one path work reaches `main`.

`cli/index.ts` is the data-only declaration (`-m, --message`, `--from-main`,
`--unattributed`);
`cli/run.ts` is the implementation, reached through the declaration's lazy
`import()` so no other invocation pays for the host-admission, worktree and
op-profiler barrels it pulls in.

## Rebase first: the branch's old code runs only as a git-and-sh stub

Before the rebase, a push runs the BRANCH's code, so a change on main to that
path breaks older branches' pushes. So `./equin` runs `scripts/rebase-first.sh`
for `push` before anything else, Bun included
([`research/2026-11-26-cli-push-rebase-first-stub.md`](../../../../../../research/2026-11-26-cli-push-rebase-first-stub.md)):

- It rebases the branch onto local `main` (no fetch), marks the result in
  `refs/equin/push-rebased/<branch>` and exits 10. The wrapper re-`exec`s the
  rebased `./equin` (install frozen, as in the land phase), so the bootstrap
  and the driver are main's code.
- Uncommitted work rides as a temporary commit and comes back uncommitted. A
  conflict or an interrupt aborts and restores everything; a conflict prints
  the resolution steps.
- It exits 0 and leaves the branch alone when: the branch contains main or
  has merges, it is `main` or a detached HEAD, a git operation is in progress,
  there is no committer identity, the tree is dirty with no `-m`, or `--help`
  was asked for.
- Driver side (`rebasedFirst`): while the ref is an ancestor of HEAD, a branch
  that contains main takes arm 3 (every commit re-stamped), not arm 1. A ref,
  not env, so a push refused after the stub (test gate, collision) still
  re-stamps on the retry. Cleared once the branch is in landing shape.
- The driver still fetches and rebases under the mutex. The land-phase
  hand-off covers commits that land in between.

**The stub may depend only on git and POSIX sh.** Anything more goes in the
driver.

- The `push:rebase-first-stub` check holds this: only `set -e`, the `cd` and
  the one line that reads the clock run before the stub in `./equin`, and the stub has no command that runs
  `bun`, `./…`, a repo path, `node_modules` or a sourced script.
- `scripts/rebase-first.test.ts` runs it in a bare temp repo with only git, sh
  and cat on PATH.
- Cross-version contract, like `cli/handoff.ts`: its exit codes (0 / 10),
  the ref, `EQUIN_PUSH_STARTED_AT` (below), and `EQUIN_SKIP_POST_REWRITE` (its rebase still runs the
  checkout's hooks and merge drivers, as any `git rebase` does).

## The op record: every push has one, from the moment it was typed

`cli/op.ts` (`openPushOp`) takes the liveness marker, writes `requested`, and
closes the record as the process exits.

- **It starts when the push was typed.** `./equin` reads the clock before the
  stub, keeps that first instant across its re-exec and hands it over in
  `EQUIN_PUSH_STARTED_AT`. The driver takes it out of the env
  (`cli/started-at.ts`), so no child inherits it, and records what ran since
  (the stub's rebase, the install) as the `boot` step. Absent or implausible
  (not a number, in the future, over an hour old): the op starts at the driver
  and has no `boot`.
- **A push that ends before the mutex has a row too.** `failed`: the pusher must
  change something first (no `-m`, a fix claim nothing can carry). `error`: it
  broke. What tells either from a push that contended is its missing
  `push-mutex` wait; the push stats count only pushes that have one. A refusal
  before the marker (attribution, a cited id, commit identity) has no row.
- **Every stage is a live step** (`profiler.step`), the land phase's included.
- **The `push-mutex` wait records its priority**, and its promotion: a sidequest
  push yields to main-track ones, so its place in the line counts those that
  arrived after it (`compareInLine`, op-log core).

## Publishing is asked about, not assumed

Before the mutex, push asks `infra/git/remotes` whether this checkout may write
to its remote (a cached `git push --dry-run` probe — read that plugin's
`CLAUDE.md` for how the answer is measured and when it is re-taken).

- **publish** — the flow below, unchanged.
- **local** — the steps that touch the network are skipped: the
  `fetch` + `merge --ff-only origin/main` at the start, and the one push of the
  branch and `main`. Everything else is identical, so local `main` still advances
  and still rebuilds itself. The reason is printed once, up front, so the
  difference is never silent, and the final line says nothing was pushed.

This is the ordinary state of a clone, not a broken checkout. The gate on the
*fetch* matters most: left in, it would pull another repository's commits into
the user's own `main` on every push, and break push for good the first time
their main diverged.

A push the remote REJECTS re-probes and records the answer
(`recordPushRejection`), because a rejection is newer evidence than the cache —
so a checkout that loses write access lands in local mode next time instead of
failing forever.

**Except GitHub's workflow refusal, which still lands.** GitHub refuses an
HTTPS push that changes a file under `.github/workflows/` unless the
credential may change workflows (the `workflow` scope — the default `gh auth
login` lacks it; SSH keys are never refused). An upstream release that edits
its release workflow hits this on every clone that publishes to its own
GitHub repo. It is not an access fact (the write probe still says yes, and
re-probing would say so), and only the user can grant it, in a browser. So
`execPublish` / `publishBranchAndMain` read git's output (`workflowRefusal`,
`infra/git/remotes`) and return it as `workflow-refused`: the land phase
still fast-forwards local `main` (it rebuilds; the update is
in use), and ends `Done locally … NOT pushed to <remote>` with the grant for
the credential GitHub named. Local `main` is then AHEAD of the remote, never
diverged, and the next push after the grant publishes its commits with its
own. Before the hand-off, the driver says when the push changes a workflow file
(`noteWorkflowChanges`), so the warning comes before the checks, not after.
Capturing git's output costs the live transfer progress of the remote
write: it is printed when it ends (spawn has no streaming form).

`--from-main` in local mode has no rebase at all (there is no `origin/main` to
replay onto), so the commit carries the push trailer itself
instead of receiving it from the rebase's `--exec`.

## No test gate

A push no longer runs the affected-tests gate (`plugins/test-gate`): disabled
at the user's request (task-1797887316-f92tyr) after a `bun.lock` change made
every push run the whole suite before the mutex (2026-12-21). The plugin is
kept, uncalled; main's test runner still reports a test that a landed change
breaks (`debug/tests/failing-report`).

## The critical section

Everything from the fetch onward runs inside `withPushLock`. The mutex is scoped
to the repository whose `main` it guards (`pushLockFor`): for the repository this
machine's main app is served from, it is the single slot of the `push` host pool
— `~/.equin/locks/push/slot-0.lock` — and who holds it and who queues on it
is read from the op log (the push's `push-mutex` wait and its `granted`), not
from the lock file. Any other repository (a second clone, an e2e's temp repo)
locks in its own git dir (`<common-dir>/<git lock dir>/push/`), so its push
never queues the machine's real pushes. Either way at most one push per
repository runs at a time, so two agents can never race on one `main`.

Before the lock, push asserts that the main worktree it will fast-forward
belongs to the same repository as the checkout it was run from (git common dir,
and no inherited `GIT_DIR` / `GIT_WORK_TREE` / `GIT_COMMON_DIR`). Inside the
mutex the order is load-bearing:

1. commit (only with `-m`) — a dirty tree without a message is refused
2. consume any merge marker this push did **not** produce
3. fetch (publish mode only), then **refuse if a local change in main's
   checkout collides with a path the merge will rewrite** (`assertNoMainCollision`:
   dirty or untracked paths ∩ (main → target ∪ target...branch)). This happens
   before anything reaches the remote. Unchecked, git's "local changes would
   be overwritten" abort came at the final ff, after the branch was already
   pushed. Dirt elsewhere does not refuse. Then ff `main` (publish mode only)
   and put the branch in landable shape
   — three arms, decided by `main..HEAD`:
   - **contains main** → *no rebase at all*; only the tip is amended with the
     trailer. The rebase exists only to make step 8's ff-merge possible, already
     true here, and it would **rewrite the merged-in upstream commits**: measured,
     upstream's own sha stopped being an ancestor of main, so the next
     `upstream merge` based below them and re-presented merged changes as
     conflicts. Cost, accepted: the ledger groups the tip alone.
   - **merge commits, but main moved past** → refuse, and say to `git merge main`
     in the worktree. Never fall through to the flattening rebase.
   - **otherwise** → `git rebase main --exec <stamp>`, unchanged.

   Then, **with `-m`, the branch's own work lands as ONE commit**
   (`cli/one-commit.ts`): `git reset --soft main` (the branch contains main
   here, so its tree is kept whole) and one commit with `-m`, every landing
   trailer, and every `Equin-Conversation` the replaced commits named (the
   pusher's first; the ledger reads the first). The change is the branch's
   tree and `-m` is its message; any other commit of its own is scaffolding.
   Replayed one by one, an agent's temporary commit (made to carry uncommitted
   work through `git rebase origin/main`, as the stub's conflict message says
   to) reached main as its own: `8a3f738eab` "wip: mail done all + pins"
   (task-1796142280-ja8c2o).
   - Lands as it is: a branch with merge commits, or one holding a commit
     reachable from a remote's main or a tag — an upstream update, which
     `upstream merge` may fast-forward with no merge commit. Rewriting it
     would take upstream's shas off main (arm 1's reason).
   - Commits that add up to nothing land nothing. Authorship becomes the
     pusher's.
   - Without `-m`, commits land as they are (a person's own, curated by
     hand). So **an agent's push (`EQUIN_CONVERSATION_ID` set) without `-m` is
     refused** when the branch has linear commits of its own, before the test
     gate.

   Then, **a fix claim must land on a commit** (`cli/fix-claim.ts`). Trailers
   ride only the commits a push lands, so a push naming a report that lands
   none — a clean tree already equal to main, or every commit dropped by the
   rebase — used to print "Done" with the claim silently dropped. Now a
   `--report-fixed-by`-only push gets an empty commit of its own (its `-m`,
   every landing trailer; no `-m` is refused), and a `--fixes-report` push is
   refused (landing nothing, it cannot be the fix). Decided after the rebase,
   so nothing replays or drops that commit; `--from-main` runs the same step
   after its own rebase (local mode: only step 1's commit counts).
4. **hand off to the land phase** — steps 5–8 run in a child on the REBASED
   code (below), inside this mutex and grant
5. install what the rebase brought in — the land phase's own bootstrap
   (`ensureDeps`, frozen through `EQUIN_FROZEN_LOCKFILE`), before its code loads
6. `normalizeGeneratedArtifacts(…, { force: true })` — re-derive and amend
7. `check --scope tree` in a subprocess, handed the section's grant (below)
8. push the branch and the remote's `main` in one `git push --atomic` (publish
   mode only, below), then ff local `main` — **remote first**. The mutex serializes this
   machine's pushes, not every writer of the remote (a GitHub web edit, another
   clone). With local `main` advanced first, a remote that moved in between
   refused the push and left local `main` holding a commit the remote never got:
   diverged, inherited by every new worktree, and the next push failed at its
   `--ff-only` pull. Now the remote's non-fast-forward refusal is the atomic
   gate; `publishBranchAndMain` tells that race (local `main` untouched, re-run) from an
   access refusal (re-probe, as above) and from GitHub's workflow refusal
   (local `main` still moves — above).

**The branch and `main` go in ONE push** (`cli/remote-write.ts`). They hold the
same commit, and were two pushes only by history (local `main` used to be
merged between them). The second sent no objects and relied on the ones the
first had just sent: on 2026-12-23 GitHub refused it with `missing necessary
objects`, seconds after accepting the branch. `--atomic`, so a refused branch can
never leave the remote's `main` moved under a push that reports failure. A
remote without atomic pushes gets the two in turn, branch first. A refusal is
printed with the remote's own reason (`describeRejection`), never a guessed one.
A push with no success report is first checked against the remote's `main`
(`remoteMainAgainst`): when it holds the commit, only the reply was lost, and
the landing goes on.

**The branch's lease follows what this checkout sent** (`cli/branch-lease.ts`).
A bare `--force-with-lease` takes its expectation from the remote-tracking ref,
which git writes only when it saw the push succeed. A connection that drops after
the server accepted the push (`RPC failed; curl 56`) left the branch on the
remote with no tracking ref, and every retry was refused as `stale info`. Now
each commit is recorded under `refs/equin/push-attempts/<branch>/<sha>` before git
sends it, the remote tip is read (`ls-remote`), and the push leases on that exact
sha when it is absent, the tracking ref, or one of this checkout's recorded
attempts. Any other tip is someone else's: the push is refused naming the
commit (author, subject) and the two ways on. The records are cleared once
git sees the push succeed. Never "fix" a stale lease with a blanket fetch before the
push: that would accept a branch someone else moved.

**Steps 3–8 run under ONE interactive CPU grant**, taken by `withPushLock` as
the first thing inside the mutex and passed to its body (and from there to the
check subprocess). Every queued push waits on the holder for its whole hold, so
the whole hold is human-blocking: the interactive lane runs it in the foreground
(`withHostGrant`). Taken only around the checks, as it once was, the rebase,
install and normalize ran at the agent session's inherited darwinbg tier —
normalize, ~13 s of work, took a median 109 s on the E-cores
([`research/2026-10-15-global-push-lock-holder-foreground.md`](../../../../../../research/2026-10-15-global-push-lock-holder-foreground.md)).

5 before 6 on purpose: the regen must run against a `node_modules` matching the
tree it regenerates. Push's own rebases set `SKIP_POST_REWRITE_ENV` so the
`post-rewrite` hook does not normalize underneath it — push owns this ordering.

## The land phase: after the rebase, the rebased code runs

The rebase moves the checkout the push process was started from, so from then on
that process is OLDER than its tree. Left running it mixes versions: its children
run the new tree, it keeps the old one in memory, yet it still reads the tree by
path (a script it spawns, a lazy import) and leans on on-disk layout (its own
executable). On 2026-11-06 a rebase brought in a change that deleted the running
push's executable name, and the push died at its last step after remote main had
moved ([`research/2026-11-06-cli-push-post-rebase-handoff.md`](../../../../../../research/2026-11-06-cli-push-post-rebase-handoff.md)).

So `cli/run.ts` (the **driver**) does nothing after the rebase but run the
**land phase** and record it: `./equin push` again, through the script (never
`process.execPath`), with the hand-off in `EQUIN_PUSH_LAND`. That child
(`cli/land.ts`) runs steps 5–8 on the rebased code. Always — not only when the
rebase touched the push's own code: 35–57 % of main's commits do, so a gate
would fire on nearly every push and buy nothing.

- **The lock never moves.** The driver keeps holding the mutex and the grant and
  the land phase runs inside that hold, the grant handed down by env like the
  checks' (a share of every unit: `share.env()` → `inheritedGrant()`). Releasing the mutex to re-run the
  push was measured out: 31 % of pushes have another land while they queue, so a
  restart would rebase again. The child dies with the driver (orphan guard).
- **It is nested.** No op record, no worktree-op marker, no mutex request: the
  driver owns all three. The op log has one writer per op, so the land phase
  writes the step in progress, the finished ones and its outcome to a report file
  (`worktreeArtifacts.pushLand`). The driver watches that file and records each
  step as it starts and ends; `land-boot` (the child's start-up and install) is
  open until the first report. A last read after the exit reconciles, so a step
  the watch missed is still recorded, as is every step where no watch could be
  armed. Neither side's step writes can stop a landing; the report's outcome is
  what the driver acts on, and a missing one is an error.
- **`cli/handoff.ts` is the whole contract between two versions** — the
  driver's (before the rebase) and the land phase's (after it): the env
  payload, the report, and the grant env. Every shape carries `v`; change one
  and bump `v`, reading the previous one until no older checkout is left.
- **The report's version is agreed**, since neither side can be upgraded: the
  payload's `reads` names the newest the driver reads, and the land phase writes
  that or its own newest, whichever is older. v2 added the step in progress.
  With an older code on either side the report is v1: the push lands the same,
  and only the step in progress is not shown. The payload itself stays `v: 1`,
  because an older land phase refuses any other; it drops keys it does not know.
- **State is re-derived, not handed over**: the land phase reads branch, root,
  main's worktree and the publish target from git; only the push id, the mode
  and the report path cross.

## `--from-main`

Commits and pushes straight from `main`, skipping the worktree merge. Carries a
hard rule, stated in the flag's own help text: **an agent must never pass it
without explicit user approval in the current conversation.** Still takes the
mutex, still runs the checks.

In publish mode it rebases the checkout's own `main` onto `origin/main` *before*
its final push, so a push that fails leaves local main advanced and already
rebuilding. Long-standing, now stated in the code; the local arm never pushes,
so it cannot happen there.

## Attribution: who a push credits (`cli/attribution.ts`)

Beside the push trailer, every landed commit is stamped with what names its
task — decided once, before anything is written:

- **an attempt's branch** (`claude-web/<attemptId>`, `attemptOfBranch` in
  `tasks-core/core`) → the `Equin-Attempt` trailer, always. Derived from the
  checkout, not from `EQUIN_CONVERSATION_ID`, so a session equin did not launch
  (recovering a broken main from a plain terminal) still lands credited. The
  conversation trailer, when the hook stamped one, stays the ledger's authority.
- **`--unattributed "<reason>"`** → `Equin-Unattributed: <reason>`, for a branch
  that is no attempt's pushed from such a session. Refused whenever the push is
  attributable (the env var is set, or the branch is an attempt's), so it can
  never discard a real name. Same rule as `--from-main`: an agent passes it only
  with the user's explicit approval in the current conversation. The ledger
  writes no row for it; git history keeps the reason.

The trailers reach the rebase `--exec` as one single-quoted shell string
(`trailerAmendCommand`), since a reason is free text.

## Ids in the message: stamped, or checked (`cli/cited-ids.ts`)

Agents typed their own task id from memory and landed near misses that name
nothing (a task's timestamp with its attempt's suffix). So:

- **The pusher's task is stamped, never typed.** An attempt's push also gets
  `Equin-Task: <task id>` (`TASK_TRAILER`), the attempt's `task_id` on main.
  No such attempt on main: a printed note, no task trailer.
- **Any id still typed is checked.** Every `task-` / `att-` / `dec-` / `dex-`
  id `-m` cites (`detectIds`: one in a path is no mention) must be in main's
  database, or the push is refused before anything is written, naming the
  unknown ids and the pusher's own. An id in a code span (`` `task-…` ``) is a
  quote, not a citation. The kinds and their tables are a closed list,
  `CITED_ID_TABLES`. Reports and conversations are left out: their rows are
  swept or deleted, so a real id could be refused.
- So an attempt's push reads main's database: with main's cluster down it
  fails loudly.

## Fix claims: `--fixes-report` and its `--fix-level`

`--fixes-report <id>` stamps `Fixes-report: <id>[, <id>…]` on every landed
commit (validated against main's reports by `reports/engine/cli`; the fix
ledger reads it). It REQUIRES one `--fix-level <level>` — how far the fix stops
the next occurrence of the same kind of bug, the "Fix the cause" ladder of the
root CLAUDE.md, highest rung first:

1. `designed-away` — the API no longer has a way to write the mistake;
2. `refused-before-landing` — a type error, lint rule or check rejects it;
3. `caught-at-runtime` — a loud assert fails when it happens;
4. `documented` — only written down;
5. `one-off` — only this occurrence is fixed.

Stamped as `Fix-level: <level>` beside it (`FIX_LEVELS` / `FIX_LEVEL_TRAILER`
in `reports/core`). A fix push without a level, a level outside the set, a
level on a push naming no fix, and a `Fix-level:` line in `-m` are all refused
before anything is written. Stats → Responsiveness trend reads it back: the
share of fix pushes per level per week, 1–2 as the structural share.
`--report-fixed-by` declares no level (the scoreboard does not count it).

## Fatal signals

A push owns no deploy receipt, so the fatal-signal tap armed here is its only
record of being killed — and it is the op where that costs most, since the box
queues behind the mutex it was holding.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: `./equin push` — the one path work reaches main: commit, rebase onto main, re-normalize generated artifacts, run the tree-scoped checks, fast-forward and push, all under the host-wide push mutex.
- Cli:
  - Uses:
    - `debug/profiling/op-log.createOpProfiler`
    - `debug/profiling/op-log.OpProfiler`
    - `framework/cli/git-artifacts.normalizeGeneratedArtifacts`
    - `framework/cli/op-runtime.checkBroadcasts`
    - `framework/cli/op-runtime.followingFile`
    - `framework/cli/op-runtime.installFatalSignalExit`
    - `framework/cli/op-runtime.opPriority`
    - `framework/cli/op-runtime.preferOomKill`
    - `framework/cli/op-runtime.reportInterruptedPredecessorSync`
    - `framework/cli/op-runtime.runCheckSubprocess`
    - `framework/cli/op-runtime.signalOriginTap`
    - `reports/engine.resolveFixedReports`
- Sub-plugins:
  - **`test-gate`** — The push's test gate: before the push mutex, run every test file whose test digest moved since the merge base (a pass already recorded at the same digest counts), and refuse the push when one newly…

<!-- AUTOGENERATED:END -->
