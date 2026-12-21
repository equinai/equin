# database

Embedded Postgres for the host. One cluster per machine, multiple databases inside (one per worktree). Replaces user-installed system Postgres.

This plugin ships:

- The `@embedded-postgres/<platform>` binary as an optionalDependency in `package.json` so `bun install` lands the binaries.
- `scripts/start.ts` — standalone lifecycle script that handles the lifecycle lock, the cluster pointer, binary resolution, dylib symlinks, initdb, pg_ctl start, the base database and the cluster-wide session settings. Invoked by the gateway's generic service supervisor via `~/.equin/state/db-config/database.json`.
- `shared/` constants (PG_PORT, PG_SOCKET_DIR, PG_USER, ...) and the live cluster's data dir (`clusterDir()` / `clusterMajor()`, read through its pointer) reused by worktree backends, the CLI, and the start script.
- `server/` cluster-level DDL helpers (`dropDatabase`, `databaseExists`) for plugins that manage the worktree DB lifecycle.

## Topology

- **The durable cluster, supervised by the gateway** (the scratch one is the same lifecycle, see "Two clusters" below). The gateway's generic service supervisor invokes `scripts/start.ts`, which runs `initdb` on first start (writing to `~/.equin/postgres/data-pg18/` and pointing `postgres/current` at it), `pg_ctl start -w` to launch PG, and then `CREATE DATABASE` for the base database if the cluster does not have it. `pg_ctl` daemonizes PG (forks + setsid), so the spawned process exits as soon as PG is ready, leaving PG running with no parent. PG listens on a Unix socket at `~/.equin/postgres/socket/.s.PGSQL.5433`.
- **The base database is born with the cluster.** The base database is the one that is nobody's copy — every other database in the app is minted from it — so the script that brings the cluster up creates it, empty, on every start (reattach included, so a dropped one comes back). Its schema is not this plugin's business: the first backend to boot against it runs the migrations. Before this, nothing anywhere created it, and a fresh clone's first build waited 60s for a fork of a database that did not exist.
- **Session settings are the cluster's.** A setting every session on every database must start with (`CLUSTER_SESSION_SETTINGS` in `shared/` — today `idle_in_transaction_session_timeout` (5 min, `IDLE_IN_TRANSACTION_TIMEOUT_MS`: the bound around app code that stalls between two statements of a transaction — it holds row locks, a lane slot, and if it wrote the live-update watermark of every database; every session it ends is reported, see `database/lock-watch`), `client_connection_check_interval`, so a statement whose client closed its connection — a call lost to its deadline, which `database/connection` closes — is cancelled within 10 s instead of running or waiting on a lock to completion, and `log_connections` — `receipt,setup_durations`, so a connection stall shows in Postgres's log whether the postmaster accepted the socket and how long the backend took to be ready) — plus the build-dependent `BUILD_DEPENDENT_CLUSTER_SETTINGS`, applied only where the running server's `enumvals` offer the value (today `wal_compression` = `lz4`, `WAL_COMPRESSION`: each backend compresses the full-page images it logs, a stopgap for the WAL worktree copies and test databases write into this crash-safe cluster, decision D43, measured in `research/2026-12-06-global-worktree-db-cluster-split.md`; the darwin builds have lz4, the linux ones do not, and there the start script logs it as left as it is) is written by the start script with `ALTER SYSTEM` + `pg_reload_conf()` on every start, reattach included — one writer per cluster start. The same start `ALTER DATABASE … RESET`s a cluster setting on every database still carrying its own copy, which would override the cluster's value there (the first, per-database version of the idle-in-transaction timeout left one on every database that booted it). A setting the cluster must no longer carry goes in `RETIRED_CLUSTER_SETTINGS`: the start `ALTER SYSTEM RESET`s it and resets its per-database copies the same way (none today). A changed setting reaches a running cluster on the next gateway start (or `cluster-settings.test.ts`, which applies the same values). Never `ALTER DATABASE … SET` it from a backend's boot: every process booting the DB layer (the server and each supervised exec child) would write the same `pg_db_role_setting` row, and concurrent boots fail with `tuple concurrently updated`; a fork would not carry it either.
- **Server settings are passed at postmaster start.** What Postgres reads only when the postmaster starts (`clusterServerSettings(ram)` in `shared/` — `max_connections` and `shared_buffers`) is passed on `pg_ctl`'s command line (`-c`, which wins over `postgresql.conf`). `shared_buffers` is 1/16 of RAM, clamped to 128 MB…1 GB: 1 GB holds main's non-archive tables (~770 MB, ~300 MB hot) plus the running worktrees' hot copies, where initdb's 128 MB turned over every ~20 s under ~490 databases' autovacuum visits (measurements in `server-settings.ts`). A reattach cannot apply a changed value: the start script logs each one that differs (`pendingServerSettings`) — it lands on the cluster's next full restart.
- **Cluster shared by every worktree backend.** Isolation comes from per-worktree databases inside the cluster, not separate clusters. Worktree backends connect via `~/.equin/postgres/socket` on port 5433 (see `server/src/db/client.ts`).
- **PG outlives gateway and central restarts.** Because PG is detached, both `./equin build` (which restarts central) and `./equin start` (which rebuilds + relaunches the gateway) leave PG untouched. Worktree backends keep their pools alive across both blips. A reattach check lets a freshly-started gateway pick up an already-running PG instead of trying to spawn a duplicate. It judges `postmaster.pid` by the pid it names (`packages/pid-file-holder`: a process of this user whose command line carries `-D <data dir>` is the cluster), never by a socket dial — a dial fails for a postmaster that is only slow, and reading that as "crashed" deleted the live postmaster's lock file, which Postgres re-checks about once a minute and answers with an immediate shutdown. The file is removed only when provably stale (no such process, or another user's) and still unchanged; a process of ours that is not the postmaster, or a file naming no pid, fails the start loudly instead. Being alive is not answering, so the session the script then opens (base database, cluster settings) is a deadline-bearing `createDbClient` (`cluster-start`, 60 s per connect and per query): a wedged cluster fails the start, naming the call, instead of hanging it and with it the gateway's watchdog (2026-11-08: reproduced with a SIGSTOPped postmaster — the bare `pg.Client` waited forever).
- **`PG_MAJOR` is data** (`shared/pg-major.json`, `PG_MAJOR_DECLARATION_PATH` / `parsePgMajorDeclaration`): so the major a release declares can be read at its tag without running its code (`upstream`'s update notice). The bump edits that file.
- **Binaries from main's declaration, never the checkout's files.** The start script never runs the checkout's `node_modules`: a `bun install` there rewrote the binary under the running postmaster, and its next restart silently ran the new version (main ran 18.6 beta from Nov 11 that way). It runs an install of the `postgres-binaries` dependency (declared by the `binaries` child, an `infra/deps` `npmPackageCopy` of this platform's `@embedded-postgres` package into `cache/deps/postgres-binaries/<identity>/`, the identity being the package's `bun.lock` entry): the one main declares — the gateway runs this script from main's checkout — through `infra/deps` `startDaemonDep` (via `daemon-binaries`' `startDaemonOnDeclared`, `scripts/daemon-binaries.ts`). A version main lands runs from the cluster's next full restart; nothing restarts it for you. If that fresh start fails, the postmaster it may have left is stopped and the cluster starts on the last binaries it started on (holder `machine-postgres`), the failed install is marked so no later start retries it, and a `daemon-binary-rollback` report is filed. A reattach marks the binaries the live postmaster runs as that fallback. The upgrade that moves the package is gated by `scripts/smoke.ts` (the dependency's `smoke`: initdb, start and stop a throwaway cluster on the new binaries, refusing another major). Only a fresh start resolves binaries — a reattach runs none. `./equin deps list` shows what runs. A release keeps its vendored tree (`PG_BIN_DIR`) and never reaches the deps engine (`scripts/daemon-binaries.ts` is imported lazily). `shared/internal/server-binaries.ts` holds what the start, the smoke test and the major upgrade share (`serverMajor`, `ensureSymlinks`).
- **The cluster's data dir is a pointer, not a constant.** `postgres/current` is a relative symlink to the live `data-pg<N>` (`shared/internal/cluster-dir.ts`); the cluster's major is that dir's `PG_VERSION` (`clusterMajor()`), while `PG_MAJOR` means only the major main DECLARES (its binaries). Right after a bump the two differ until the data is upgraded, and every reader still finds the live postmaster: `clusterDir()` resolves on each call (never frozen at import), and `pgPostmasterPidFile(root)` — launcher teardown, root-migration — goes through the root's pointer. Resolving never writes; an install from before the pointer resolves to its only cluster, and the start script writes the pointer for it (`adoptClusterPointer`). Swapping the pointer (temp symlink renamed over it, `writeClusterPointer`) is a major upgrade's commit point. Every inconsistency is loud: two clusters and no pointer, a pointer that is not a symlink, names no `data-pg<N>`, or names a dir with no cluster (never read as "no cluster" — that would initdb an empty one). `postmaster`'s `-D` and the pid judge always use the real `data-pg<N>` path, never the pointer.
- **One lifecycle owner at a time.** `postgres/lifecycle.lock` is an exclusive `flock` (`shared/internal/lifecycle-lock.ts`) the start script takes NON-blocking before it resolves anything, writing `{ pid, what }` into it. A start that finds it held fails at once naming the holder ("PostgreSQL major upgrade 18 → 19 in progress (pid …)"), rather than waiting inside the gateway's bounded start command. The kernel drops it with its holder; the fd is close-on-exec, so the postmaster never inherits it (`lifecycle-lock.test.ts`).
- **The cluster runs on the binaries of ITS major, never another.** A data dir opens only with the major that wrote it. The start resolves the cluster first, then its binaries: a cluster of `PG_MAJOR` (or none yet: initdb of `data-pg<PG_MAJOR>`) on `postgres-binaries`; a cluster one major behind on the previous-major binaries main declares beside them (`postgres-binaries-previous`, below — the same fallback to its last good install, under its own holder `machine-postgres-previous`; a reattach marks the dependency of the cluster's major); any other gap refuses. Before a postmaster starts, `postgres --version` must equal the cluster's major (`PG_BIN_DIR` included). The data is moved only by a deliberate upgrade: the [`major-upgrade`](plugins/major-upgrade/CLAUDE.md) child (main's convergence run and a release host's boot run it; `./equin db upgrade` by hand). `embedded:server-major` fails a `bun.lock` whose `@embedded-postgres` major is not `PG_MAJOR`, and the smoke test refuses one too, so the npm updater's gates stop a major bump at the upgrade (the agent then holds it, reviewed like every hold). Design: the major-upgrade task, task-1796023510-kck4xv.
- **The previous major is declared too, ahead of the upgrade.** `postgres-binaries-previous` (the `binaries` child) is a package copy of `embedded-postgres-previous-<platform>`, an npm alias of `@embedded-postgres` this `package.json` declares (with `pg-client-previous` in `client-tools`): the oldest major main still starts a cluster on, so an install not yet pg_upgraded after a bump can come up and be upgraded (`research/2026-11-30-global-postgres-major-upgrade.md` §3). Before the first bump no install is older, so the aliases resolve to 18 like the current packages and no cluster starts on them (one on 17 would be refused by the binaries-major check, loudly). They are held below 19 by their own hold and stay on 18 when `PG_MAJOR` moves to 19. `embedded:server-major` lets an alias be `PG_MAJOR − 1` or `PG_MAJOR`.
- **Binaries from `embedded-postgres` npm.** The package vendors PG 18 binaries per platform via `@embedded-postgres/<platform>` optionalDependencies. The package only ships `postgres`, `initdb`, and `pg_ctl`. Client tools (`pg_isready`, `psql`) are replaced with `pg.Client` calls / `net.Dial` socket pings; `pg_dump`/`pg_restore` are vendored by the sibling [`client-tools`](../client-tools/CLAUDE.md) plugin, built from the same Postgres release — the `postgres-release` lockstep group (in client-tools' `package.json`) makes the npm updater move both together, and `deps-npm:groups-coherent` fails when the lock disagrees.
- **Lazy `dylib` symlinks.** The platform tarballs ship versioned dylibs (e.g. `libicudata.77.1.dylib`) but PG's runtime loader expects unversioned aliases. The start script reads the package's `pg-symlinks.json` manifest and creates the missing symlinks on first use.
- **PgBouncer pooling.** The sibling `plugins/database/plugins/pgbouncer/` plugin fronts this cluster with PgBouncer in transaction mode. App query pools connect through PgBouncer (port 6432); admin, worker, and subprocess connections bypass it and go direct to PG (port 5433).

## Two clusters: durable and scratch

A dev host runs two clusters (`DatabaseCluster` (`database/embedded`'s core), decision D46, `research/2026-12-06-global-worktree-db-cluster-split.md`), one start script for both (`--cluster durable|scratch` on its argv; absent = durable, every start command written before the split), each over its own layout (`pgClusterLayout` in `shared/`):

| | durable | scratch |
|---|---|---|
| holds | main's and each composition's database | every worktree's database, the test pool |
| dir | `postgres/` (grandfathered) | `services/postgres-scratch/` |
| socket | `<dir>/socket/.s.PGSQL.<PG_PORT>` | the same port number in its own socket dir — no new port |
| gateway service | `postgres` (required) | `postgres-scratch` (`optional`: started in the background once the required services are up; a failed start is a service-down report, never a gateway that cannot boot) |
| binaries | `postgres-binaries`, holder `machine-postgres` | the same install, a daemon instance of its own (holder `machine-postgres-scratch`, its own failure mark): its start never moves, frees or blocks the install the durable one runs |
| settings | crash-safe (`clusterServerSettings`) | crash-UNSAFE (`scratchServerSettings`: `fsync`, `synchronous_commit`, `full_page_writes` off, `wal_level = minimal`, 30 min checkpoints; `shared_buffers` capped at 640 MB) |
| base database | created on every start | none: it holds only copies |
| major | upgraded by `major-upgrade` | never upgraded: one of another major is wiped and re-initialized |

**The scratch cluster is wiped, not trusted, after an OS crash** (`scratchWipe`, pure, tested): with `fsync = off` a Postgres crash loses nothing (the OS page cache holds the writes), but an OS crash can. Postgres removes `postmaster.pid` on a clean shutdown, so a pidfile older than the machine's boot (whatever process its pid names now) means the postmaster was running when the OS went down: the start drops the pointer, renames the data dir aside (`wiped-<ms>`, deleted in the background, and again by the next start if that was cut short) and initdbs a fresh cluster. Every worktree database and the test pool are gone with it. A stale one newer than the boot (a killed postmaster) starts as usual. A reboot whose shutdown killed the postmaster before it finished its own shutdown counts as a crash too: only copies are lost. Postgres logged 2 unclean stops from May 2 to Dec 6.

Its background lane role is made by its PgBouncer's start (`database/pgbouncer`; this plugin cannot import the lane table without a cycle). A re-initialization happens at a fresh start of the scratch Postgres, which after a reboot is followed by its PgBouncer's fresh start; one under a PgBouncer that stays up (a major change applied by a watchdog re-start) leaves the role missing until that PgBouncer's next start, and the background lane's first login says so.

## Its log

`PG_LOG_FILE` is the gateway's service channel `logs/gateway/services/postgres.log` (50 MB × 5), **written by the cluster itself**: the postmaster starts with its logging collector on, appending to that file (`clusterLogSettings`: `logging_collector`, `log_directory` + `log_filename` naming the file, Postgres's own rotation off), and `pg_ctl -l` appends the lines from before the collector takes over to the same file. The collector is a child of the postmaster, which restarts it if it dies, so nothing outside the cluster stands between it and its log. Until 2026-11-30 the postmaster's stderr was a pipe into the gateway's log relay (`gateway/CLAUDE.md` → "the log relay"); when that relay died on 2026-11-17 22:04, the live cluster's log was lost for 13 days, and nothing could reattach the pipe. The bound is the gateway's: past 50 MB its watchdog moves the file into the channel's backups and runs the start script with `--reopen-log`, which calls `pg_rotate_logfile()` and starts nothing (`gateway/service_log.go`). The start script ignores the relay fd an older gateway hands it. **A running cluster takes this on its next full restart** (`logging_collector` is read only then; a reattach says so through `pendingServerSettings`) — until then a cluster started before keeps whatever its stderr was, and `--reopen-log` fails on it, saying so. The pre-relay `postgres/postgres.log` (`PG_LEGACY_LOG_FILE`, 1.7 GB by 2026-11-04) is moved into that rotation as its newest free backup on a FRESH start (`adoptLegacyLogSync`), so it ages out instead of vanishing; a reattached cluster keeps writing it until it restarts (a `debt` claim, task-1793827129-t489g4).

## Connection routing (server-side)

Worktree backends read connection params from `~/.equin/state/db-config/database.json` (auto-generated on first `./equin start`). The default config points at the embedded cluster's Unix socket on port 5433. To use system PG instead, edit the config file — see [`docs/setup.md`](../../../../docs/setup.md).

`db-fork.ts` and the build's `waitForDatabase` explicitly set `PGHOST`/`PGPORT` in subprocess env so libpq tools find the correct instance.

## Status

`GET /gateway/services/postgres/status` returns the gateway supervisor's state for the postgres service:

```json
{ "name": "postgres", "state": "running" | "starting" | "stopped" | "crashed",
  "error": "start command failed: exit status 1: initdb: error: cannot be run as root" }
```

`error` is optional and present only on a failure — a `running` service's JSON is exactly the two fields. It carries the supervisor's recorded reason for the crash (start-command stderr, or the readiness timeout), so `crashed` is a state a consumer can act on rather than a bare fact. A cluster that fails to start at *gateway boot* never reaches this endpoint at all: the gateway exits non-zero instead of listening (see [`gateway/CLAUDE.md`](../../../../gateway/CLAUDE.md), "Service supervision"). This field is for the cluster that died *after* a healthy start.

## What this plugin does NOT do

- Manage PgBouncer (deferred to v2).
- Create a WORKTREE's database — that's `plugins/database/plugins/fork/`, a job that copies the base database with pg_dump/pg_restore. This plugin mints only the base database every fork is made from; it never decides what a namespace's data should be.
- Expose a `pg` client. Sibling code that needs PG access continues to import from `@plugins/database/server`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Embedded Postgres binaries for the gateway-owned cluster. Provides shared connection constants used by every worktree backend.
- Load-bearing: yes
- Cross-plugin:
  - Imported by:
    - `database`
    - `database/admin`
    - `database/embedded/major-upgrade`
    - `database/pgbouncer`
    - `database/query-deadline`
    - `debug/sentinel`
    - `framework/cli/build`
    - `framework/cli/db`
    - `infra/launcher`
    - `infra/paths/root-migration`
    - `upstream`
- Exemptions:
  - Exempts itself from: `boundaries/no-platform-api` — `shared/internal/paths.ts`, `shared/internal/cluster-dir.ts`, `shared/internal/lifecycle-lock.ts`, `shared/internal/server-binaries.ts` (debt)
- Server:
  - Exports (types):
    - `ClusterDir`
    - `ClusterLifecycleLock`
    - `PgClusterLayout`
  - Exports (values):
    - `clusterDir`
    - `clusterFromArgv`
    - `clusterMajor`
    - `dataDirName`
    - `ensureSymlinks`
    - `MAX_CONNECTIONS`
    - `parsePgMajorDeclaration`
    - `PG_BASE_DATABASE`
    - `PG_DIR`
    - `PG_LOG_FILE`
    - `PG_MAJOR`
    - `PG_MAJOR_DECLARATION_PATH`
    - `PG_PORT`
    - `PG_SCRATCH_SERVICE_NAME`
    - `PG_SERVICE_NAME`
    - `PG_SOCKET_DIR`
    - `PG_USER`
    - `pgClusterLayout`
    - `pgPostmasterPidFile`
    - `postmasterPidFileOf`
    - `readClusterMajor`
    - `resolveClusterDir`
    - `scratchPgbouncerPidFile`
    - `scratchPostmasterPidFile`
    - `serverMajor`
    - `takeClusterLifecycleLock`
    - `writeClusterPointer`
- Core:
  - Exports (types): `DatabaseCluster`
  - Exports (values): `DATABASE_CLUSTERS`
- Shared:
  - Exports (types):
    - `ClusterDir`
    - `ClusterLifecycleLock`
    - `ClusterSettingsClient`
    - `PendingServerSetting`
    - `PgClusterLayout`
    - `ScratchWipe`
    - `SkippedClusterSetting`
  - Exports (values):
    - `adoptClusterPointer`
    - `applyClusterSettings`
    - `BUILD_DEPENDENT_CLUSTER_SETTINGS`
    - `CLIENT_CONNECTION_CHECK_INTERVAL_MS`
    - `CLUSTER_POINTER`
    - `CLUSTER_SESSION_SETTINGS`
    - `clusterDir`
    - `clusterFromArgv`
    - `clusterLogSettings`
    - `clusterMajor`
    - `clusterServerSettings`
    - `dataDirName`
    - `ensureSymlinks`
    - `IDLE_IN_TRANSACTION_TIMEOUT_MS`
    - `lifecycleLockBusyMessage`
    - `MAX_CONNECTIONS`
    - `parsePgMajorDeclaration`
    - `pendingServerSettings`
    - `PG_BASE_DATABASE`
    - `PG_DIR`
    - `PG_LEGACY_LOG_FILE`
    - `PG_LOG_FILE`
    - `PG_MAJOR`
    - `PG_MAJOR_DECLARATION_PATH`
    - `PG_PORT`
    - `PG_SCRATCH_SERVICE_NAME`
    - `PG_SERVICE_NAME`
    - `PG_SOCKET_DIR`
    - `PG_USER`
    - `pgClusterLayout`
    - `pgPostmasterPidFile`
    - `postmasterPidFileOf`
    - `readClusterMajor`
    - `resolveClusterDir`
    - `RETIRED_CLUSTER_SETTINGS`
    - `scratchPgbouncerPidFile`
    - `scratchPostmasterPidFile`
    - `scratchServerSettings`
    - `scratchSharedBuffersBytes`
    - `scratchWipe`
    - `serverMajor`
    - `sharedBuffersBytes`
    - `takeClusterLifecycleLock`
    - `writeClusterPointer`
- Test helpers:
  - Server: `@plugins/database/plugins/embedded/server/testing`
    - `runningClusterSocketDir` — The running durable cluster's socket directory, for a suite below `database`'s config reader that dials the cluster itself.
- Sub-plugins:
  - **`binaries`** — The postgres-binaries dependency: the embedded cluster's server binaries, an infra/deps package copy of this platform's @embedded-postgres package outside the checkout, run by the cluster's start…
  - **`major-upgrade`** [exempt] — The health report's Database cluster row: the embedded cluster's PostgreSQL major, info and pulsing while a major upgrade's window is open (its step), attention after a failed or blocked upgrade…

<!-- AUTOGENERATED:END -->
