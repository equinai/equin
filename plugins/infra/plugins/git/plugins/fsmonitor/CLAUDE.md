# fsmonitor

git's builtin fsmonitor daemon, for the checkouts someone is using — and the
one owner of those daemons' lifecycle.

## Why

`git status` (edited-files, attempt-work, the file explorer, a build's tree
scan) looks at every file of a checkout: ~25.5k `lstat`s plus ~9.8k
directories through the untracked cache. The machine keeps file metadata for
only ~263k files (`kern.maxvnodes`, about 7 checkouts' worth), and builds and
installs churn through that in minutes, so a checkout left alone a few minutes
is cold: 1–5 s per read under load (edited-files 2.5–4.5 s, `file-explorer`
git status 5.1 s, task-1794782139-1a8h57). With fsmonitor, git asks the daemon
"what changed since this token?" and touches only those paths — a cold read
created 37 vnodes instead of 25.5k (measured), so its cost follows the change,
not the checkout or the cache.

## API (`server/`)

- `startCheckoutFsmonitor(path)` — `core.fsmonitor=true` in the checkout's OWN
  `config.worktree` (turning the repo's `extensions.worktreeConfig` on when
  off), or — for the MAIN worktree — in `.git/equin-fsmonitor.config`, read
  through an `includeIf "gitdir:<its .git>"` in the shared config (below); the
  shared config never gets `core.fsmonitor` itself, so no other checkout is
  on. Then the daemon, at `foreground`. Every git in the
  checkout — the agent's, our reads, a build's scans — then uses it.
- `ensureCheckoutFsmonitor(path, tier)` — make it current: started, restarted
  if throttled or not on the pinned git (below), its index token renewed if
  the daemon does not answer it.
- `stopCheckoutFsmonitor(path)` — unset the config FIRST (while set, any git
  there restarts the daemon), then stop the daemon.
- `reconcileCheckoutFsmonitors(checkouts, { orphanRoot, tier, stillOff })` —
  converge each checkout on `on` / `off` / `unknown` (left alone); `stillOff`
  is asked again just before a stop. Signals a daemon whose checkout's
  registration is gone (only with a non-null `orphanRoot`: a caller naming
  every checkout). Failures are collected per checkout. The `on`
  checkouts are first asked where they stand four at a time (read-only: one
  `git diff-files` each, ~0.2 s); only what must change — a start, restart,
  renewal or stop — runs one checkout at a time. Asked one after the other,
  ~45 retained checkouts held the job's slot 7–10 s per pass (2026-11-19).
  An `on` checkout whose token is current still gets `index-refresh`'s
  `refreshIndexIfUntrusted` (reads the index; when all is well it spawns
  nothing, one `git config` per repo aside): one edit of the global ignore
  file makes git refuse every checkout's untracked cache at once, and without
  this each waited for its first viewer to pay for the rebuild (34 of 115 in
  use, three days after the edit of 2026-12-20). At most ~20 s of rebuilding
  per pass, the rest at the next ones. Closed checkouts are not covered: they
  are rebuilt when opened.
- `listRunningDaemons()` (one read of the kernel's process list, then one
  usage read each: `daemons`, pid → throttled, executable, footprint; and
  `hidden`, the gits an OS sandbox would not describe — converging a checkout
  whose daemon may be one throws), `listFsmonitorDaemons()`
  (+ one `lsof`: each daemon's socket names its git dir; best effort).

Callers: main's own checkout is turned on and kept on by the reconcile below
(`want: "on"`, always — D12; there is no setup step for it). `infra/worktree`'s `setupWorktree` starts it for every checkout it
writes, before the index refresh (so the refresh records the token), and
ensures it for an existing one (a resume) — a failure there is a result
(`fsmonitor: { kind: "failed" }`), never a failed launch.
`conversations/workspace/worktree`'s `worktree.fsmonitor-reconcile` (main
only) does the rest: on while the checkout is **in use**, off once not — at
main's start and every 10 minutes, with `worktree.fsmonitor-release` stopping
the one checkout whose conversation closed, in between (a hard-deleted
conversation, which no longer names its attempt, gets a pass).

**In use = its attempt is retained, OR someone reads it now** — a checkout
watch (`infra/git/checkout-watch`, the one way a live value watches a
checkout) is open on it in main's backend: a tab showing a closed
conversation's edited files, a file explorer or code view over it. The
watch's first reader queues `worktree.fsmonitor-on-read` (the tabs a restart
replays included), which starts the daemon and renews its token at
`foreground`; no stop runs while a watch is open in main's backend
(matched by attempt id). A reader leaving stops
nothing: the next pass does, once neither holds. Retention alone was a proxy
for "someone uses it" and missed every reader of a finished checkout — each
of its reads a full ~26k-file scan (2.8 s at boot, task-1795552567-l55l0m).
One-shot reads that hold no watch (attempt-work, a push) are not readers
here. Both share one serial
lane: a pass costs one git per retained checkout, so overlapping passes
multiply exactly that (four in lock-step, 16 git at once, 2026-11-22), and a
per-checkout event never starts one. The pass decides
FINISHED checkouts only: one whose `worktree.prepare` run is open belongs to
that run's `setupWorktree` (which starts the fsmonitor itself, after the install), and one a
cut-off run left unfinished is discarded by the next — both are passed as
`unknown`. Racing the setup took `config.worktree.lock` twice, read an index
the tree write had not made yet, and (the one that could fail a launch) held
`index.lock` for a token publish while the setup's `git reset --hard` /
`git switch` needed it. A resume's prepare that starts just after the pass read
the open runs can still overlap it on a finished checkout; there every write
the setup makes to the fsmonitor is inside its non-fatal `fsmonitor` step.

## The daemon runs a pinned git ≥ 2.55 (`deps/`: `fsmonitor-git`)

A daemon answers a read only once it has seen, through FSEvents, a cookie
file it wrote for that read, so the read never misses a change still queued
in the OS. Up to git 2.54 (Apple Git 2.50.1, the system git, included) that
wait has **no bound**: when fseventsd falls behind, every read of the
checkout waits as long as it does. 2026-11-30, fseventsd at 59–107 % CPU:
a build crashed on a `git status` killed after 60 s awake with 0.03 s of CPU,
main's git reads waited 9–29 s with no CPU, and a status here sat 109 s in its
fsmonitor query (the daemon's client thread in `pthread_cond_wait`; the same
status without fsmonitor: 0.15 s). git 2.55 bounds the wait at 1 s, then
answers "everything" — a full scan, correct — and the same daemon on 2.56.1,
same afternoon, never held a query past 1.2 s.

So the daemon runs `fsmonitor-git`: git 2.56.1 built from its pinned
kernel.org tarball (`RUNTIME_PREFIX`, no Rust / gettext / Perl / curl; ~45 s
of `make`, ≈20 MB, once per machine), while every client git stays the
system's (the IPC protocol and index token are the same). `start` runs the
pinned binary; a daemon running anything else — one a system git auto-started
because none listened (a reboot, a crash) — is restarted by the next pass or
ensure, like a throttled one (`RunningDaemon.executable`). Until the install
lands (main's `worktree.fsmonitor-reconcile` asks for it, each pass, through
`requestDep`), daemons start on
the system git and none is restarted for its binary. A FAILED install is not
retried each pass: the pass runs on the system git, then the job fails naming
the retry (`./equin deps remove fsmonitor-git && ./equin deps install
fsmonitor-git`). macOS only — elsewhere the system git is used as before.
Between a daemon's death and the next pass (≤ 10 min), a system-git daemon
that an agent's git auto-started can still wait unbounded; a restart can race
such a git too (it then survives until the next pass).

The cookie wait runs before the daemon compares the token, so a trivial
answer that took ≥ 1 s is a cookie timeout whose token may be current or
stale (the client does not trace the answer's token): the pass reads it as
unknown and asks again next time, rather than renewing — a full rescan —
while FSEvents is behind (`isStaleTokenAnswer`).

## The token is the whole trick — and our reads never write it

git keeps the daemon's token in the index (`FSMN`,
`builtin:<n>.<pid>.<started>:<seq>`; `index-refresh`'s
`readIndexFsmonitorToken`) and asks "what changed since it?". No read of ours
writes the index (`GIT_OPTIONAL_LOCKS=0`), so every read asks with the token
of the last index write — fine while the daemon answers it (cost O(changes
since); the agent's own git writes renew it). A token the daemon did not issue
is answered "everything" (git's trivial response): a full scan on EVERY read
until the index is written again. That happens when the daemon died (reboot,
crash, killed with its starter's group — below), resynced after dropped
FSEvents (a new token under the same pid), or a git wrote the index without
fsmonitor. So the reconcile checks it each pass:

- index token's pid not a running, unthrottled daemon → start / restart, renew;
- otherwise one read-only `git diff-files --quiet` asks the daemon itself
  (trace2 `query/trivial-response:1` = stale) → renew.

Renewing = `refreshCheckoutIndex` (private copy whose `git status` records the
running daemon's token, published by compare-and-swap — safe beside an agent).

## Facts this rests on (measured, git 2.50.1 Apple)

- **git auto-starts the daemon** when the config is on and none listens — in
  the caller's process group and scheduling tier. Ours start it through
  `spawnCaptured` (own group, `foreground`), so a backend restart misses it.
  One auto-started by a background-tier git (an agent's, after a reboot) runs
  at darwinbg (`ps -o pri` 4) and starves under load: one read waited 28 s at
  load ~100, against 1–9 s without fsmonitor — restarted by the reconcile. One
  auto-started inside a group that gets killed dies with it — restarted too.
- It exits by itself when its checkout's directory is deleted; the orphan
  sweep only backs up a checkout moved away (the reap's rename to the trash).
- Its cwd is `$HOME`; only its socket (`<git dir>/fsmonitor--daemon.ipc`) names
  its checkout, and a socket path past 104 bytes is bound by a relative name
  `lsof` cannot map — so nothing but the orphan sweep relies on it.
- Each query writes a cookie under `<git dir>/fsmonitor--daemon/cookies/`;
  `checkout-watch` drops it and the socket as git-dir noise (else each read
  would trigger the next).
- ~12 MB RSS per daemon (4 MB idle), ~0 CPU.

## Main's checkout (D12)

On, through the same reconcile as the agent checkouts (`want: "on"`,
always): `core.fsmonitor` in `.git/equin-fsmonitor.config`, the daemon
started at `foreground`, its index token renewed when stale.

**Not `config.worktree`.** `git worktree add` copies the main worktree's
`config.worktree` into every checkout it makes (git ≥ 2.36; measured on
2.50.1), so every plain add (Claude Code's own `agent-*` worktrees, a
human's, another tool's) would come out with fsmonitor on and a daemon nobody
owns. `addCheckout` copies nothing, but it is not the only adder. So the key
lives in its own file, included by `[includeIf "gitdir:<repo>/.git"]`, which
matches the main worktree's git dir only (a linked checkout's is
`.git/worktrees/<id>`) and which no add copies. The test adds a worktree after
main is on and checks it stays off.

No opt-out yet: a pass rewrites the key if the human removes it. A renewal's
publish holds `index.lock` for one stat and one rename (`private-index`), so a
`git merge` / `checkout` in main landing in that window fails loudly
("index.lock: File exists"). The same protocol `checkout-watch` and the tree
hash already run there. What keeps it on: each pass (main's start, every 10
minutes) restarts a dead or throttled daemon and renews a stale
token; a pass that cannot fails `worktree.fsmonitor-reconcile`, which the jobs
audit files as a `job-attempt-failed` report naming main's path. Every push
merge rewrites main's index, which also renews the token.

Main's root holds every agent checkout (`.claude/worktrees/`, ignored by git
but not by FSEvents), so its daemon hears all their churn (a spare's
`bun install` included). Measured with a temporary daemon
(2026-11-19, ~450 checkouts):

| | token age | answer | `git status` (fsmonitor / plain) |
|---|---|---|---|
| load 8–31 | 2–4 min | 0.3–1.1 MB of paths, ~20 ms query | 0.17 / 0.68 s, 0.65 / 6.46 s, 0.26 / 0.65 s |
| load 31–58 (a build storm) | — | trivial: the daemon resynced 9–33 times in minutes (dropped FSEvents) | 3.30 / 2.84 s, 3.06 / 2.71 s |
| load 6–22, 18 min | — | no resync | — |

So a resync storm makes main's reads cost what they cost without fsmonitor
(a token the daemon did not issue is answered "everything"): slower than a
calm read, never wrong. The token stays stale until the next push or pass.
The daemon: 5–24 MB RSS, 0.1–0.9 CPU-s over its first 5–9 minutes.

Who reads it: the human's git, a push's merge, and code that asks
`getMainRepoRoot()` for a status — few. Main's BACKEND and its builds run
from a main slot (`main-slots`), and main's edited-files reads are of agent
checkouts; a traced daemon on the repo root answered ~3 queries in 18 minutes
besides the probe's own.

## A daemon's memory only grows: restarted past 512 MB

git's daemon interns every path it is told changed (`strintern`) in a string
pool it never frees, so its footprint follows every distinct path its tree
ever touched, for its whole life. An agent checkout's daemon stays at 3–25 MB.
Main's hears every agent checkout's churn (above): it grew 0.5–2.4 GB a day
and was reset only by a reboot — 5.3 GB on 2026-11-30, 8.5 GB on 2026-12-14
(80 % swapped or compressed), the largest single process on a 64 GB host that
paged for hours that day while agent ops held 12–17 GB (task-1797271755).

So `listRunningDaemons` reads each daemon's physical footprint
(`packages/proc-rusage`), and a daemon past `DAEMON_FOOTPRINT_BOUND_BYTES`
(512 MB) is restarted like a throttled one — by the next reconcile pass or
ensure — and its token renewed (one full `git status`). For main that is about
a restart a day; for an agent's, never.

## Not here, on purpose

- **Spares** — the claim moves them; `setupWorktree` starts it at the final path.
- **Main slots** (`main-slots`) — where main's backend and builds actually
  read. Not yet: a build moves a free slot with `git checkout --force` under
  its exclusive lease, and a pass's token publish (`index.lock`) must not
  race it — the slot's own checkout is the place to start it, as
  `setupWorktree` does for an agent's.
- **Checkouts another backend minted** — main has no row to decide them by;
  the daemon ends with the checkout.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The one owner of git's builtin fsmonitor daemons for checkouts: startCheckoutFsmonitor (core.fsmonitor in the checkout's own config.worktree — the main worktree's in its own file, included for its git dir only, since git worktree add copies config.worktree — then the daemon, in a process group of its own so a backend restart does not stop it), ensureCheckoutFsmonitor (the same, plus renewing the index's fsmonitor token when the running daemon did not issue it — a stale token makes every read a full scan, since no read of ours writes the index), stopCheckoutFsmonitor, and reconcileCheckoutFsmonitors (converge every checkout on on / off as its caller says, and signal daemons whose checkout is gone). A git read in a live checkout then costs what changed, not the checkout's ~25k files, however cold the machine's file cache is.
- Server:
  - Contributes: `external-services` "kernel-org-mirrors"
  - Uses:
    - `infra/git/index-refresh.CheckoutTier`
    - `infra/git/index-refresh.IndexTrust`
    - `infra/git/index-refresh.refreshCheckoutIndex`
    - `infra/git/index-refresh.refreshIndexIfUntrusted`
    - `infra/paths.GIT`
    - `infra/paths.LSOF`
    - `infra/paths.PS`
  - Exports (types):
    - `FsmonitorCheckout`
    - `FsmonitorDaemon`
    - `FsmonitorEnsure`
    - `FsmonitorReconcile`
    - `FsmonitorStart`
    - `FsmonitorStop`
    - `FsmonitorToken`
    - `FsmonitorWant`
    - `RunningDaemon`
    - `RunningDaemons`
  - Exports (values):
    - `describeFsmonitorReconcile`
    - `ensureCheckoutFsmonitor`
    - `listFsmonitorDaemons`
    - `listRunningDaemons`
    - `reconcileCheckoutFsmonitors`
    - `startCheckoutFsmonitor`
    - `stopCheckoutFsmonitor`
- Core:
  - Uses: `integrations/billing.declareDownloadService`
  - Exports (values): `kernelOrgMirrorsService`
- Deps:
  - Uses:
    - `infra/deps.defineDep`
    - `infra/deps.Ready`
    - `infra/deps/download.download`
    - `infra/deps/download.downloadedFile`
  - Exports (values):
    - `FSMONITOR_GIT_VERSION`
    - `fsmonitorGit`
    - `fsmonitorGitBinary`
- Cross-plugin:
  - Imported by:
    - `conversations/workspace/worktree`
    - `infra/worktree`
- Exemptions:
  - Exempts itself from: `boundaries/no-platform-api` — `server/internal/lifecycle.ts`, `server/internal/daemons.ts` (debt)

<!-- AUTOGENERATED:END -->
