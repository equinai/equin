# fullscreen-budget

A work budget on the desktop ↔ full screen switch: how many elements each
switch restyles (Chrome's trace, `UpdateLayoutTree`), for entering and leaving
full screen with one window and with four. The report kind, the verdict and the
commit-range state are `plugins/reports/plugins/interaction-budget`'s.

## Why

A series of fixes cut the switch from ~34k elements restyled (≈ 1–2 s of
forced style recalc) to ~1k enter / ~2k exit. Each regression it had was a jump
of about the document's element count — a custom property written on `<html>`,
the root theme following the focused app, a `:not(.class *)` selector toggled
on a tab, hidden tabs back to `display: none` (per window), icon sprites
rendered — and none is slow enough for the stall report to see.

## How it runs

- `e2e/fullscreen-switch-budget.ts` opens the live demo's own page
  (`/about/demo`) at the desktop
  with Sonata (the real app's code on the demo's seeded data, in a worker),
  traces `--rounds` round trips per window count, and judges the warm median
  (round 1 is cold) against `BUDGETS` — ~2× today's numbers, far under one
  whole-document restyle (~18–20k on that page).
- `machine/`: the `desktop.fullscreen-budget` supervised job runs it in main's
  checkout with `--file-reports --commit <sha>`. Main only; enqueued when a
  build run's exit marker lands (`onRunTerminal`) for a successful plain build,
  and at boot for the latest deploy — once per commit (`lock` = commit,
  checked with `latestSupervisedRun`). Not on every push: it needs the deploy
  and a browser (~2 min).
- **The script waits for the deploy to settle first** (`awaitDeploySettled`,
  e2e-harness). The exit marker that enqueues it is not the end of main's
  deploy: the convergence run then follows main's gateway, and when the commit
  changed the gateway it restarts it — and every backend — seconds later. Every
  failure 2026-11-11 … 11-14 was that race (connection refused on the page's
  own modules, the demo's in-browser host failing to load its plugins, then
  the 30 s wait for a window). The convergence run holds the namespace's
  deploy lock for its whole run; the script takes it shared and drops it.
- **Only a backend on main's current code starts a run**
  (`acrossSwitch: { cancel }`, `infra/jobs/supervised-job`). A build's exit
  marker lands as main switches, and the backend main is leaving used to
  start the run from its own slot — the script of the commit main had left,
  held past the switch beside the new backend's boot (74–112 s,
  report-1795631244-pwb5aj). Now it starts nothing (no row, so the new
  backend's boot warm-up still finds the commit unmeasured and measures it),
  and a run a previous backend left going is cancelled at the next boot — a
  cancelled run does not count as measured (`latestSupervisedRun`'s
  `cancelled`), and its own `onEnded` asks again for its commit. A commit a
  backend adopted (no restart) is not measured: the next restarting deploy's
  warm-up measures the latest one.
- **A commit main no longer serves is skipped, not measured.** A run can wait
  minutes for a host e2e slot; by then main may have deployed a newer commit
  (from another slot — the run still resolves main's deploy, see `infra/paths`
  § main's namespace matches by repository). The script reads the build
  receipt and, when it is `ok` for another commit, prints `superseded: …` and
  exits 0 — that commit's own run measures it.
- **The way back is the launcher's "Back to Desktop"** (`openBackToDesktop`,
  `windows/e2e`), drawn by the embed itself — not the action bar's Layout
  control. Layout is a developer-only view option (`audience: "developer"`), so
  on an install whose user has Developer mode off (the default) the gear shows
  no "Desktop" radio: every run from 2026-11-19 timed out there (30 s
  `waitFor`) and exited 1 — nothing to do with the platform. The launcher is
  every audience's way back and reads no page config, so the run measures the
  same switch whoever's machine it runs on. The 403 on
  `POST /api/analytics/collect` in those transcripts is main refusing the
  demo's tracker beacon from an agent session (the endpoint declares no
  `agentWrite`); the client files nothing for it and it fails nothing.
- Reading a run on main: `job_runs` shows two rows per commit — a ~100 ms
  `suspended` one (claim + spawn) and, ~80 s later, a few-ms `succeeded` one
  (the wake that records the child's exit). The measurement is the child, in
  `supervised_job_runs` (`exit_code`) and its transcript in main's
  `logs/desktop-fullscreen-budget.jsonl`. A child that cannot measure (no
  browser, the demo broken, a trace with no style recalc — `traceSwitch`
  throws) exits 1: the built-in ledger dead-letters it and files a
  `job-attempt-failed` report, never "succeeded".
- **A run the machine slept through is not a failure**: it exits 81, is run once
  more when the Mac is awake, and files nothing if that one is cut too — the
  next boot asks again for its commit (`infra/jobs/supervised-job` § exit 81).
  An over-budget count from such a run is not filed either (`settleBudget`).
- On demand from any worktree: `./equin run <the script>` against your own
  build; exits 1 while over budget.

To find the cause of a jump:
`plugins/apps/plugins/desktop/plugins/windows/e2e/fullscreen-switch-profile.ts`
(both share `windows/e2e`'s `traceSwitch` / `styleRecalcs`).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The desktop.fullscreen-budget job: after each of main's successful builds, measures the elements the desktop ↔ full screen switch restyles (enter and exit, one window and four, on the demo's seeded data) and files an interaction-budget report naming the commit range when a case is over budget.
- Machine:
  - Uses: `build.onRunTerminal`
  - Register:
    - `defineSupervisedJob('desktop.fullscreen-budget')`
    - `defineWarmup('fullscreen-budget.latest-deploy')`

<!-- AUTOGENERATED:END -->
