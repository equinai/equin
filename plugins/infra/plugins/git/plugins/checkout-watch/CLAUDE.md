# checkout-watch

`acquireCheckoutWatch(root, { refs, onChange }) → Promise<release>` — the one way a live
value watches a git checkout while it is read. It hears the working tree AND the
git dir, which a linked worktree keeps outside its root (`<main>/.git/worktrees/<name>`
for HEAD and the index, `<common>/refs` for the branches): watching only the root
misses a `git add`, a commit that leaves the tree untouched, and a `main` advance
that moves a merge-base. For a linked worktree it also watches what the common
dir holds for every worktree beside the refs: `info/` (its `exclude`), and the
common dir's own `config` and `packed-refs` (a one-level watch, its other
entries — the main checkout's HEAD and index — dropped), since each moves what
`git status` lists. Unheard: what lives outside the repo (the global excludes
file, the global config), and an `info/` created after the watch opened (its
creation is heard; edits inside it are not until the watch reopens).

- One watch per checkout root, refcounted; built on `infra/file-watcher`'s
  `acquireDirWatch`, so a linked worktree's git dirs ride the main checkout's
  watch when that one is open.
- Each change is tagged `area: "worktree" | "git"`. Dropped as noise for every
  reader: `objects/`, `logs/`, `worktrees/` and the fsmonitor daemon's
  socket and cookie dir (`fsmonitor--daemon*`, written by every read in a
  checkout running one — `infra/git/fsmonitor`) inside a git dir, anything in a
  `node_modules`, and **every working-tree path git ignores** — a build's `dist/`,
  the main checkout's `.claude/worktrees/**`. An ignored, untracked path cannot
  move a checkout's state, so no reader recomputes on it. The answer is git's own:
  `ignoredPaths` (exported — the file explorer's ignored lens reads it too) once
  per batch, shared by every reader (no second matcher to drift from
  `.gitignore` / `info/exclude` / `core.excludesFile`): one
  `git check-ignore --no-index --stdin`, then one `--literal-pathspecs ls-files`
  of the matched paths only, so a tracked file (or a folder holding one)
  matching a pattern is kept, as `git status` shows it. Never `check-ignore`
  with the index: it scans the whole index once per path asked (0.95 s for a
  rebase's 2,000-path batch on a 29k-entry index, against 47 ms), which made
  26 checkouts rebasing at once cost 394 s of check-ignore in 5 min. When the
  check fails, the batch is delivered unfiltered and the failure is thrown. A
  reader that wants raw tree churn uses `acquireDirWatch`.
- **Refs are declared, not all heard.** The refs dir is shared by every worktree
  of the repo, so hearing all of it means recomputing on every other worktree's
  commit, rebase or push. A reader hears its checkout's **own branch** (HEAD's
  target, re-read before a batch that rewrites HEAD is filtered), the branch's
  upstream when `refs.upstream`, and the full ref names in `refs.also`
  (`refs/heads/main` for a merge-base). A ref change carries `ref`; HEAD, the
  index and `packed-refs` reach every reader. Edited-files asks for
  `{ also: ["refs/heads/main"] }`, file-explorer git status (ahead/behind and
  vs-main) for `{ also: ["refs/heads/main"], upstream: true }`. Test what a
  request hears with `server/testing`'s `fakeCheckoutWatch()` (the real hub over
  fake directories).
- **Each reader's reaction is coalesced** (`packages/coalesce`): return the
  work's promise, and one call runs at a time for that reader while the batches
  landing meanwhile fold into one trailing call. A slow reader holds only its own
  later batches.
- **Held while git writes the checkout.** A rebase, checkout or reset writes
  the tree for seconds; readers re-run on each batch read states nobody needs.
  Before a batch goes out, `probeGitWrite` reads the git dir: while
  `index.lock` is held, or a `rebase-merge/` / `rebase-apply/` / `sequencer/`
  sequence keeps writing the own git dir (within `GIT_SEQUENCE_QUIET_MS` —
  the gap between picks), changes wait and land as one batch. Never stale for
  long: at most `GIT_WRITE_HOLD_MAX_MS` from the first change held; a lock
  still there then (same inode + birth time) is a dead git's and holds nothing
  after; a rebase stopped on a conflict writes nothing more, so it lands after
  the quiet gap, and hand edits resolving it are not held. A failed probe
  delivers what waits and throws.
- **Lost events are `onResync`.** When a native watch under the checkout errors
  (FSEvents / inotify dropped events — `file-watcher`'s `onLost`), every reader's
  optional `onResync()` runs: anything may have moved unheard, so re-read the
  state whole. A reader whose freshness rests on the watch alone
  (`packages/watched-memo`) must pass it.
- **A watched checkout keeps a trusted index.** When the watch opens, and after
  every write of the checkout's index it hears, it runs
  `infra/git/index-refresh`'s `refreshIndexIfUntrusted` (one at a time per checkout): an
  index holding racily-clean entries (a checkout, rebase or commit written in the
  index's own second), or an untracked cache git would not use (empty, or made
  before an ignore file changed), is refreshed on a private copy and published. No read of ours
  may write the index, so otherwise every `git status` / `git diff <rev>` its
  readers make re-hashes those files — 6,857 in one supervisor's checkout, 0.8 s warm
  and 2–8 s cold per diff of a branch with no change.
- **Who reads a checkout is readable.** `watchedCheckoutRoots()` (each watch
  open or opening in this process, by the root its readers passed) and `onCheckoutWatchOpened(listener)` (each
  checkout whose first reader came; the ones already watched at once; run
  inside the open, so a throw fails it) are for
  per-checkout state whose lifetime follows its readers — git's fsmonitor
  daemon (`conversations/workspace/worktree`): a checkout someone reads keeps
  its daemon whether or not its attempt is retained.
- **Opening is three short git reads** (where the git dirs are ‖ HEAD's branch,
  then its configured upstream), since a reader waits for them. Never
  `for-each-ref` without an upstream configured: asked for one ref it reads
  every loose ref beside it (2,159 agent branches: 0.2–0.65 s of each open).
- `root` is the checkout's toplevel; validating that is the caller's job.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The checkout watch hub: acquireCheckoutWatch(root, { refs, onChange }) hears every change that can move a git checkout's state — its working tree and its git dir (HEAD, index, and the refs the reader names beside its own branch; a linked worktree's git dir and the common refs live outside it) — git-dir writes kept to an allowlist of the state git status reads (never a lock file, FETCH_HEAD / ORIG_HEAD, or a config write that only adds or drops another branch's section), each change tagged worktree or git, refcounted per checkout over the shared directory-watch hub, each reader's reaction coalesced (one running plus one pending). watchedCheckoutRoots / onCheckoutWatchOpened say who reads a checkout now, for state whose lifetime follows its readers (the fsmonitor daemon).
- Server:
  - Uses:
    - `infra/file-watcher.acquireDirWatch`
    - `infra/git/index-refresh.refreshIndexIfUntrusted`
    - `primitives/commit-list.GitError`
    - `primitives/commit-list.runGit`
    - `primitives/commit-list.tryRunGit`
    - `primitives/commit-list.WorktreeGoneError`
  - Exports (types):
    - `CheckoutChange`
    - `CheckoutRefs`
    - `CheckoutWatchRelease`
    - `CheckoutWatchRequest`
  - Exports (values):
    - `acquireCheckoutWatch`
    - `ignoredPaths`
    - `onCheckoutWatchOpened`
    - `watchedCheckoutRoots`
- Cross-plugin:
  - Imported by:
    - `apps/file-explorer/git`
    - `code-explorer`
    - `conversations/conversation-progress`
    - `conversations/conversation-view/code`
    - `conversations/workspace/worktree`
    - `infra/deps`
    - `tasks/attempt-work`
- Exemptions:
  - Exempts itself from:
    - `boundaries/no-platform-api` — `server/internal/checkout-watch.ts` (debt)
    - `repo-walk-safety/no-adhoc-repo-listing` — `server/internal/ignored-paths.ts` (sanctioned)
- Test helpers:
  - Server: `@plugins/infra/plugins/git/plugins/checkout-watch/server/testing`
    - `fakeCheckoutWatch` — A checkout watch over fake directories, for testing what a reader's request hears: one linked worktree at `/wt` (git dir `/main/.git/worktrees/wt`, on `refs/heads/wt-branch` tracking `refs/remotes/origin/wt-branch`, nothing ignored), driven by the real hub — so `refs`, `onChange` and `onResync` are judged exactly as `acquireCheckoutWatch` judges them.

<!-- AUTOGENERATED:END -->
