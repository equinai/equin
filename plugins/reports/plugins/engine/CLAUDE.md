# engine

The reports ENGINE: everything that writes the `reports` table, and the
process crash capture that feeds it — `recordReport` (and its debounced
variant), the HTTP routes (`POST /api/reports`, `POST /api/reports/:id/investigate`),
the process-crash handler and the on-disk crash buffer, the change producer, the noise
backfill, retention, investigation and the worklist reads, the fix ledger,
and the fork exclusion.

Its parent (`reports`) is the PORTABLE half — the table, `reports.list`, the
`ReportKind` / `ReportNoiseRule` slots, the fan-out config and the contracts
(`reportInvestigationSink`, `ReportRecorded` (listeners)) — which every host boots,
the browser's worker included. This half needs the computer (a synchronous file
append on a dying event loop, the desktop database's change producer and fork
admin), so it is a non-portable `server/` barrel: other plugins' `server/` code
calls `recordReport`, which a `machine/` barrel could not offer them. A host
without the computer never loads it, so it records nothing and its
`reports.list` is the seed, read-only (see the parent's *Readers are live*).

## Two throttles, on two axes

`recordReport` gates every occurrence on both, and they are not
interchangeable:

- **Per fingerprint** (`server/internal/velocity.ts`) — one fingerprint firing
  repeatedly still gets its row and its count; only the bell churn is skipped.
- **Across fingerprints, per kind** (`reports/server/internal/fan-out.ts`, the portable parent's — the website's public intake admits through the same gate) — how many
  DISTINCT fingerprints of one kind may each raise their own alert per window
  (`reports.fanOutPerWindow`, default 20). Past the budget a newly-alerting
  fingerprint writes no row and no notification; it folds into one
  `report-storm` rollup (kind owned by `plugins/debug/plugins/report-storm`).
  A repeat of an already-alerting fingerprint is NOT fan-out and passes
  through untouched, and the budget refills every window — so collapse is
  temporary. A kind may raise its own ceiling via `meta.fanOutPerWindow`;
  there is deliberately no way to remove one.

`recordReport` therefore returns a discriminated `RecordReportResult`
(`recorded` | `shed` | `collapsed` | `unchanged` | `outbox`) — "the engine took ownership" must never
read as "recorded with no id".

## The bell re-alerts; a kind cannot opt out

A report IS a problem, and a problem that recurs after you dismissed it is news.
So the bell's re-alert window has a floor (`RENOTIFY_FLOOR_MS`, 10 min in
`record-report.ts`) and `meta.notifCooldownMs` is only ever a RAISE above it —
same shape as `meta.fanOutPerWindow`, and deliberately no spelling for "never".
A dismissed row comes back unread on the next occurrence past the window;
occurrences inside it only bump `count`.

## One incident, one bell

`recordReportIncident(inputs)` files reports one cause produced at one instant,
most significant first. Each lands on its own fingerprint exactly as through
`recordReport`: row, count, velocity, fan-out and shed. Then ONE notification
rings for the incident instead of one per row. It is the first report whose row
is new (never seen in this worktree) when there is one, so a new problem always
alerts unread. Otherwise it is the lead (`pickIncidentBell`). Its description
leads with `[+N related, M new]`, and its metadata lists every member
(`incidentReportIds`). Identity stays per problem and only the alert is shared.
`{ alert: false }` files an incident with every row landing as usual and no
bell (a build failure whose own bell rang); `{ announce: false }` also tells no
`ReportRecorded` listener (the supervisors' streams) — occurrences long past,
learned about late (site-reports' import of a sighting delivered hours after
it happened), history rather than news. Both a per-incident choice of the
filer, never a kind's; the rows stay on the worklist.
So never merge co-occurring reports into one fingerprint to quiet the bell:
that puts unrelated incidents on one row and hides the member that only ever
co-occurs. First user: slow-ops' per-batch bursts.

## A standing condition lives as long as the condition

An audit that re-runs (a boot warm-up, an hourly pass) re-observes the same
fact while it lasts; through `recordReport` each look is an occurrence, so a
leftover nobody touched read as a report firing on every restart
(report-1795697585-xixclh: 26 in 3.5 h). `syncStandingReports(kind, inputs)`
takes EVERY condition of the kind the audit sees now, and the engine keeps
which ones stand in `report_standing_conditions` (one row per condition,
pointing at its report):

- a condition with no standing row is filed through `recordReport` (a new row,
  or a new occurrence of the one it came back on — a fixed one regresses);
- one already standing writes nothing: `count` counts the times the condition
  arose, never the times something looked;
- one the audit no longer sees is cleared, and its report deleted (through the
  producer) when nobody took it up — no task, fix state `open`, retention's own
  rule. A report with a task or a claimed fix stays for them.

Because the audit hands over the whole set, a report cannot outlive its
condition and a condition that comes back is never mistaken for one still
standing — there is no "clear" call to forget. A caller that removes a
condition (config-orphans' Discard) re-runs its audit. The fingerprint must
name the condition itself (one stranded config); a report retention swept
takes its standing row with it, so a condition still standing is filed again,
as a reminder. Serving backend only (it throws elsewhere: the outbox would
count every hand-off). First user: `debug/config-orphans`.

## A re-read running total is news only when it grew

A monitor that judges a period so far on a schedule (client-rate: one tab's
loads in this clock hour, every 5 min) re-reads the same total once the
cause stops, and through plain `recordReport` each look was an occurrence —
a new `recent` entry, a bell past the cooldown, and a `ReportRecorded`
announcement, so every watching supervisor was woken again with nothing new
(report-1797300900-1cu1n1: "50 navigates this hour" re-sent at every tick).
Such a kind declares `tally(data) → { period, count }` on its `ReportKind`.
`recordReport` then reads the row's latest payload, under one lock per row,
and files only news (`tallyIsNews`): no row yet, a new period, or a higher
count. Anything else returns `{ outcome: "unchanged", reportId }` before the
shed and fan-out gates — nothing written, rung or announced. The kind
declares it, so no filer can forget it; a kind without `tally` keeps "every
call is an occurrence" (an identical crash that recurs IS news).

Not the same as a standing condition (above): a standing report is closed
when the audit stops seeing it; a tally's report stays, as the history of
what happened in its period.

## An occurrence says when the machine had just woken

Each occurrence `recordReport` writes carries `afterWake` (reports/core's
`ReportOccurrence`): the wake instant and how long the machine slept, when
machine-sleep's `wakeBefore` finds a sleep this backend saw end in the
`REPORT_AFTER_WAKE_WINDOW_MS` (30 s) before it — else null, and always null for
an untrusted source (a website visitor's error happened on another machine). A nap explains
much of what fires on wake: PgBouncer's timers count sleep, so a server login
the sleep interrupted times out on wake and fails that pool's clients for
`server_login_retry` (the 2026-11-14 incident: four "database crashes" in the
second after a 268 s sleep). It is a stated fact, never a filter: the report is
filed, counted and alerts exactly as otherwise. The occurrences table shows it
(After wake), and `renderReportTask` adds a **Machine wake:** line
(`afterWakeSummary`), so the investigator — who reads the same body — knows before digging. Not
de-prioritised in the worklist: "every kept occurrence followed a wake" is a
judgement over `recent` the worklist's indexed read does not make.

A backend knows only the sleeps it lived through, so a crash-buffer line
replayed by the next boot finds none (null — "not known to follow a wake").

## Every write goes through the producer

`reports` has no change-feed trigger. A crash loop UPDATEs its hot row thousands
of times a minute, and a per-statement trigger + changelog row + NOTIFY would
amplify load during the very storms it records. Instead the table has an
in-process **change producer** (`server/internal/producer.ts`,
change-feed's `defineChangeProducer`): every write is
`reportsProducer.mutate(db, (q, t) => <builder on t>, { latency })`, which runs
the statement, reads the PKs it returned and routes them to the tuples reading
them — coalesced to one flush per 2 s, so a storm costs each reader one scoped
refill per window. The four writers: `recordReport` (`writeReport`, background —
the rate-limited path routes too), `investigateReport` (interactive: flushes at
once), the noise reconcile (one statement per flip) and the nightly
retention sweep (retention deletes through the producer when the table has one).

Rules that follow:

- **A new writer goes through `reportsProducer.mutate`.** A bare
  `db.update(_reports)` — or raw SQL writing `reports` — reaches no live reader;
  the `change-feed:producer-writes` check fails on it.
- **Only the serving backend writes.** `mutate` throws in an exec child (a
  supervised job body) or a CLI: its change would reach no subscriber. Such a
  process files through the outbox (below) — and `recordReport` does that by
  itself: when `reportsProducer.writesHere()` is false it hands the report to
  `reportOutboxSink` (result `{ outcome: "outbox" }`), whose writer the outbox
  plugin attaches in every boot mode. So a sink handler that files reports
  (a missed query deadline, an ended idle transaction) works unchanged in a
  supervised child.
- **Volatile.** A change still pending in the 2 s window is lost on a restart;
  an open reader reloads in full when it resubscribes. Within one subscription a
  lost change heals the window's membership but not the values of rows already
  shown. No reader of `reports` may be L2-persisted (A6, live-state-snapshot).
- **The bell and the pane disagree during a burst, by design.** While a
  fingerprint is rate-limited the bell stays quiet, but its row's count keeps
  moving in an open pane (every 2 s).

## Typed server reports: `serverReportSink` and `serverFatalSink`

server-core files a typed report (`kind` + `data`) one of two ways, decided by
whether the process lives on:

- **`reportServer`** — the process keeps running (a narrower jobs runner
  forfeited, a restart the anti-loop latch suppressed). A held sink the engine
  handles with plain `recordReport`, async (`serverReportHandler`).
- **`exitWithFatalReport(report, exit)`** — the process exits on the spot (the
  jobs runner floor, a dead runner). It takes the exit and returns `never`, so
  a synchronous report from a process that lives on has no spelling. The
  engine's `serverFatalSink` handler (`fatalReportHandler`) writes
  synchronously: the serving backend appends a line naming its kind to its
  crash buffer (replayed by its next boot's `flushBufferedReports`); any other
  process (an exec child) hands it to `reportOutboxFatalSink`, which
  `reports/outbox` writes synchronously.

Both handlers are `sinkHandlers` entries (`server/internal/fatal.ts`), attached
in every boot mode.

## Sync writes only on a dying process

`server/internal/crash-append.ts` is the one synchronous file append (a
sanctioned `blocking-fs/no-sync-fs` exemption), and only the dying path
reaches it: the crash handler's `crash-buffer-sync` lane (an uncaught
exception on the serving backend) and the `serverFatalSink` handler. A sync append on a backend that lives on freezes its
JS thread for as long as the disk answers (3-13 s stalls on main), so every
path a serving backend survives — a rejection, `reportServer` — records
asynchronously. Never import it from anywhere else.

## Process crashes: `processCrashSink`

An uncaught exception or unhandled rejection is caught by server-core's own
listeners, which each process entry point (`serve`, `runExec`) installs before
the graph loads, and dispatched to `processCrashSink`. The engine handles it
through `sinkHandlers` (`server/internal/process-hooks.ts`), so an exec child's
crash — a supervised job's body throwing outside its await chain — is filed
too. Where it is written is one decision, `crashWriteLane(event, serving)`:
a synchronous write is safe on a dying process (an uncaught exception: the
listener exits 1 next) and on one that does not serve (an exec child, a CLI, a
serving backend still booting), and freezes only a serving backend that lives
on. So:

- **uncaught exception, serving** (the ready backend): its crash buffer, sync;
- **not serving, either event**: `reportOutboxFatalSink`, sync — durable
  before the handler returns, so a boot that rejects and then exits, or an
  exec child's rejection after its shutdown drained the async writes, is still
  filed; with no outbox writer attached it answers false and says so;
- **unhandled rejection, serving** (survived): `recordReport`, async; a failed
  write is printed. Before the handler attaches,
the serving backend's boot crashes belong to `debug/boot-events`. The engine
installs no listener itself: `server-core/no-process-crash-listener` forbids it.

## Noise is judged when recorded, re-judged only when the rules change

`noise` (and the bell's `muted`) is computed by `recordReport` from the
`ReportNoiseRule` contributions and the row's own fields — `staleOrigin`
included, which is a fact of the occurrences: every reporting tab's bundle
differed from the graph the server served AT THAT MOMENT, stored on the row and
never re-derived (judging an old row against today's graph calls every report
filed before the last deploy stale; it did, 2026-06 → 2026-11, muting real
crashes on the first boot after each push). It is sticky: one occurrence from
a tab on the served graph clears it for good, so the upsert takes each
occurrence's noise verdict for the fact the row ends with (`NoiseVerdicts`).
That fact is shown, never judged on. What the noise follows is `skewProven`
(sticky the same way): the occurrence PROVED version skew by its source's
proof (reports/core's `SKEW_PROOF`) — a failed load by the 404 file the tab
named (`missingFile`), re-checked by build/server-build-id's
`isRetiredBuildFile`; another build's stored entry by `staleOrigin` itself.
reports/core's `versionSkewExplains` reads it; see `noise-rules`.

So the stored flags only go stale when the rules' code changes. The
`reports.backfill-noise` warm-up stamps them with the source digest of that
code (every rule's `code` module plus `noise-input.ts`, the row → rule input
mapping, and reports/core's `version-skew.ts`) in `reports_reconciled`; a boot whose digest matches reads one row
and stops. Only a changed digest re-runs the O(reports) pass (every row
re-judged, every linked notification's `muted` synced). Keep a rule's module
and `noise-input.ts` importing nothing but types — whatever they load counts.

## Fixed, and whether it held: the fix ledger

A report's fix is DERIVED, never set by hand (plan:
`research/2026-11-08-reports-fix-state-and-regressions.md`). Three facts, each
stamped by the code that observes it, in `report_fixes` (main's only, excluded
from forks; `server/internal/fix-ledger.ts`):

- **Landed** — a commit on main names the report: `./equin push
  --fixes-report <id>` stamps `Fixes-report: <id>[, <id>…]` on every commit of
  the push (validated against main's reports by `cli/`; a `Fixes-report:` line in
  `-m` is refused), beside the required `Fix-level: <level>` (`--fix-level`,
  one of `FIX_LEVELS` in `reports/core`; the ledger ignores it, the
  scoreboard reads it — see push's CLAUDE.md). `ingestFixClaims` reads them (`fix-trailers.ts`, one claim
  per report and push, keyed by the push's newest commit) on every advance of
  main (ref reaction) and at boot.
  A fix that landed WITHOUT naming its report (history cannot be rewritten) is
  claimed later by a push of its own: `./equin push --report-fixed-by
  <id>@<sha>` stamps `Report-fixed-by: <id>@<full sha>` (the sha must already
  be on main). From a clean tree with nothing else to land, push makes that
  claim an empty commit of its own (`-m` required), rather than landing nothing
  (`push/cli/fix-claim.ts`). The fix is THAT commit — deployed and regressed are judged on
  it exactly as above — and the claim lands when its push does. Chosen over
  git notes: a claim commit rides the one path that reaches main (validated,
  reviewed, append-only, read by the same `git log` and ref reaction), where a
  notes ref is mutable, pushed and fetched separately, and watched by nothing.
  A new claim is first judged against the occurrences the report already
  recorded (`recent`): one from code containing the fix regresses it at once,
  so a wrong retroactive claim is loud, never a quiet "fixed".
  An occurrence recorded without a commit is no evidence here (the next one,
  once the fix is live, is — `regresses`). Push refuses a retroactive claim
  for a report that already has a fix: the newest claim is the standing one,
  and an older commit must not stand in for the fix in force.
  A claim naming a report main's database does not hold (a typo'd id, another
  instance's report, one swept before its claim was read) is filed as an
  `UnknownFixedReport` server error ONCE per claiming commit and remembered in
  `report_fix_claims_unknown`: every advance of main re-reads a day of
  history (all of it when the ledger is empty), and before that table one
  wrong trailer re-filed the crash on every pass (report-1794543026-sp3rlj,
  760 occurrences from three commits).
  Only this instance's own claims are filed: a claiming commit in the history
  of a fetched upstream release (`infra/git/remotes`' `upstreamCarried`: what
  `./equin upstream merge` brought in) names upstream's reports, so on a fork
  it is recorded in `report_fix_claims_unknown` (it still lands should the
  report appear) and never filed (GitHub #6: one merge filed 77). The canonical
  repo fetches no releases, so every claim there is its own. Claims a fork
  recorded before this rule stay recorded; the crashes they filed age out with
  retention.
- **Deployed** — main's backend pin AND its served bundle's `.build-commit`
  contain the commit (`stampDeployedFixes`, at `onAllReady` — a deploy restarts
  main — and on a restart-skip adoption). So "fixed" never precedes the code
  shipping.
- **Regressed** — an occurrence whose code contains the fix
  (`fix-regression.ts`, judged off the write path for a pending or fixed row
  only, memoized per commit pair), or whose code cannot name its commit once
  the fix is live. The first such occurrence wins.

`fixStandingOf` (`reports/core/fix-state.ts`) turns the newest row into
`open | pending | fixed | regressed`; `deriveReportFixState` is the ONE writer
of `fix_state` / `fix_commit` / `fix_state_at`. Every occurrence carries the
commit its code ran (`recent[].commit`, `last_commit`): this backend's pin
(`server-build-id`'s `serverPinCommit`) unless the report names its own — a
tab's bundle commit, an outbox entry's writer, a crash-buffer line's
writer (`replayedReportInput`: the next boot replays it, and may run other
code — a replay stamped with the replayer's pin once read as a regression).

On a change of state the report's notifications say so in place
(`restateByMetadata`, the `state` line: fix on its way / fixed by / came back
after); a regression rings a NEW row on top (`bellKeyOf`) in the kind's own variant —
its `recurred` state, not an error variant, keeps its toast up — and unlinks the
old investigation task so the report is back on the worklist
(`reportWorklist`: no task, not noise, open or regressed).

The next investigation is not told it is new: `renderReportTask` appends a
**Fixed before** section from the ledger (`server/internal/fix-history.ts` —
each fix's commit, subject and conversation from main's log, when it went
live, how long it held and the code that fired again) and, when a fix came
back, asks the agent to explain why it did not hold and to fix one level up.

## The report history outlives the reports

`reports` rows are swept after 7 days (an investigated one — `task_id` set — never; one
a commit claimed fixed only 30 days after its fix state last changed, so the ledger
can still see the fix hold or regress: `server/internal/retention.ts`), a report's
fixes cascade away with it and
`hourly` keeps 24 hours — so "is the app converging?" had no answer past a week.
Three tables keep that history (`server/internal/tables.ts`), filled by triggers
(`server/internal/trend-triggers.ts`, the `reports.trend` trigger set) so every
writer is counted with no writer code:

- `report_trend_days` — occurrences per UTC day and kind (the day a write
  recorded them), from `reports` inserts and every raise of `count`;
- `report_fingerprints_seen` — every cause ever seen, with its first occurrence;
  a fingerprint swept with its report and seen again keeps its first row (a
  recurrence, not a new cause);
- `report_fix_days` — per landing day and the fixed report's kind, fixes landed
  and how many of THOSE came back since (a cohort: a regression is counted on the
  day its fix landed), from `report_fixes` inserts and the stamping of
  `regressed_at`.

`loadReportTrend(sinceDay)` (server barrel) reads them — the seen set joined with
the live `reports` rows, and the fix counters with the ledger rows still alive
(the larger per day), so the days before the triggers existed are counted as far
as the surviving rows go. Kept 400 days. Read by `stats/scoreboard`.

## Filing from a process with no server

`recordReport` runs inside a backend. A process with no server — a
`./equin` CLI run, a supervised child — files through the **report
outbox** instead (`plugins/reports/plugins/outbox`): `fileReportFromProcess`
writes one JSON file into a host-global directory, and main's backend records it
under the server-only `cli` source. An entry may carry the writer's merge-base
and the files it is about; main drops it when it has changed those files since,
so out-of-date code does not file reports. See that plugin's CLAUDE.md.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Records server/frontend crashes as deduped reports (recordReport: per-fingerprint velocity, per-kind fan-out ceiling, duress shedding, bell notifications), files investigation tasks on demand, files every crash the process's listeners catch (processCrashSink, in every boot mode: an uncaught exception synchronously — the crash buffer from a ready serving backend, the report outbox from anything else — and a survived rejection asynchronously), files server-core's typed reports (reportServer, async; exitWithFatalReport, synchronously on the way out) and replays the on-disk crash buffer, and owns the reports table's change producer, retention and fork exclusion.
- Server:
  - Contributes:
    - `change-producer` "reports"
    - `fork-data-exclusion` "report_fingerprints_seen"
    - `fork-data-exclusion` "report_fix_claims_unknown"
    - `fork-data-exclusion` "report_fix_days"
    - `fork-data-exclusion` "report_fixes"
    - `fork-data-exclusion` "report_standing_conditions"
    - `fork-data-exclusion` "report_trend_days"
    - `fork-data-exclusion` "reports"
    - `change-feed-exclusion` "report_fingerprints_seen"
    - `change-feed-exclusion` "report_fix_claims_unknown"
    - `change-feed-exclusion` "report_fix_days"
    - `change-feed-exclusion` "report_standing_conditions"
    - `change-feed-exclusion` "report_trend_days"
    - `db-trigger` "reports.trend"
    - `restart-skip.adopted` "the report fixes the adopted commit contains (deployed)"
  - Uses: 39 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `reports` ×13
    - `build/server-build-id` ×4
    - `shell/notifications` ×4
    - `database/db-triggers` ×2
    - `infra/host/duress/shed` ×2
    - `network/live/change-feed` ×2
    - `primitives/commit-list` ×2
    - `build/restart-skip/hooks.RestartSkip`
    - `database/admin.ExcludeFromFork`
    - `database.db`
    - `ids.idRef`
    - `infra/endpoints.implement`
    - `infra/git/git-watcher.defineRefReaction`
    - `infra/host/machine-sleep.wakeBefore`
    - `infra/retention.defineRetention`
    - `infra/warmup.defineWarmup`
    - `packages/source-digest.sourceDigest`
  - DB schema: `plugins/reports/plugins/engine/server/internal/tables.ts`
  - Exports (types):
    - `IncidentOptions`
    - `RecordReportResult`
    - `ReportTrend`
    - `RestateOccurrence`
    - `RestateResult`
    - `StandingSyncResult`
  - Exports (values):
    - `DEFAULT_REPORT_DEBOUNCE_MS`
    - `investigateReport`
    - `linkReportsToTask`
    - `loadReportTrend`
    - `recordReport`
    - `recordReportDebounced`
    - `recordReportIncident`
    - `renderReportTask`
    - `reportOutboxFatalSink`
    - `reportOutboxSink`
    - `ReportOutboxWriter`
    - `reportWorklist`
    - `reportWorklistCounts`
    - `restateReportOccurrence`
    - `syncStandingReports`
  - Register:
    - `defineWarmup('reports.backfill-noise')`
    - `defineJob('retention.reports')`
    - `defineJob('retention.report_trend_days')`
    - `defineJob('retention.report_fix_days')`
    - `defineJob('retention.report_fingerprints_seen')`
    - `defineRefReaction('reports.fix-claims (refs/heads/main)')`
- Machine:
  - Uses: `infra/endpoints.implementMachine`
- Cross-plugin:
  - Imported by: 45 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `debug` ×16
    - `conversations` ×6
    - `apps` ×5
    - `infra` ×5
    - `reports` ×4
    - `database` ×3
    - `backup`
    - `build/failure-report`
    - `framework/cli/push`
    - `integrations/github-events`
    - `page/place/google`
    - `stats/scoreboard`
- Exemptions:
  - Exempts itself from:
    - `sink-safety/no-adhoc-file-sink` — `server/internal/crash-append.ts` (sanctioned)
    - `blocking-fs/no-sync-fs` — `server/internal/crash-append.ts` (sanctioned)
    - `boundaries/no-platform-api` — `server/internal/buffer.ts`, `server/internal/crash-append.ts` (debt)
- Cli:
  - Exports (types): `FixedReports`
  - Exports (values):
    - `fixesReportTrailer`
    - `fixLevelTrailer`
    - `resolveFixedReports`

<!-- AUTOGENERATED:END -->
