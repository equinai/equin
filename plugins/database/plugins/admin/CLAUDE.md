# admin

## Fork exclusions — "don't fork my data"

A plugin opts **its own** table/schema out of the worktree DB fork, from its own
`contributions`. `reason` is required — an exclusion is invisible until someone
wonders why a table in their fork is empty.

- `ExcludeFromFork({ table, reason })` — this repo's own tables. Pass the drizzle
  table object (rename-safe, typo is a tsc error); a string only for tables made
  with `CREATE TABLE IF NOT EXISTS` instead of a migration.
- `ExcludeSchemaDataFromFork({ schema, keep, reason })` — schemas a foreign
  runtime creates for itself. `schema` is a glob; `keep` names the tables whose
  rows survive.

Both only ever empty tables. **There is no way to remove a schema**, and that is
the point: publications and event triggers are database-level objects `pg_dump`
emits regardless, so a missing schema dangles them (it once broke a restore on
seven statements), and a schema that is deleted needs an owner to put it back —
which has no spelling in a contribution. `graphile_worker` is what that cost: a
freshly-forked database could not accept a transactional enqueue until a backend
had booted against it.

`keep` is what makes deleting unnecessary. Graphile's migration watermark lives
in `graphile_worker.migrations`, inside the schema; keeping that one table hands
a fork a schema graphile already considers installed, while main's pending jobs
and crontab watermarks stay behind. `keep: []` is required rather than
optional — "nothing comes across" is the decision being asked for.

**Exclude derived state together with its sources.** Keeping `live_state_snapshot`
while emptying a table it read makes a fork serve a value that disagrees with the
rows behind it — for a boot-critical resource, that is what first paint renders.

## Settled on fork — "my copied value means work in flight"

`SettleOnFork({ column, to, reason })` (a data list, like the exclusions) names
a column whose value describes work in flight in the database that wrote the
row, cleared only by that database's own process: a fork copies it mid-flight
and never runs the work. `forkDatabase` writes `to` into every copied row on
the temp, beside the fork-point stamp and before the rename, so no backend
ever reads the stuck value and every reader sees the settled one (no reader
has to know which rows were copied). The update fires the table's triggers
like any write. A declared column the source lacks is logged and skipped
(drift, like an exclusion matching nothing).

The first user: `attempts.files_pending` (tasks-core). The fork is queued with
a worktree's first conversation, while main's spawn still has the worktree's
own attempt pending, so every fork copied it pending; the worktree's build
then read its own checkout as not written yet, for good — no transcript,
edited files or commits for its own conversations (task-1797548491-s1stua).

## Every `pg_dump` argument is built from the source catalog

`pg_dump` silently accepts a pattern matching nothing, so a stale name or an
over-narrowed glob used to produce a fork that copied data nobody meant it to,
with no error anywhere. `internal/fork-plan.ts` matches the declarations against
the **source database's catalog** and builds each argument out of names that
were in it:

| declaration | emitted |
|---|---|
| `keep: []` | `"ext_0/log".*` per matched schema |
| `keep: ["migrations"]` | one quoted `schema.table` per non-kept relation |
| `ExcludeFromFork` | `public."traces"` plus every partition leaf under it |

Three details that each fix a real silent miss:

- **Quoting.** `pg_dump` parses a pattern with psql identifier rules, so an
  unquoted `ext_0.changeLog` case-folds to `changelog` and matches nothing.
- **The wildcard for `keep: []`.** The catalog is read before the fork takes its
  host-wide slot, and a service can create tables in main's database in that
  gap; deferring the relation set to dump time closes that window. The schema NAME is
  still catalog-derived, which is what the checks need.
- **Partition expansion.** `--exclude-table-data` does not cascade, and a
  partition's rows are dumped under the LEAF's name — so naming only the parent
  would exclude nothing. Nothing is partitioned yet; `traces` (949 MB) is the
  obvious first candidate and is already declared.

### Refused vs reported — split by who can cause it

`forkDatabase` resolves before creating its temp DB, so a refusal leaks nothing.

**Fatal** (`ForkPlanError` → the fork job re-raises it as `NonRetryableError`, so
it dead-letters after one attempt rather than five). Only an edit to THIS repo
can produce either:

- two declarations matching one schema — two `keep` lists, no honest merge;
- a `keep` entry naming no table — the rows you meant to preserve get emptied,
  which for `migrations` breaks graphile's boot in every fork.

**A kept table with a foreign key to a left-out table** (self-references and
partition clones skipped): `pg_restore` re-adds the constraint after the data,
so a kept row pointing at a left-out row fails the restore. Two halves:

- **Refused at build time** by the `admin:exclusions-closed` check, from this
  checkout's drizzle tables (a schema question) and its `ExcludeFromFork` /
  `ExcludeFromBackup` declarations (the contributions facet) — no database. So a
  table added with a link into a left-out one fails in the change that adds it.
  Leave the linking table out too, or make the link a plain id.
- **Left out too at fork time, and reported** (`ForkPlan.leftOutForLinks`, to a
  fixed point). The catalog is main's database and the declarations are the
  forking checkout's, so past the check such a link is only drift: a branch cut
  before main added `mail_thread_enrichments` (FK into the left-out
  `mail_threads`, its exclusion in the same commit) does not know the table. The
  fork used to refuse it, which failed every such branch's
  `migration-applies-clean` (2026-11-26 `mail_thread_bodies`, 2026-11-30
  `mail_thread_enrichments`).

**Reported, never fatal.** Everything the source database can cause on its own,
because the exclusion set comes from the forking checkout while the catalog comes
from *main's* database and those drift by construction:

- **a non-system schema no declaration claims** (and that holds data — a schema
  of functions and types has no rows to copy). This is what catches narrowing
  a family glob like `ext*` to `ext_*`. Fatal was the first draft and it was wrong: a branch cut
  before a plugin landed, a plugin deleted while its schemas live on in main's
  database, or one stray `CREATE SCHEMA` would each have become "no worktree can
  be created on this host". The fork job raises a bell notification deduped per
  schema; the CLI prints it.
- **a declaration matching nothing** — benign, and legitimate when a branch adds
  a table main has not migrated yet, or the service that creates a declared
  schema has never run on main.

`COPIED_SCHEMAS` (currently just `public`) is the explicit list of schemas whose
rows ARE app data. The rules are pure (`planForkExclusions`) and tested in
`internal/fork-plan.test.ts` with no database, because `admin` cannot import
`db-test-fixture` — the fixture imports `admin`.

Two more things that look wrong but are load-bearing:

- The contributions live in `admin`, not next to the fork job in `database/fork`,
  because `database/fork` imports `shell/notifications` — itself a declaring
  plugin — so hosting them there closes a cycle.
- **Both are data lists** (`defineServerContribution(name, { data: true })`):
  a contributor passes a table object (or a name), the entry is the table's
  name. The build writes every entry down (server-core's
  `list-entries.generated.ts`) and every host reads them from there — the
  fork job's child included, which therefore starts none of their ~17
  contributors. See server-core's CLAUDE.md, "Contribution kinds".
- `forkDatabase(source, target, exclusions)` takes the set as a **required
  parameter** instead of reading the lists itself. `forkExclusions()` (the data
  lists — what the fork job and `./equin db fork`'s probe read) and
  `forkExclusionsFrom(plugins)` (the code side, for a check or test) throw on
  an empty set: forking with none silently produces a full ~2 GB copy that
  looks fine. The probe hands the set back as JSON, which is why
  `ForkExclusions` is pure data and the flag-building lives in `fork-plan`.

## A fork loads its rows frozen

`forkDatabase` does not `pg_restore -d` in one go. It writes pre-data and data
as a plain script, rewrites each `COPY … FROM stdin;` to `WITH (FREEZE)`
(`internal/freeze-copies.ts`), runs that script with `psql
--single-transaction` (FREEZE needs the table created in the same
transaction), then restores post-data (indexes, constraints, triggers) with
`pg_restore -d`.

Why: rows restored unfrozen get their hint bits and all-visible flag set by the
first pass over them, and with data checksums on that logs a full-page image of
every page touched after a checkpoint. On main, where a checkpoint completes
every ~2 min, that wrote the fork's whole heap to WAL a second time: 512 → 336 MB
of WAL per fork with the frozen load, with the same fork time. Measured with
`e2e/fork-wal-bench.ts`; see
`research/2026-12-05-global-fork-wal-frozen-load.md`.

## Connections and long statements

`getAdminPool()` (`admin`, the `postgres` maintenance database, one connection),
`openShortLivedClient(db)` (`admin-short-lived`, a disposable one-connection
pool) and `openHeldClient(name, db)` (a one-connection pool that keeps its
connection while idle — the lock watch's) are built by the connection plugin's `createDbPool`
(`plugins/database/plugins/connection/CLAUDE.md`). Opening a connection and every
statement on them give up after **60 s** with no reply.

Whole-database DDL legitimately takes longer, so it runs through
`runDatabaseDdl(what, sql)` (`server/internal/database-ddl.ts`), under
`DATABASE_DDL_QUERY_DEADLINE_MS` (10 min) with `what` as the reason on any
report:

| statement | where | why it can outlast a minute |
| --- | --- | --- |
| `DROP DATABASE … WITH (FORCE)` | `dropDatabase` (every sweep, reclaim and reset) | terminates the database's sessions, waits for them to exit, removes gigabytes of files |
| `CREATE DATABASE` | `ensureDatabase`, `forkDatabase`'s temp | copies the template database; waits on the database-object lock |
| `ALTER DATABASE … RENAME` | `forkDatabase`'s publish | waits on the database-object lock |

A fork's temp is **leased** (`server/internal/fork-lease.ts`): a session-held
advisory lock keyed by the temp name, on its own `fork-lease` connection to
`postgres`, taken before `CREATE DATABASE` and released after the rename or the
drop. `database.fork-temp-sweep` drops a temp only through `reclaimForkTemp`,
which takes that lease first. Zero connections to the temp is NOT liveness — a
fork has none while it queues for its `db-fork` slot and while `pg_dump` reads
the source — and gating the sweep on it dropped live temps (pg_restore then
failed: `database "f_…__forking" does not exist`).

`runDatabaseDdl` checks a client out with `await pool.connect()` rather than
calling `pool.query`: pg-pool issues a queued `pool.query` from its checkout
callback, in the context of whoever released the connection, so the scope's
bound would be lost there.

Everything else stays on the 60 s default: catalog reads (`listDatabases`,
`databaseExists`, `databaseState`, `inspectDatabase`, `countActiveConnections`, the fork and backup plans'
`readSchemaCatalog`, backup's table stats). `pg_dump` / `pg_restore` are
subprocesses, not pg connections, and are bounded by their own callers. They
are the vendored builds `pgClientBin` resolves
([`client-tools`](../client-tools/CLAUDE.md)), never a PATH lookup.

## Backup exclusions — "my rows can be left out of the backup"

`ExcludeFromBackup({ table, reason })` leaves a table's **rows** out of the
nightly `pg_dump` of every non-worktree database. The archive keeps its DDL, so
a restore gives an **empty table** — the owning plugin must treat empty as a
normal state (the chord trainer's song index reloads; `traces` just shows an
empty list).

It is a separate declaration from `ExcludeFromFork`, and neither implies the
other, because they answer different questions:

- fork: *does a fresh worktree need these rows?*
- backup: *does losing these rows cost anything?*

The answers differ often enough to matter: a sync watermark stays in every
fork but is left out of backups, together with the remote corpus it watermarks.

`reason` must say one of two things: **the rows expire anyway** (`traces`, 7-day
evidence swept nightly), or **how they come back** (a cache rebuilt from a
snapshot file; a remote corpus refetched by sync). Anything a human authored,
or nothing can rebuild, does not qualify.

Mechanics mirror the fork, sharing `internal/catalog-plan.ts` (catalog read,
quoting, the table rule — must exist in `public`, partitions expanded to their
leaves):

- `backupDatabase(name, outFile, exclusions)` takes the set as a **required
  parameter**; `backupExclusions()` throws on an empty registry, for the same
  silent-full-copy reason as `forkExclusions()`.
- A declared table the database lacks is **reported, not fatal**
  (`BackupPlan.unmatched`, logged to the backup transcript): composition
  databases may never have had it.
- A kept table with a foreign key to a left-out one is **fatal**
  (`BackupPlanError`, thrown before `pg_dump`): the archive would dump fine and
  fail only on restore. Same rule and message as the fork's.
- `inspectBackup(file, name, plan.excludedTables)` marks those tables
  `rowsExcluded`. Row counts come from the live database, not the dump, so a
  manifest must not add their rows to what it claims was backed up.

Table-level only; the planner is `internal/backup-plan.ts`, tested without a
database in `backup-plan.test.ts`. The real dump → restore round trip is in
`backup/sources/databases` (`server/internal/backup-exclusion.test.ts`).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Admin operations for the database plugin — fork, backup, drop, list.
- Server:
  - Uses:
    - `database/client-tools.pgClientBin`
    - `database/connection.createDbClient`
    - `database/connection.createDbPool`
    - `database/connection.withQueryDeadline`
    - `infra/host/host-admission.defineHostPool`
  - DB schema: `plugins/database/plugins/admin/server/internal/table-label.ts`
  - Exports (types):
    - `BackupExclusions`
    - `BackupInfo`
    - `BackupPlan`
    - `CatalogForeignKey`
    - `DatabaseSize`
    - `DatabaseState`
    - `DatabaseToDrop`
    - `ForkExclusions`
    - `ForkOutcome`
    - `ForkPlan`
    - `ForkSchemaExclusion`
    - `ForkSettle`
    - `ForkSettleValue`
    - `KeptForLink`
    - `KeptLinkToLeftOut`
    - `RelocaleOutcome`
    - `RelocaleTimings`
    - `SchemaCatalog`
    - `TableStat`
    - `UndeclaredCopy`
    - `UndeclaredSchema`
    - `UnservedDatabase`
  - Exports (values):
    - `APP_SCHEMA`
    - `backupDatabase`
    - `backupExclusions`
    - `BackupPlanError`
    - `closeAdminPool`
    - `connectionString`
    - `countActiveConnections`
    - `databaseExists`
    - `describeKeptLinks`
    - `describeLeftOutForLink`
    - `describeUndeclaredCopy`
    - `describeUndeclaredSchema`
    - `distinctClusters`
    - `dropDatabase`
    - `dropDatabaseIfIdle`
    - `dropLocaleMoveBackup`
    - `dropNamespaceDatabase`
    - `ensureDatabase`
    - `ExcludeFromBackup`
    - `ExcludeFromFork`
    - `ExcludeSchemaDataFromFork`
    - `findNamespaceDatabase`
    - `FORK_TABLE_BUDGET_BYTES`
    - `forkDatabase`
    - `forkExclusions`
    - `forkExclusionsFrom`
    - `ForkPlanError`
    - `forkTempPrefix`
    - `getAdminPool`
    - `inspectBackup`
    - `inspectDatabase`
    - `isForkTempName`
    - `KeepInFork`
    - `keptLinksToLeftOut`
    - `listDatabases`
    - `listDatabasesByCluster`
    - `moveDatabase`
    - `moveDatabaseToDeclaredLocale`
    - `openHeldClient`
    - `openShortLivedClient`
    - `reclaimForkTemp`
    - `recreateDatabase`
    - `relocaleBackupName`
    - `revertLocaleMove`
    - `SettleOnFork`
- Cross-plugin:
  - Imported by: 65 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `debug` ×14
    - `apps` ×10
    - `framework` ×7
    - `infra` ×7
    - `database` ×6
    - `conversations` ×4
    - `page` ×3
    - `auth` ×2
    - `build` ×2
    - `network` ×2
    - `tasks` ×2
    - `backup/sources/databases`
    - `history/engine`
    - `reports/engine`
    - `search/engine`
    - `shell/notifications`
    - `stats/commits`
- Exemptions:
  - Exempts itself from:
    - `boundaries/no-platform-api` — `server/internal/backup.ts`, `server/internal/fork.ts`, `server/internal/pool.ts`, `server/internal/relocale.ts`, `server/internal/temp-name.ts` (debt)
    - `sql-writes:fit:dynamic` — `server/internal/fork-settle.ts` (sanctioned)
    - `sql-writes:fit:hand-written` — `server/internal/fork-settle.ts` (sanctioned)
- Test helpers:
  - Server: `@plugins/database/plugins/admin/server/testing`
    - `assertExclusionsClosed` — Check a plugin's `ExcludeFromBackup` / `ExcludeFromFork` declarations against its own drizzle tables, without a database: no kept table may have a foreign key to a table whose rows are left out (pg_restore would fail re-adding it).
    - `databaseState` — `name`'s state, or `absent` when the catalog does not list it.

<!-- AUTOGENERATED:END -->
