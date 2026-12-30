# op-status

Surfaces a conversation's in-flight long-running operation (push / build /
check / test / e2e, a repo conversation's project command — every kind whose
`OP_KINDS[kind].readsAsWorking`) in two places:

- the **activity panel** above the prompt input: that op on top, and every
  activity on the machine under it once unfolded; and
- a compact **sidebar row chip** (one icon per kind, an hourglass while parked
  in a wait), so an op is visible from the conversation list without opening
  the conversation.

A web-only plugin: it reads live collections others serve and owns no server
state. Plans: `research/2026-12-22-global-activity-tree-live-op-phases.md` (the
panel), `research/2026-09-29-global-unified-op-status.md` §6 (the chip, the
waits). The panel's design is the prototype `proto-1798020343-95lt6f`, option
`hourglass`.

## The panel

**Drawn only while the conversation has an op of its own in flight** (a plain
`script` run does not count: a watcher must not read as "working" forever).

- **Its head** (`OwnOpHead`, `readOwnOp`): where that op stands ("3rd in line to
  land", "Pushing"), whether it runs or waits and since when, and how many
  activities run and wait on the machine. Folded, it also tells a running op's step
  and the wait it had (open, its row does), and draws its bar, its next steps'
  usual time faint ahead of it.
- **A row**: title, bar, the step it is in while it runs (`stepNow`: "checks
  29/41"; a narrow panel leaves it to the tooltip), the wait it had, running or
  waiting, and how long.
- **Length is time.** Every bar is on one scale, the longest op's (two minutes
  at least), so a long op looks long. Colour is work, amber work far past its
  usual time, grey a wait (or what a waiting op did before).
- **Running or waiting is a moving mark** (`StateIcon`): a turning ring, or an
  hourglass whose sand runs down; a waiting row is dimmed too. The bars do not
  move. The time beside it is how long it has done that; a wait that is over is
  a still hourglass with its own time. Reduced motion: all still.
- **Times go down to the second** (`formatSpan`), however long.
- **Grouped by type**, in a fixed order (`ACTIVITY_GROUPS`): pushes, builds,
  checks, tests, browser runs, other (scripts, upgrades, project commands), the
  background. A group is told by its icon beside its first row and the room
  above it (`viewOptions.table.groupHeader: "margin"`); `GROUP_ICONS` are the
  sidebar chip's too, so an icon means one thing. `KIND_GROUP` places every op
  kind, so a new one is a type error until it has a group. The op of this
  conversation is a row among the others, lightly tinted (the selected row).
- **Order inside a group**: the push that holds the queue, what runs, then what
  waits, each the longest first; pushes waiting in the queue keep its own order
  (`compareInLine`, op-log core: a sidequest push yields to the others).
- **The background** is what equin runs by itself: the opportunistic ops, every
  op it started (`opOwner`, op-log core: main's automatic build, a job's run; a
  push stays in its queue), plus the supervised jobs running
  now (`runningJobs`, `infra/jobs/supervised-job/running`). A job's words are
  its own declaration's `activity`; a job whose child records an op says
  `{ ownOp: true }` and is not listed twice. It holds this database's jobs only,
  while ops are the whole machine's. It is one line until opened
  (`collapsedByDefault`), its rows a title and a time, and counted nowhere else.
- **The open list takes at most half the window**, then scrolls under its head:
  the message box stays in reach on a busy machine.
- **A script** is listed once it has run 10 s (`SCRIPT_SHOWN_AFTER_MS`). A script
  or browser run names its file: as its title when no conversation gives one,
  else in the tooltip.

**What is not known is left out, never guessed:**

- An op that runs without having recorded a step (an older CLI writes its steps
  at its end) shows its waits and its work, and no phase name.
- An estimate is given only when every term of it is known: the usual length of
  each phase (`usualDurations`) and where the push that holds the queue stands.
  With only the latter unknown it counts from the end of that push.
- A phase is **slow** once it passes `max(60 s, 3 × usual)` of its own time; a
  phase whose usual is unknown is never slow.
- While the jobs or the usual durations load, the panel draws without them; a
  read that failed shows a retry icon in the head.

A row's tooltip (`steps-tooltip.tsx`, prototype `proto-1797980465-x6ld9u`,
direction `steps`) lists the op's steps, a line each: what a phase
took, `none` for one gone past without being gone through, `~` its usual for one
not reached. The current one says more: a count when the row has one, its usual
when known, or why it waits ("Queued behind 2 pushes", else the wait's own words
with its place in that line and the requeue). A push or build counts its checks: that
count is on their step, which is not the current one while a build also bundles.
When it should be over ("About 2 min left") and time asleep have a line each.
The folded head's bar has the same one. The pointer opens it on the title and on
the bar; the keyboard on the row (`useControlFocusOpen`, ui-kit).
Activating a row opens
the op detail pane (`debug/profiling/ops`; a job has none); the hover action
opens its conversation.

### How it is built

- **`web/internal/activity.ts` is all of the panel's logic**, pure functions of
  the live rows and the clocks: groups, order, wording, bars, steps, slow rule,
  estimate. `op-lines.ts` holds only what the panel and the chip share.
- **`ActivityPanel` is pure too**; `OpStatusBanner` does the reads. So the
  exhibits (`op-status/busy`, `small`, `collapsed`, `calm`, `build`, `test`, `untold`, …)
  draw the real panel on fixed ops, made by `opInFlight` like the tests'.
- **The list is a DataView** (`conversations.op-status.queue`) over the
  in-memory row kind `activityRow`, one soft table grouped by `section`, authored
  in `config/conversations/conversation-view/op-status/`. The config's sort is
  `[]`: the rows arrive in order. The card is the DataView's **hosted toolbar
  frame**, so the options trigger (search, filter, sort) sits in the head while
  the list is open.
- **A narrow panel** (a column beside others) keeps the room for the titles:
  under 34rem every bar's track halves, so they still compare, and under 26rem
  the past waits leave the row (the bar and its tooltip still tell them). A
  phone draws the DataView's own phone rows, the past wait included.
- **Its look is a sub-theme** (`opStatusTheme`): row size, room and inks are
  data-view tokens, not CSS. `activity.css` draws only the bars, the hourglass
  and the head.
- **It holds no colour of its own.** Every tone is a share of the surrounding
  theme's text, card, `info` or `warning` colour; the card's
  corners and shadow are the theme's. What the sub-theme pins is the
  layout: an app theme that rules its list headings or sizes its rows otherwise
  does not change it. Look at it in several themes, in both schemes:
  `/debug/exhibit-stage/op-status/busy;width=760;theme=<app>?color-scheme=light`.

## The shared reads

- **One subscription.** `useAllOpsInFlight()` is `useLive(opsInFlight)`
  (`debug/profiling/op-log/plugins/op-store/core`, the DB fold of
  `op-log.jsonl`): every in-flight op on the host, boot-preloaded so the panel
  and chips paint settled. `useOpsInFlight()` keeps the kinds that read as
  working. Each filters by op slug on the client (`opSlugOf(row)`: `opSlug`,
  else the last segment of a legacy line's branch).
- **A conversation's op slug** is the one derivation
  `conversationOpSlugOf` (`web/internal/conversation-op-slug.ts`), read live
  by `useConversationOpSlug(conversationId)` off tasks-core's
  `conversationWorkspaces` row (its attempt's workspace spec and checkout):
  for a worktree (or scratch) conversation the checkout's basename — where
  `./equin build` / `check` / `test` file their ops; for a repo conversation
  the project runner's slug, `projectOpSlug(project, attemptId)`
  (`workspace/repo/project-runs` core) — where its `run_project_command`
  runs and its land's check file theirs, so they show here exactly as an
  equin worktree's `./equin check` does. A run on a project's own main
  (`repo-<project>-main`) matches no conversation. The switch is over the
  closed `WorkspaceKind` set, so a new kind is a type error until it names
  its slug. Not known yet is a state: the panel and chip stay undrawn while
  the workspace row loads, never "idle".
- **Which op a conversation shows** (`opsOfSlug`): by `OP_RANK` (push > check >
  build > test / e2e), then oldest.
- **The chip** (`Item.Chips`) reads through `useWorktreeOp(conversationId)`, a
  `ResourceResult<OpRow | null>`: loading or failed never reads as "idle". It
  shows the hourglass whenever the op is parked in a wait, else the kind's
  icon; the tooltip is `stateLine`, ticking only while it is open.
- **Clocks** are a presentational 1 s `useNow` ticker; the op state itself is
  pushed by the change feed on `op_log_ops`. Every op clock goes through
  `timesOf(row, now, sleepNow)`, where `sleepNow` is the machine's sleep clock
  (`useSleepNowForFold()`, `infra/host/plugins/machine-sleep/web`; `null` =
  unknown while it loads): a nap — recorded, or since the op's last event — is
  **asleep, never worked**.

The kinds are `OP_KINDS` (`infra/worktree/core`); the chip's icons, `OP_RANK`
and the panel's `KIND_WORDS` are type errors until a new kind has an entry.

## Verifying it end to end

`scripts/synthetic-op.ts` is an op driven through the real writers, a separate
process because an `e2e` script may not import `server` barrels and because
killing a real process is the honest way to test a death. A control file it
watches moves it one step at a time: `run` (waits, then works), `run-push`
(through every phase, its checks counted), `run-check` (counted, no phases),
`run-asleep` (events stamped with a 2 h nap, without sleeping the machine).

Both read only the head and the row of their own op (`waitOwn`, `rowTooltip`):
the other rows are whatever the machine runs.

- `e2e/op-status-waits.ts` asserts what the panel, the chip and the op detail
  pane show at each state, the push's phases included, then a SIGKILLed op. The
  interrupted close of that one is appended only by MAIN's reconciler, so the
  assertion runs only with `--main-reconciles`; without it the script says so,
  skips it, and closes the dead op through the helper's `close` mode so no dead
  row lingers.
- `e2e/op-sleep.ts` asserts the sleep accounting: the row's tooltip tells the
  nap apart (`Machine asleep, not counted 2h 00m 00s`), and the op detail has its Asleep stat and
  hatched overlay.

The spawn / control-file / panel helpers both share are `e2e/synthetic.ts`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The activity panel above the prompt input, while the conversation has an op in flight: where that op stands (its place in the push queue, since when, its time as a bar), expandable into a table (DataView) of everything running on the machine grouped by type — pushes, builds, checks, tests, browser runs, the rest, and equin's own background work on one line — each row with its time as a bar on one shared scale, the wait it had, a moving mark for running or waiting, and how long, opening its op detail pane or its conversation. Also a sidebar row chip flagging the same op (hourglass while parked in a wait).
- Web:
  - Slots: `queue-actions`
  - Slot contributors: `queue-actions` ← `conversations.conversation-view.op-status`
  - Contributes:
    - `Conversation.AbovePromptInput` → `OpStatusBanner`
    - `Item.Chips` → `OpStatusChip`
    - `FieldPresentation.Register` "collection:op-status.activity-row"
    - `ThemeEngine.SubTheme` "Activity panel"
    - `queue-actions` "open-conversation" → `OpenConversationAction`
  - Uses: 55 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/css/ui-kit` ×9
    - `network/live/live-state` ×7
    - `primitives/data-view` ×5
    - `network/live` ×4
    - `primitives/collapsible` ×3
    - `conversations/conversation-view` ×2
    - `primitives/css/fill` ×2
    - `primitives/kept-state` ×2
    - `primitives/relative-time` ×2
    - `conversations/conversation-ui/item.Item`
    - `conversations.useConversationTitleBySlug`
    - `debug/profiling/ops.opDetailPane`
    - `infra/host/machine-sleep.useSleepNowForFold`
    - `primitives/css/inline.Inline`
    - `primitives/css/line.Line`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/script-var.defineScriptVar`
    - `primitives/css/scroll.Scroll`
    - `primitives/css/spacing.Stack`
    - `primitives/css/spinner.Spinner`
    - `primitives/css/surface-parts.Part`
    - `primitives/css/text.Text`
    - `primitives/css/theme-boundary.Theme`
    - `primitives/icon-button.IconButton`
    - `primitives/link-gesture.activationProps`
    - `primitives/pane.useOpenPane`
    - `ui/icons.Icon`
    - `ui/theme-engine.ThemeEngine`
- Core:
  - Uses:
    - `fields.nullable`
    - `fields/bool/config.boolField`
    - `fields/duration/config.durationField`
    - `fields/json/config.jsonField`
    - `fields/text/config.enumTextField`
    - `fields/text/config.textField`
    - `network/live.ClientFieldsOwnerRow`
    - `network/live.rowKind`
    - `packages/list-bound.wholeList`
    - `ui/icons.IconRef`
    - `ui/icons.symbol`
  - Exports (types):
    - `ActivityGroup`
    - `ActivityRow`
    - `ActivityState`
    - `BarPiece`
    - `Step`
    - `TimeTone`
  - Exports (values):
    - `ACTIVITY_GROUPS`
    - `activityRow`
    - `GROUP_ICONS`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --border`
    - `ui/tokens/color-palette --card`
    - `ui/tokens/color-palette --faint-foreground`
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --info`
    - `ui/tokens/color-palette --muted-foreground`
    - `ui/tokens/color-palette --strong-foreground`
    - `ui/tokens/color-palette --warning`
    - `ui/tokens/data-view --soft-row-hover-fill`
    - `ui/tokens/density --op-status-icon`
    - `ui/tokens/shape --radius-card`
    - `ui/tokens/shape --spacing`
    - `ui/tokens/type-scale --font-weight-medium`
    - `ui/tokens/type-scale --font-weight-semibold`
- Exemptions:
  - Exempts itself from: `surface-parts:no-spacing-in-feature-css` — `web/internal/activity.css` (local-part)

<!-- AUTOGENERATED:END -->
