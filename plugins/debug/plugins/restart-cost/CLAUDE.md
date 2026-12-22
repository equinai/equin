# restart-cost

The daily **restart cost** report (decision D29 = A, dec-1795755542-58umxc).

Since D26 step 3 (slow-ops' `findings.ts`), a per-op finding seen while every
tab was waiting to be live again after a restart — a slow-op, an op-rate
boot-window burst, a slow `onReady` hook — files no report of its own: it is
evidence of the restart's `live-again` reports, which file only past their
budget. Replayed over the week before, 19 of the 41 reports that led to a real
fix would have filed nothing that way. Their work is still paid on every
restart (main restarts ~60–130 times a day), so this plugin keeps it visible:
once a day it ranks what the restarts held, by own time.

## What is counted

Every finding slow-ops holds (`onHeldFinding`, one listener, each call on its
own microtask) **in this backend's restart replay** (`via: "restart"`, ready →
replay settled; `isRestartCost`, `server/internal/fold.ts`). A tab's item held
in its wait is not counted: it is the latency that one tab saw — once per open
tab, of work a server finding already counts (or of a page load, or a plain
network drop) — and its restart's `live-again` report already alerts on it.
Nor is a tab's item in no wait of its own: slow-ops judges a tab's item by its
tab alone (`Finding.seenBy`), so none can be held `via: "restart"`. Until
2026-12-22 such an item fell through to the server's window: one `/files` tab
suspended for 2 h 32 min woke 5 min after a restart, its items "overlapped"
the replay, and they took all ten slots of 2026-12-21 (`update billing.meters`
2,388,353 s in an 86,400 s day; report-1797898800-sw7ewr).
Background work is never held, so never here either.

An op's cost is its **own** time (`Finding.ms`); an op-rate burst's is its
calls' own time in the window (`Finding.calls`, kept apart from `ms` so the
evidence an end-to-end report lists still sorts a count last), a boot hook's
its duration. The own-time split (CPU / stalled off-CPU / awaiting DB / I/O /
other, runtime-profiler's `ownSplit`) is summed over the findings that carry
one (server spans) and reported with the part of the total it covers.

**Restarts are judged by what their tabs waited.** Each tab's recovery after
its socket dropped (latency-ledger's raw `latency_ledger_recovery`: drop →
every read its reconnect replayed answered, awake time) is attributed to the
restart it recovered onto (`attributeRecoveries`, `server/internal/recovery.ts`):
the restart serving when the tab came back (the last ready at or before its
end), provided the tab dropped before that ready or within `SWAP_SLACK_MS`
(30 s) after it. The gateway closes the old backend's sockets once its
readiness probe sees the successor: 75 ms after ready on a calm host
(measured), seconds on a loaded one. A drop later in a backend's life (a
network blip recovered onto the same backend) counts for none; a drop before
a cold boot's ready counts for that boot; a recovery cut at the 60 s cap before
any new backend answered goes to the first restart ready after its drop,
within `CENSORED_REACH_MS` (10 min). Only a person's wait counts: the
backend's socket, not hidden or slept through, not automated. A restart's
wait is its slowest such tab's. The tab's clock is compared with the
backend's: sound for a tab on the machine itself, off by the skew for a tab
on another device.

**Queue gates are evidence, never a ranking.** A `wait <layer>` on a queue
gate (`read-admit`, `db-acquire`, a mutex — `Finding.queued`, from the
profiler's `SlowWait.kind`) is readers' waits summed, in parallel. That sum is
the herd's size times the drain: a loaded host that slows the drain 2–3×
pushes the whole herd (~150–250 readers) past the profiler's 2 s bar at once,
and the sum grows far past what any tab waited. Ranked by it, 2026-12-18's
`wait read-admit` read 3,567 s against 76 s the day before (47×) and cost an
investigation that found no regression (report-1796775600-ast4zo); its
restarts' tabs waited 8.5 s with a sum of 8 s, and 3.5 s with a sum of 287 s.
So the gates are listed on the recovery report — per slow restart its gates'
longest single wait (bounded by the wall clock), and per day the restarts each
gate congested — beside the host's load at the restart (latency-ledger's
`max_load1`). An `io` wait (a git child, a worker, the disk) is work and ranks
with the rest.

## Storage

Three plain tables in the backend's own database, no change feed, no fork, no
backup, 14 days of retention:

- `restart_cost_restarts` — one row per backend (a restart, `boot` minted at
  module load): its ready instant, commit, and whether any tab replayed
  (written once its replay settled).
- `restart_cost_ops` — one row per (restart, source, op), its held findings
  summed. Writes are folded per coalescer pass into one upsert (a congested
  gate once held 2,030 waits in a day). The pass is a `bg` op: a slow one is
  never held, so it cannot feed the table it writes.
- `restart_cost_days_filed` — the days whose ranking was filed, marked before
  filing (at most once).

The listener is attached in `onReadyBlocking`, before ready, so no finding of
the replay is missed; the restart row is written from `onReady`.

## The daily job

`debug.restart-cost.daily` (main only, 00:20 UTC) files every finished UTC
day not filed yet (yesterday, and any day a missed run left — main down at the
job's hour), oldest first: it reads the day's restarts (by ready instant) and
their rows, and files, as **one incident** (`recordReportIncident`: one bell):

- **the recovery report** (`measure: "recovery"`, fingerprint
  `restart-cost:recovery`, `rankRecovery`) when a restart's slowest visible tab
  waited `RESTART_RECOVERY_SLOW_MS` (5 s, half the per-tab `live-again` alert)
  or more: how many restarts were slow of those measured, per-restart median /
  p95 / worst, the tab-time waited in all, the `RESTART_RECOVERY_LISTED` (5)
  slowest restarts each with its tabs, host load, code, gates and largest held
  work, and the day's gates. A day whose tabs all came back under the bar
  files none, however large its gates' sums;
- the top `RESTART_COST_TOP_N` (10) ops of **work**, summed over the day's
  restarts (`rankDay`, pure), each past `RESTART_COST_MIN_DAY_MS` (10 s for the
  day) — **one `restart-cost` report per op**.

Its `day` input re-files a day by hand. Reports filed before the recovery
report (`measure: "queued"`, a gate ranked by its sum) still parse and render;
none is filed any more.

- **Per op, not one report for the day**, so the fix ledger works: a fix
  pushed with `--fixes-report` for one op's report regresses only if THAT op
  is held again. One report for the day would read every fix as regressed by
  the next day's other ops.
- **The occurrence names the newest restart's code** the op was held in
  (`commit`), so an op held only before its fix deployed that day is not read
  as having come back. A restart that could not name its code passes `null`
  (unknown), never this job's commit.
- Each report names the op, its total, the restarts it ran in out of the
  day's, its per-restart cost, the largest finding, the split, the newest
  finding's message — and the rest of the day's ranking.
- Category `slow-op`: it reaches the Performance supervisor's stream.

Replayed on main's slow-op markers (2026-11-30 → 12-04, server findings
ready → +15 s, wall time; see the push message): 58–126 restarts a day, the
top of the work ranking `loader prototypes.list` (50–213 s a day, ~4 s per
restart it ran in) on four of five days.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Restart-cost report renderer: a one-line Debug → Reports summary for the restart-cost kind. Restart cost (D29): every server per-op finding held as evidence of a restart's replay (slow-ops' onHeldFinding) is summed per restart and op in this backend's database, and a daily job (main) files each finished UTC day's restart cost as one incident: a recovery report when a restart's tabs were slow to be live again (latency-ledger's per-tab recoveries attributed to the restart they recovered onto; queue gates and host load its evidence, never ranked by summed waits), and the top ops by held own time as `restart-cost` reports, one per op, naming each op's total, per-restart cost and own-time split.
- Web:
  - Contributes: `Reports.KindView` → `RestartCostSummary`
  - Uses:
    - `primitives/css/badge.Badge`
    - `primitives/css/inline.Inline`
    - `reports.Reports`
- Server:
  - Contributes:
    - `report-kind` "restart-cost"
    - `change-feed-exclusion` "restart_cost_days_filed"
    - `change-feed-exclusion` "restart_cost_ops"
    - `change-feed-exclusion` "restart_cost_restarts"
    - `fork-data-exclusion` "restart_cost_days_filed"
    - `fork-data-exclusion` "restart_cost_ops"
    - `fork-data-exclusion` "restart_cost_restarts"
    - `backup-data-exclusion` "restart_cost_days_filed"
    - `backup-data-exclusion` "restart_cost_ops"
    - `backup-data-exclusion` "restart_cost_restarts"
  - Uses:
    - `build/server-build-id.serverPinCommit`
    - `database.db`
    - `database.DbExecutor`
    - `database/admin.ExcludeFromBackup`
    - `database/admin.ExcludeFromFork`
    - `database/sql-column.parsedText`
    - `debug/latency-ledger.readHostLoad`
    - `debug/latency-ledger.readTabRecoveries`
    - `debug/slow-ops.HeldFinding`
    - `debug/slow-ops.onHeldFinding`
    - `infra/jobs.defineJob`
    - `infra/retention.defineRetention`
    - `network/live/change-feed.ExcludeFromChangeFeed`
    - `reports.ReportKind`
    - `reports/engine.recordReportIncident`
  - DB schema:
    - `plugins/debug/plugins/restart-cost/server/internal/table-contributions.ts`
    - `plugins/debug/plugins/restart-cost/server/internal/tables.ts`
  - Register:
    - `defineJob('debug.restart-cost.daily')`
    - `defineJob('retention.restart_cost_restarts')`
    - `defineJob('retention.restart_cost_ops')`
    - `defineJob('retention.restart_cost_days_filed')`
- Core:
  - Uses: `debug/slow-ops.FINDING_SOURCES`
  - Exports (types):
    - `RestartCostEntry`
    - `RestartCostOpPayload`
    - `RestartCostPayload`
    - `RestartCostSplit`
    - `RestartRecoveryPayload`
    - `SlowRestart`
  - Exports (values):
    - `RESTART_COST_MIN_DAY_MS`
    - `RESTART_COST_TOP_N`
    - `RESTART_RECOVERY_DAY_GATES`
    - `RESTART_RECOVERY_EVIDENCE`
    - `RESTART_RECOVERY_LISTED`
    - `RESTART_RECOVERY_SLOW_MS`
    - `RestartCostEntrySchema`
    - `RestartCostOpPayloadSchema`
    - `RestartCostPayloadSchema`
    - `RestartCostSplitSchema`
    - `RestartGateSchema`
    - `RestartRecoveryPayloadSchema`
    - `SlowRestartSchema`
- Cross-plugin:
  - Uses tokens: `ui/tokens/color-palette --muted-foreground`

<!-- AUTOGENERATED:END -->
