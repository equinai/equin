# upstream

The repo this checkout was cloned from, watched — by its **releases**.

Everything else in this app is offline: agent worktrees branch off the local
`main`, main rebuilds itself when that ref moves, and the pushes ledger reads
local `main` only. So for someone who cloned this repo rather than authoring it,
upstream can move for months in complete silence. This plugin is the one place
that notices.

Plan: `research/2026-11-17-global-release-updates.md` (phases 1–3).

## Releases, not commits

The author pushes to `main` a hundred times a day, so "behind upstream's main"
is true of every clone all the time — noise. A clone is measured against
**releases** instead: annotated tags `v<YYYY.MM.DD>` (`.2`, `.3`… for another the
same UTC day) on main, cut on purpose with `./equin version cut`
(`framework/cli/plugins/version`), which tags the commit main serves and
refuses unless it is published, newer than every release, and its build passed. The tag grammar is
`plugins/release` (web-safe core).

- `core/`: `fetchUpstreamStatus(root)` — resolve upstream (via
  `infra/git/remotes`), fetch its main and `v*` tags, and answer where local
  `main` stands against upstream's newest release: `no-upstream` /
  `unreachable` / `no-release` / `current` / `behind { current, latest }`.
  Upstream's tags are fetched into their own namespace,
  `refs/release-tags/<remote>/` (force-updated and pruned — a mirror), never
  into `refs/tags/`: a tag of the user's own can neither collide with one of
  upstream's (`refs/tags/` refuses the fetch, "would clobber existing tag") nor
  pass for one. Upstream's releases are those merged into `<remote>/main`. "Behind" means
  `latest` is not an ancestor of local `main`. Also `currentRelease(root, ref)`
  (the newest release in a ref's history — by the release grammar, not
  `git describe`, which answers the nearest tag) and `standingAgainst(root,
latest)` (the local half, no fetch). One definition, because the CLI
  (`upstream status|merge`, `version status`), the daily job and the automation
  all ask it.
- `machine/`: the `upstream.release-status` live value (declared in
  `plugins/release`), the daily `upstream.detect-updates` job and
  `POST /api/upstream/check` and the Upstream merges automation. All three run `checkUpstream()`: fetch, store
  the answer in `upstream_release_check` (one row), notify the value.
- `server/`: the automation config registration, the task category, the table.
- `shared/merge-prompt.ts`: the merge task's text (`UPSTREAM_MERGE_PROMPT`:
  `{{updates}}` — the release and the one this checkout is on, `{{ref}}` — the
  release tag, `{{pushPolicy}}`). No commit list: nothing lists changes.
- `shared/config.ts`: the automation's config document.
- `shared/reminder-config.ts` / `shared/reminder.ts`: the update reminder's
  settings and its pure decision (below).
- `web/`: the health report's updates row and the reminder's action (below).

## The live status: stored answer + git, re-derived

Only what needs the network is stored: upstream's newest release tag (or that
there is none / no upstream) and when it was read. Where local `main` stands
against it is re-derived from git on every read, and the value recomputes on
`refHeadServed` (any tracked ref moving — the edge `build.deployment` uses) and
on each recorded check. So merging the release reads as current the moment
`main` moves, not at the next daily check. Before any check it is `unknown`,
never "up to date". Fetching stays in the scheduled job / the explicit check:
upstream has no change signal a clone can subscribe to.

The old `upstream-updates-available` report kind is retired (a data migration
deletes its rows): the status value replaces it, and the health row and the
reminder take over the bell and Investigate.

## The updates row (health report)

`web/` contributes the health report's `updates` row (phase 2 of the plan). Its
state is derived, never stored (`web/internal/updates-view.ts`, pure and
tested): the release status, the live task about the newest release, that
task's latest run. Whether main serves the release is the status's own
`installed` (machine: the backend's server pin holds the release tag; true
off main; re-read on restart and on an adopted deploy).

| State                                                  | Title                | Summary                                                                                                                                                        | Health                                                                                                 |
| ------------------------------------------------------ | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| no upstream / no release / never checked / no computer | —                    | —                                                                                                                                                              | `absent`: the row is not drawn                                                                         |
| behind, no task                                        | equin is out of date | `2026.10.30 → 2026.11.14 · 312 commits` (the commits the release holds that local `main` does not — `standingAgainst`'s `commits`; the reminder says the same) | `info`: being behind is not a problem, but worth knowing — the row and the dot are blue, never counted |
| behind, task about it                                  | Update in progress   | same                                                                                                                                                           | working → `info` pulsing; at rest / not started → `attention`                                          |
| current, main's backend not built from it yet          | Installing           | `2026.11.14`                                                                                                                                                   | `info` pulsing                                                                                         |
| current                                                | equin is up to date  | `2026.11.14`                                                                                                                                                   | `ok`                                                                                                   |

- **Send agent to update** (an action, out of date only — not a `remedy`,
  which is drawn only while a row needs a look) is the standard
  `LaunchAgentPopover`: the Upstream merges prompt (the user's edited one) with
  the on-request push policy and the user's words, filed in the Upstream
  category about `upstreamReleaseSubject(latest)` (`shared/subject.ts`). Never
  automatic.
- **One task per release, whoever files it.** A launch about a subject with a
  live task reuses it; the automation skips a release that already has one and
  stamps the subject on what it files (`onFiled`), so the row follows either.
- **In progress draws the conversation's own status chip**
  (`ConversationStatusChip` from `conversation-view/status`) beside a link to
  it — the row never restates the agent's state.
- **The bell** (`actions`, every state) toggles `shared/reminder-config.ts`
  (`enabled`, `config/upstream/reminders.jsonc`). Having actions, the row never
  folds into System checks.
- "Never checked" is `absent` rather than "Checking…". It is short-lived: the
  `upstream.first-check` warm-up (`machine/internal/first-check.ts`, main
  only) enqueues the daily job right after boot while `upstream_release_check`
  has no row, so a fresh install learns where it stands within minutes rather
  than at the next 05:00 UTC tick. An unreachable upstream records nothing, so
  the next boot asks again.

## The releases row (the checkout that publishes)

On the canonical repo's main — no upstream because it IS upstream
(`resolveUpstreamRemote` → `is-publisher`) — the `updates` row is absent and
the `releases` row takes its place, shaped like a deployed-site row and
drawn with the same shared parts: one line — "equin releases", its summary
the health report's `behindMainSummary` (`142 commits behind main · released
6h ago` — commits on `main` since its newest release, `readOwnReleases`; `Up
to date · …`; `No release yet`), GitHub's words added only while they are
news (publishing, failed, not connected) — and a **Release 2026.11.17.2**
`HealthStepButton` in its `actions` (the next tag of the day: `.2`, `.3`… are
normal). Expanded: why the release is held back (`Held back · main's last
build failed`), the newest release and what GitHub published (`Latest
2026.11.17 · On GitHub`), and **Open build** / **Open run** when worth
opening. Its truth is the `upstream.publisher-status` live value
(`machine/internal/publisher-status.ts`, main's backend only; `not-publisher`
everywhere else): git, the served dist's `.build-commit` and main's own
`build_runs` (`lastClosedRunOn`, the run ledger's read the
cut runs too). It recomputes on `main` moving, a tag created or deleted
(git-watcher's `git-watcher.tags`: a cut through the button or from a
terminal alike), a `build_runs` write and an adopted deploy. Its git reads
are memoized on the facts git-watcher holds in memory (`main`'s sha, the tag
listing's digest, the served commit), so a `build_runs` write — most of its
recomputes — runs no git, and the upstream remote is resolved once per process.
What GitHub
published of the newest release is a second value, `upstream.publication
{tag}` (`machine/internal/publication.ts`: the forwarder's state and the stored
run and Release — memory and two small tables, no git), recomputed on GitHub's
events; the row joins the two (`web/internal/use-publisher.ts`). Kept apart so
GitHub's many signals — every watched repo's forwarder connecting on each main
restart, every run stored — never re-run the publisher's git reads
(report-1794960600-sz5i1r).

**The button runs the CLI.** `POST /api/upstream/release` spawns `./equin
version cut` in the backend's checkout (main's slot): one implementation,
every refusal its own (the cut's `CUT_REFUSED_EXIT_CODE`, shown as the toast).
Any other exit is a crash, thrown — a 5xx, filed as an `endpoint-errors`
report — never toasted as a refusal. The row only disables it ahead of time, for the
reason in its tooltip and the detail's held-back line: `· main's last build failed` (its
build of the served commit; **Open build** opens the run), no finished build on
record, no known served commit, or the served commit already released. With
nothing unreleased: `Up to date · released …`, no button. **The row is `ok`**
— `info`, pulsing (blue, like every row with work under way) only while
GitHub publishes the release: unreleased commits are a publisher's normal
state, and a failed build is reported by the build surfaces — the detail
says why the release is held back. **A main build in flight holds nothing
back**: main keeps serving its last green build until the new one is up, and
that served commit is what the cut tags. Main rebuilds after every push, many
times an hour, so blocking (and pulsing) while it built kept the button
disabled and the row looking like a release in progress most of the day. All the words are
`web/internal/releases-view.ts` (pure, tested); the `upstream/releases-row`
exhibit draws every state.

## The update reminder (a notification the user controls)

The user must never be spammed, but hears — rarely — that a release is out.
The daily job, on `behind`, calls `remindOfRelease` (`machine/internal/reminder.ts`),
which writes ONE user notification "equin is out of date" (`2026.10.30 →
2026.11.14`, category Updates) only when `reminderDecision`
(`shared/reminder.ts`, pure and tested) says it is due:

- reminders are `enabled` (the row's bell and the menu's Never share it);
- the release is not the `skippedRelease`;
- no task about the release exists (an update is under way — the row shows it);
- now is past `snoozedUntil`;
- and no reminder was ever written, or the last one — about **any** release,
  so a release cut every day still toasts at most every two weeks — is 14
  days old, or the user snoozed it after that reminder (the snooze replaces the cadence,
  so "Tomorrow" is tomorrow's check, not a month away). A snooze ends at the
  start of the UTC day it lands on, so the daily 05:00 UTC check of that day
  picks it up whatever hour the user clicked.

"The last reminder" is read from the notifications table (the newest row of
type `upstream-release-reminder`, whichever release it names, dismissed or
not). Each reminder is its own row; the day in its dedupe key only keeps two
runs of one day's job from writing twice. On `current`, the job settles every
reminder (that release's and every earlier one's) in place (state resolved,
"Updated to …"). The reminder is `info`: it toasts if a page is on screen and
waits in the bell under Updates, never in the unread badge — rare and quiet by
design.

Its action, `equin-update` (`web/components/reminder-action.tsx`, a
`Notifications.Action` `Control` placed `below`), draws — only while that
release is still the update to make — "Send agent to update" (the row's own
launch popover, `SendAgentButton`) and "Remind me later ▾": Tomorrow / In a week
/ In a month write `snoozedUntil`, Skip this release writes `skippedRelease`,
Never turns `enabled` off (`laterWrite`). Each, and a filed launch, calls the
control's `done()`, dismissing the notification — a choice only once its write
was accepted (a refused one, e.g. a config conflict, is announced and the
reminder stays). Audience `user`.

## Being offline is not an incident

`unreachable` is its own arm, and the job returns on it **recording nothing**:
the last answer stands. It learned nothing about whether a release exists. Do
not fold it into `current` (that reports "up to date" on a question nobody
answered) or into `no-upstream` (that denies the remote exists).

Which git failures count as "could not ask" is `isCouldNotAsk` in
`core/internal/status.ts`: `unreachable` and `no-credentials` yes, `denied` and
`unclassified` no — a remote that recognised us and refused the read is a broken
configuration that will not fix itself. The classification itself is
`classifyRemoteFailure` from `infra/git/remotes`, shared with push's write probe.

## The automation

The **Upstream merges** automation (Automations pane; off by default — daily at
07:00 local and Push = never once turned on) asks `fetchUpstreamStatus` itself
(through `checkUpstream()`, so what it acts on is recorded) and, when
`behind` with no merge task open, files ONE auto-started task
(Upstream category) whose agent runs `./equin upstream merge` — which merges
the release tag, never `<remote>/main` — builds and checks the app, and lands it
only as far as Push allows. `no-upstream`, `no-release` and `unreachable` file
nothing.

## The update agent owns the update until main serves it

Pushing the merge is not the end of an update: main's convergence run rebuilds
and redeploys it afterwards, with nobody watching, and on a clone nobody reads
its failure report. So:

- **The prompt's step 6** (`shared/merge-prompt.ts`): once the push lands —
  whoever lands it — the agent runs `./equin await main-deploy` in the
  background, then opens main's app and checks it (loads, no new attention row,
  nothing new in Debug → Reports). A failure is its to investigate; it tells
  the user and offers to file a GitHub issue upstream, sending nothing until
  the user approves.
- **The wake-up** (`machine/internal/deploy-failure-wake.ts`): a
  `ReportRecorded` listener enqueues a job per unowned report on main; for a
  failed-deploy kind (`MAIN_DEPLOY_FAILURE_REPORTS`, `build/converge`) while
  main holds a release it does not serve yet (`releaseHeld({ installed: false })`) — and,
  for `build-failed`, the failed commit holds the release — the task about that
  release gets an event turn with the report (`deliverEventTurn`, reopening a
  closed conversation). `pg-major-upgrade-failed` is the one kind that comes
  after the new backend is up (the convergence run upgrades the cluster once
  main serves the release that declares the new major), so it wakes the
  newest release's task installed or not. It covers the deploys no agent
  waits on. Not covered: a gateway follow failing after the build deployed
  (`installed` true), and a report another task already owns
  (the engine announces only unowned ones); the agent's own await sees the
  gateway step.
- **The default prompt reaches every install that never edited it.** The
  template is the `prompt` field of the automation's config, whose committed
  default is `config/tasks/automations/upstream-merge.origin.jsonc`; a user who
  never edited it reads the origin, which the merge of a release replaces. A
  user who edited the prompt keeps their own (config_v2's merge review shows
  the new default beside it). The update that brings a new prompt still runs
  with the old one — the prompt is read when the task is filed — which is what
  the wake-up covers.

## Migrations after a merge

Both sides' migrations are published (upstream's on `<remote>/main`, which the
check fetches with the tags; the user's on local `main`), so the merge renames,
deletes and re-hashes none of them. Their snapshot chains fork at the merge
base; the first `./equin build` (or push's normalize) after the merge joins them
with a **merge node** — see `database/migrations/CLAUDE.md` → **Merge nodes**.
`shared/merge-prompt.ts` tells the agent to keep the node, to resolve every
conflict itself (a schema decided in its `schema.ts`, never in a migration
file), and to ask the user — its conversation then waits — only for a product
decision it cannot infer, or for the one case no code edit resolves: a snapshot
merge conflict or a `migration-applies-clean` failure (a published migration
that cannot run on this database).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Registers the Upstream merges automation's config (schedule, push policy, model, prompt template) for the Automations pane and Settings → Config. The health report's updates row on a clone: titled by its state — 'equin is out of date' (2026.10.30 → 2026.11.14; info — being behind is not a problem but worth knowing, so the row and the dot are blue and never counted) with a Send agent to update action (the launch popover, filed about the release so it is never filed twice), 'Update in progress' with the merging conversation linked beside its own status chip (info and pulsing while it works, attention while it waits on the user), 'Installing' (info, pulsing) while main rebuilds the merged release, then 'equin is up to date'; a reminder bell in every state (the update reminders config). The update reminder's action (equin-update) on the 'equin is out of date' notification the daily check writes: Send agent to update (the row's launch popover) and Remind me later (Tomorrow / In a week / In a month / Skip this release / Never), each settling the notification. Absent on the canonical repo, before any check, and where upstream has cut no release. On the canonical repo's main instead, the 'equin releases' row (ok — unreleased commits are the normal state; info and pulsing while GitHub publishes the release): shaped like a deployed-site row — one line with the newest release and when it was cut (GitHub's state added only while it is news: publishing, failed, not connected) and a Release <next tag> button on the right that runs `./equin version cut` through main's backend, disabled with the reason in its tooltip when its build of the served commit failed or the served commit cannot be released for another reason the cut would give; expanded, the commits on main since the release (with why it is held back), what GitHub published, and Open build / Open run when worth opening. Upstream, portable half: the Upstream merges automation's config registration, the update reminders config, the Upstream task category, and the upstream_release_check table the desktop half records each check of upstream's releases in.
- Web:
  - Contributes:
    - `ConfigV2.WebRegister` "reminders"
    - `ConfigV2.WebRegister` "upstream-merge"
    - `Automations.Config` "upstream-merge"
    - `HealthReport.Row` "Updates"
    - `HealthReport.Row` "Releases" → `ReleasesDetail`
    - `Notifications.Action` "equin-update"
  - Uses: 33 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/css/ui-kit` ×6
    - `shell/health-report` ×5
    - `config_v2` ×3
    - `network/live/live-state` ×3
    - `shell/notifications` ×2
    - `apps-core/tabs.useAppLinkProps`
    - `conversations/conversation-view/status.ConversationStatusChip`
    - `infra/endpoints.useFetchEndpoint`
    - `network/live.useLive`
    - `primitives/css/fill.Fill`
    - `primitives/css/line.Line`
    - `primitives/css/spacing.Stack`
    - `primitives/css/text.Text`
    - `primitives/icon-button.IconButton`
    - `primitives/launch.LaunchAgentPopover`
    - `primitives/relative-time.useNow`
    - `tasks/automations.automationConfigContributions`
    - `tasks/task-subject.useSubjectTask`
    - `ui/icons.Icon`
- Server:
  - Contributes:
    - `ConfigV2.Register` "reminders"
    - `ConfigV2.Register` "upstream-merge"
    - `taskCategory` "upstream"
    - `resource.declare` "upstream.publication"
    - `resource.declare` "upstream.publisher-status"
    - `resource.declare` "upstream.release-status"
    - `report-recorded` "upstream.deploy-failure-wake"
    - `restart-skip.adopted` "whether the served build holds the newest upstream release, and the commit a release would tag"
  - Uses:
    - `config_v2.ConfigV2`
    - `database/sql-column.parsedText`
    - `tasks/automations.automationConfigRegistration`
    - `tasks/task-category.TaskCategory`
  - DB schema: `plugins/upstream/server/internal/tables.ts`
  - Resources:
    - `upstream.publication` (push, notified, capped: PUBLICATION_ASSETS_MAX)
    - `upstream.publisher-status` (push, notified)
    - `upstream.release-status` (push, notified)
- Machine:
  - Uses:
    - `build/run-ledger.lastClosedRunOn`
    - `database/embedded/major-upgrade.UpgradeNotice`
    - `database/embedded/major-upgrade.upgradeNoticeFor`
    - `infra/endpoints.implementMachine`
    - `integrations/github-events.forwarderStatusOf`
    - `integrations/github-events.githubEventsStatusServed`
    - `integrations/github-events.newestRunOf`
    - `integrations/github-events.releaseOf`
    - `network/live.serveValue`
  - Register:
    - `defineJob('upstream.detect-updates')`
    - `defineJob('upstream.deploy-failure-wake')`
    - `defineWarmup('upstream.first-check')`
    - `defineAutomation('upstream-merge')`
- Core:
  - Uses:
    - `infra/git/remotes.classifyRemoteFailure`
    - `infra/git/remotes.RELEASE_NAMESPACES_ROOT`
    - `infra/git/remotes.RemoteFailure`
    - `infra/git/remotes.resolveUpstreamRemote`
    - `infra/spawn.spawnCaptured`
    - `infra/spawn.spawnExpectOk`
    - `infra/spawn.SpawnFailedError`
    - `upstream/release.newestReleaseTag`
    - `upstream/release.RELEASE_TAG_GLOB`
    - `upstream/release.releaseTags`
  - Exports (types):
    - `OwnReleases`
    - `ReleaseStanding`
    - `UpstreamStatus`
  - Exports (values):
    - `countCommits`
    - `currentRelease`
    - `fetchUpstreamStatus`
    - `OWN_RELEASE_NAMESPACE`
    - `readOwnReleases`
    - `releaseInCommit`
    - `releaseMergedSince`
    - `releasesHolding`
    - `standingAgainst`
    - `UPSTREAM_BRANCH`
    - `upstreamReleaseNamespace`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/density --space-2xs`
    - `ui/tokens/density --space-sm`
    - `ui/tokens/density --space-xs`
    - `ui/tokens/shape --spacing`
  - Imported by:
    - `framework/cli/push/test-gate`
    - `framework/cli/upstream`
    - `framework/cli/version`
    - `framework/tooling/format`
    - `wish/github-issue`
- Sub-plugins:
  - **`release`** — What an equin release is, as web-safe data: the release tag grammar (annotated `v<YYYY.MM.DD>[.<n>]` tags on main — parse, order, name the next one, display), the upstream.release-status live value…

<!-- AUTOGENERATED:END -->
