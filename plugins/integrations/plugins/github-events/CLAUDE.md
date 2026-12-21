# github-events

GitHub's runs and releases, pushed into equin — no polling. Design:
[`research/2026-11-18-global-github-release-events.md`](../../../../research/2026-11-18-global-github-release-events.md).

## Watches — an open set

The plugin that owns a repo says what to follow, in its own `server/`:

```ts
GitHubEvents.Watch({
  repo: SOURCE_REPO,
  workflow: "installer-release.yml",   // the file under .github/workflows/
  releases: true,                      // follow the repo's Releases too
  headIsRunName: true,                 // the workflow's run-name is its ref (manual runs)
  remedy: ({ repo, head }) => [ "…re-publish command…" ], // extra lines for the failure task
});
```

Contributors today: `installer/release-assets` (the product repo's release
workflow and Releases), `database/client-tools` and `database/pgbouncer` (the
daily Build and Publish of the embedded packages). Everything here reads them
through `githubWatches()` / `watchedRepos()` / `watchFor()` /
`releasesWatched()` — never by name. An event of anything unwatched is dropped.

## Transport (`machine/`)

- **Who runs it.** Main's backend on the checkout that publishes (no upstream:
  `resolveUpstreamRemote` → `is-publisher`), started in `onReady` — never in a
  worktree, a clone, or an exec child. Everywhere else the status is `off`.
- **One forwarder per watched repo** (`github-events.forwarder`, a
  `defineDaemon` with backoff that never gives up, at most 2 min apart —
  offline, a forwarder dies at once, and five rapid deaths left it stopped
  for good once the network was back; one that can never work stays
  `reconnecting` with its own words, attention): `gh webhook forward --repo=<r>
  --events=workflow_run,workflow_job,release --url=<main's delivery URL>
  --secret=<random per start>`. Per repo, not per org: org hooks need the
  `admin:org_hook` scope; repo hooks work with `repo` + `workflow`.
- **The extension binary itself runs**, through a `/bin/sh -c` that first
  deletes any forwarder hook (`config.url` =
  `https://webhook-forwarder.github.com/hook`) a hard kill left on the repo,
  then `exec`s the extension. A repo holds one forwarder hook (a second start
  fails `422 Hook already exists`). The extension (v0.2.0) creates its hook
  once, at start, and never deletes it itself (no signal handler); GitHub
  drops it once the relay socket closes. Running it through the `gh` wrapper
  would orphan the extension on a SIGTERM to the wrapper.
- **A forwarder whose hook is gone is replaced.** The extension has no read
  deadline, and its reconnect never fires (gorilla/websocket v1.5.0's
  `IsCloseError` does not unwrap the error it is handed), so any socket error
  ends the process, and a socket left half-open by a machine sleep ends it
  only much later. Meanwhile GitHub's relay closed its side and dropped the
  hook: the extension runs on and forwards nothing (2026-12-13: "expected one
  forwarder hook, found 0" at every dark wake for hours,
  report-1797186709-gvd1ak). So **a wake checks every forwarder's hook it
  knows the id of** (`forwarderHookChecks`, the owed-work ledger again, one
  `gh api …/hooks` per repo) — **once the machine has slept ≥ 60 s in total
  since that hook was last known held** (its start, an accepted ping, an
  active check, a delivery: `machine/internal/hook-loss.ts`). A nap never
  costs the hook (every loss seen came after ≥ 336 s asleep), and a Mac in a
  2 s sleep / 5 s dark-wake loop otherwise listed every repo's hooks every
  ~10 s (report-1797731100-ddiyia). And a ping that finds no hook answers
  `no-hook` instead of throwing. Either way a start with no hook, or with
  its hook inactive after such a sleep, is ended and started again at once
  (`replaceNow`, `infra/spawn/daemon`): logged, and on the health row as
  `reconnecting` with why. A fresh start that finds no hook again right
  after a replacement, with no sleep between, is reported rather than
  replaced again (something else removes the hook; no replace loop).
- **No forwarder work runs in a dark wake.** A lid-shut Mac dark-wakes for
  ~2 s every ~15 min; a start made there loses its socket as the machine
  sleeps again, before any sleep is measurable. Pings, hook checks,
  replacements and catch-ups are held while the sleep clock reads a dark wake
  (`heldByDarkWake`, the ledger's `held`): they stay owed and run at the next
  full wake. A held wake starts no attempt and logs a repo's hold once per
  held stretch (a 4 %-battery Mac dark-wakes every ~8 s: 111 held runs per
  5 min before, report-1797885300-7lf0fs). The next full wake is a wake
  from sleep, or a dark wake turning full with no sleep (machine-sleep's
  `onWakeTurnedFull`: a lid opened mid dark wake; the hold
  reads `inDarkWake`, which notes the dark stretch so its end is heard). A
  forwarder that dies there is still respawned by its daemon; the no-loop
  guard judges only a replacement, by the sleep since it began (`replacedAt`),
  so such a respawn's loss is replaced at the next full wake, not reported.
- **Not set up** (no `gh` on the PATH, or no `cli/gh-webhook` extension under
  `~/.local/share/gh/extensions/`) is a state the health row shows with its
  fix (`gh extension install cli/gh-webhook`), not an error. The extension is
  not an `infra/deps` dependency: deps has no installer kind for a gh
  extension (it would have to live where gh looks for it, under gh's own data
  dir, and use gh's auth).
- **The delivery URL** is `namespaceUrl(main, endpointPath(…),
  servedGatewayPort())` — never a spelled port.

## Deliveries

`POST /api/github-events/deliveries` is `access: { public }`: the gateway
stamps a forwarded request a visitor (`x-forwarded-*`). Its authentication is
`X-Hub-Signature-256`, checked over the raw bytes, constant-time, against each
running forwarder's current secret — the one that verifies names the repo
(and the payload must agree). Nothing is parsed before that; a bad signature is
a 401 whose body (kept in main's `http-refusals` log) says why and names its
sender (`machine/internal/refusal.ts`): event, `X-GitHub-Delivery`,
`X-GitHub-Hook-ID` and the hook's target — and whether that hook is a current
forwarder's (learnt from its ping or a delivery it signed: then the body
changed on the way or the secret is wrong) or none (a forwarder start that is
gone, or another webhook pointed here). The body echoes only the caller's own
headers (the endpoint is public); the running forwarders' repos and hook ids go
to the `github-events` log channel beside it.

- **The ping is asked for, not awaited.** GitHub pings a hook once, when the
  extension creates it — before the extension has dialled GitHub's relay, so
  that ping can land on no listener (relay 404) and is never sent again. Once
  the extension writes `FORWARDER_READY_LINE` (its socket is open; again after
  each reconnect it makes itself), `pingForwarderHook` asks GitHub for another
  (`POST repos/<r>/hooks/<id>/pings`). **It activates the hook first**: the
  extension creates its hook `active: false` and PATCHes it active only
  AFTER that line, so a ping reading it in between must not take inactive
  for a loss. The same idempotent PATCH makes it active whichever lands
  first — unless a hook-costing sleep passed since the start (a ping still
  owed at a wake): then inactive is a loss, replaced. The wake's hook check still
  reads `active`: it only sees hooks a ping or delivery named, already
  active. And any delivery the current forwarder
  signed also marks it `connected` (owing the catch-up a ping would have).
  **The ping is owed until GitHub accepts one** (`forwarderPings`, the same
  owed-work ledger as the catch-up): until then the forwarder stays
  `connecting` (not confirmed yet). A `gh` call a machine sleep cut — begun
  in a dark wake, its 30 s bound spent at the next wake (2026-12-08, twice on
  equinai/pgbouncer-embedded) — is asked again at once and logged, not
  reported; a wake asks again for any still owed; a connect (ping or
  delivery) or the forwarder's death settles it.
- `ping` (on connect): the forwarder is `connected`, and one **catch-up** runs:
  each watched workflow's 10 newest runs and, for a releases watch, the 5
  newest releases (`gh api`), through the same upserts. Never on a timer.
  **A catch-up is owed until one succeeds** (`machine/internal/owed-work.ts`):
  a failed one is run again at the repo's next ping and at the next machine
  wake (machine-sleep's `onSleepReadingChanged`). An attempt the machine
  slept through (its sleep clock moved between its start and its failure)
  was cut by the sleep (begun in a dark wake, reset at the next wake), so it
  is run again at once and logged on the `github-events` channel, not
  reported. An attempt that never reached GitHub (`GhUnreachableError` from
  `integrations/github-cli`: DNS, connect, network unreachable — the Wi-Fi
  not back yet at a wake, 9 false crashes on 12-15) is logged and stays
  owed until the next ping or wake, never reported. The same holds for the
  per-wake hook check and the ping. Any other failure (GitHub answered an
  HTTP error, or the sleep clock cannot be read) is reported every time.
  No network-reachability signal exists yet, so an attempt deferred this way
  waits for the next wake or reconnect, not for the network to come back.
- `workflow_run` of a watched workflow: upsert into `github_runs` (key
  `<repo>#<run id>#<attempt>`; an older `updated_at` never overwrites a newer
  one). When it completes: file its failure, and re-read the repo's releases
  (an asset upload sends no `release` event).
- `workflow_job` (any): **followed to its run** (`machine/internal/job-run.ts`) —
  the run attempt is read (`gh api …/runs/<id>/attempts/<n>`) and ingested as
  a `workflow_run` delivery is. This is the live path in practice: GitHub's
  `cli` forwarder hooks get `workflow_job` deliveries but no `workflow_run` and
  no `release` ones, though subscribed to all three (seen 2026-12-02: a release
  run sent 11 job deliveries and nothing else — the releases row waited for
  main's next restart's catch-up). A completed job whose run still reads in
  progress may be the last: the attempt's jobs are read and, every one
  completed, the run is ingested as ended (`runEndedByJobs`: the most telling
  job conclusion, the last job's completion). Then, if it failed, merged into
  its run's `failedJobs` (with the failed step names).
  **A just-created run's attempt may not be served yet** (2026-12-08: a 404
  2 s, and a `null` body 1 s, after a scheduled run was created — 2 of the 13
  runs since job-following landed): `readRunAttempt` (`attempt-read.ts`)
  reads again after 1, 2 and 4 s (a bound around GitHub's own consistency),
  then answers `not-readable-yet`, logged, never a crash. A job not completed
  yet leaves its run to its own later deliveries; a completed one (possibly
  the run's last) owes the repo a catch-up.
- A body its schema refuses throws naming what it was: a delivery's event
  (`parseDelivery`), a `gh api` read's path and body (`parseGhAnswer`).
- Not live: a Release published by hand, with no watched run behind it — the
  next catch-up reads it.
- `release` of a releases-watched repo: upsert (or delete) `github_releases`.

## Report kind `github-run-failed`

Filed in-process (`recordReport`, source `server-github-events`) when a watched
run attempt completes with `failure` / `timed_out` and its event is not
`pull_request` — once per attempt: `reported_at` is claimed before recording
and given back if recording throws. A catch-up files only the newest run of
each head. A run with no failed job delivered reads its jobs from GitHub first.
Fingerprint `repo + workflow + head`, so a re-run of the same tag, or the same
cron failing again on main, lands on one row. No `code` staleness: this is
GitHub's state, and a later green run does not close the report.

## Readers

- `github-events.runs` / `github-events.releases` — live windows over the
  tables.
- `github-events.status` — `off` / `not-set-up { reason, fix }` / `on` with
  each forwarder's `connecting | connected | reconnecting | failed`; the
  **GitHub events** health row. A forwarder reconnecting because its start
  never reached GitHub (its last words about its own way there — a line
  naming main's delivery URL is a failed post to main, never read so — name
  a could-not-reach failure, `unreachableCodeOfText`) carries `dial`, noted with the internet monitor;
  when every reconnecting forwarder has one, the row is caused by the
  internet (folded while the machine was offline).
- `newestRunOf` / `releaseOf` / `forwarderStatusOf` (machine) — what the
  publisher's releases row (`upstream`) reads of the newest tag.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: GitHub events in the browser: the health report's GitHub events row (on the publisher's main only — absent elsewhere): connected once GitHub pinged every watched repo's forwarder, pulsing while one connects, attention while one reconnects or gave up (naming why) or while forwarding is not set up (with the command that sets it up); and the github-run-failed report kind's Debug → Reports summary line. GitHub events, every host's half: the GitHubEvents.Watch contribution (repo, workflow file, releases?, remedy? — an open set each repo's owner contributes, read through githubWatches / watchedRepos / watchFor), the github_runs table (one row per run attempt of a watched workflow: status, conclusion, head, failed jobs and steps, reported_at) and github_releases (one per release of a watched repo: draft, asset names), served as the github-events.runs / github-events.releases live windows and swept after 180 days / 2 years, and the github-run-failed report kind (fingerprint repo + workflow + head; its task names the failed jobs and steps, the run, `gh run view <id> --log-failed`, and the watch's own remedy).
- Web:
  - Contributes:
    - `HealthReport.Row` "GitHub events"
    - `Reports.KindView` → `GitHubRunFailedSummary`
  - Uses:
    - `network/live.useLive`
    - `reports.Reports`
    - `shell/health-report.HealthReport`
    - `shell/health-report.HealthStatus`
    - `shell/health-report.ownFailure`
- Server:
  - Contributes:
    - `resource.declare` "github-events.releases"
    - `resource.declare` "github-events.releases:groups"
    - `resource.declare` "github-events.releases:rows"
    - `resource.declare` "github-events.runs"
    - `resource.declare` "github-events.runs:groups"
    - `resource.declare` "github-events.runs:rows"
    - `resource.declare` "github-events.status"
    - `report-kind` "github-run-failed"
  - Uses:
    - `infra/entities.defineEntity`
    - `infra/retention.defineRetention`
    - `network/live.serveCollection`
    - `reports.ReportKind`
    - `reports.ReportRow`
  - DB schema: `plugins/integrations/plugins/github-events/server/internal/tables.ts`
  - Exports (types):
    - `GitHubWatch`
    - `WatchedRunFailure`
  - Exports (values):
    - `_githubReleases`
    - `_githubRuns`
    - `GitHubEvents`
    - `githubWatches`
    - `releasesWatched`
    - `watchedRepos`
    - `watchFor`
    - `workflowFileOf`
  - Register:
    - `defineJob('retention.github_runs')`
    - `defineJob('retention.github_releases')`
  - Resources:
    - `github-events.releases` (keyed, window)
    - `github-events.releases:groups` (push)
    - `github-events.releases:rows` (keyed, point)
    - `github-events.runs` (keyed, window)
    - `github-events.runs:groups` (push)
    - `github-events.runs:rows` (keyed, point)
    - `github-events.status` (push, notified, capped: WATCHED_REPOS_MAX)
- Machine:
  - Uses:
    - `infra/endpoints.machineHandler`
    - `network/live.serveValue`
  - Exports (values):
    - `forwarderStatusOf`
    - `githubEventsStatusServed`
    - `newestRunOf`
    - `releaseOf`
  - Register: `defineDaemon('github-events.forwarder')`
  - Routes: `POST /api/github-events/deliveries`
- Core:
  - Uses:
    - `fields.FieldsRecord`
    - `fields.fieldsToZodObject`
    - `fields.nullable`
    - `fields/bool/config.boolField`
    - `fields/date/config.dateField`
    - `fields/int/config.intField`
    - `fields/json/config.jsonField`
    - `fields/text/config.textField`
    - `ids.externalIdField`
    - `infra/endpoints.defineEndpoint`
    - `infra/entities.entityRef`
    - `network/live.liveCollection`
    - `network/live.liveValue`
    - `packages/list-bound.cappedList`
    - `packages/unreachable.UnreachableFailureSchema`
  - Exports (types):
    - `FailedJob`
    - `ForwarderState`
    - `ForwarderStatus`
    - `GitHubEventsStatus`
    - `GitHubRelease`
    - `GitHubRun`
    - `GitHubRunFailedPayload`
  - Exports (values):
    - `FAILED_JOBS_MAX`
    - `FAILED_STEPS_MAX`
    - `FailedJobSchema`
    - `ForwarderStateSchema`
    - `ForwarderStatusSchema`
    - `GITHUB_RUN_FAILED_KIND`
    - `githubDeliveryEndpoint`
    - `githubEventsStatus`
    - `GitHubEventsStatusSchema`
    - `githubReleaseFields`
    - `githubReleaseKey`
    - `githubReleases`
    - `GitHubReleaseSchema`
    - `githubReleasesEntityRef`
    - `githubRunFailedFingerprint`
    - `githubRunFailedMessage`
    - `GitHubRunFailedPayloadSchema`
    - `githubRunFields`
    - `githubRunKey`
    - `githubRuns`
    - `GitHubRunSchema`
    - `githubRunsEntityRef`
    - `isReportableFailure`
    - `RELEASE_ASSETS_MAX`
    - `WATCHED_REPOS_MAX`
- Cross-plugin:
  - Imported by:
    - `database/client-tools/publish-watch`
    - `database/pgbouncer/publish-watch`
    - `installer/release-assets`
    - `integrations/github-events/runs-arm`
    - `upstream`
- Exemptions:
  - Exempts itself from: `billing:no-undeclared-host` — `machine/internal/gh.ts` (sanctioned)
- Sub-plugins:
  - **`runs-arm`** — The GitHub arm's presence on the merged run surface: a row opens its run on GitHub, a failed one offers Investigate, and the workflow / ref / repository / commit / status columns only a GitHub run…

<!-- AUTOGENERATED:END -->
