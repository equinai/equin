import {
  readFile,
  readFileSync,
} from "@plugins/packages/plugins/timed-fs/core";

import type { DatabaseCluster } from "@plugins/database/plugins/embedded/core";
import { dbConfigDir } from "../../data-dirs";

export type DatabaseProvider = "embedded" | "system";

/** Where one cluster is reached: its Postgres socket, and its PgBouncer when it has one. */
export interface ClusterEndpoints {
  readonly connection: {
    readonly host: string;
    readonly port: number;
    readonly user: string;
  };
  readonly pgbouncer?: { readonly host: string; readonly port: number };
}

/** A managed service the gateway supervises (`database.json`'s `services`). */
export interface DatabaseService {
  name: string;
  start: string[];
  /** The service's Unix socket: a probe that cannot wait on the service, so it takes no timeout (the gateway's ReadyProbe). */
  ready: { unix: string };
  watchdog?: { intervalSec?: number };
  /** The gateway serves without it: a failed start is reported, not fatal (the scratch cluster's services). */
  optional?: boolean;
}

/**
 * `database.json` as written — what the launcher writes and the gateway
 * reads. Code reads it parsed ({@link DatabaseConfig}), never these keys.
 *
 * - `clusters` — each cluster's endpoints (`DatabaseCluster`, decision D46),
 *   present once the host's databases are split between the durable and the
 *   scratch cluster (`./equin db split-clusters`, or a dev install born
 *   split). Absent: one cluster holds every database — a release host, or a
 *   dev host not split yet.
 * - `connection` / `pgbouncer` — the keys code from before the split reads:
 *   the durable cluster's, split or not. Such code (an agent worktree not
 *   rebased yet) keeps reaching every database where it was made: main's,
 *   and its own until its first build on split-aware code moves it
 *   (`moveDatabase`).
 */
export interface DatabaseConfigFile {
  provider?: DatabaseProvider;
  connection: ClusterEndpoints["connection"];
  pgbouncer?: { host: string; port: number };
  clusters?: Record<DatabaseCluster, ClusterEndpoints>;
  services: DatabaseService[];
}

/**
 * This host's database config, parsed: where each cluster is reached. Before
 * the split (`split: false`) both clusters name the one cluster, so the code
 * that names a cluster is right on every host.
 */
export interface DatabaseConfig {
  readonly provider?: DatabaseProvider;
  readonly clusters: Readonly<Record<DatabaseCluster, ClusterEndpoints>>;
  /** Whether the scratch cluster's databases live in a cluster of their own. */
  readonly split: boolean;
  readonly services: readonly DatabaseService[];
}

const CONFIG_PATH = dbConfigDir.file("database.json");

// A function, not a const: it reads `USER`, which a module must not read as it
// loads (barrel-import's load guard).
const systemPgDefaults = (): DatabaseConfigFile => ({
  connection: {
    host: "localhost",
    port: 5432,
    user: process.env.USER ?? "postgres",
  },
  services: [],
});

/** The file's shape as the code reads it. */
export function parsedDatabaseConfig(file: DatabaseConfigFile): DatabaseConfig {
  const legacy: ClusterEndpoints = {
    connection: file.connection,
    ...(file.pgbouncer ? { pgbouncer: file.pgbouncer } : {}),
  };
  return {
    ...(file.provider ? { provider: file.provider } : {}),
    clusters: file.clusters ?? { durable: legacy, scratch: legacy },
    split: file.clusters !== undefined,
    services: file.services,
  };
}

let cached: DatabaseConfig | null = null;

/**
 * THE reader for `~/.equin/state/db-config/database.json`. Memoized for
 * the process lifetime; `CONFIG_PATH` is resolved at module load from the
 * `state/db-config` declaration (and so from `EQUIN_DIR`), so a process
 * that wants a different location must set `EQUIN_DIR` in its own
 * environment before this module is first imported (see the co-located
 * `config.test.ts`, which spawns a child for exactly that reason).
 *
 * ENOENT / malformed JSON are TOLERATED and fall back to `systemPgDefaults()`
 * ("no managed services, talk to a plain local Postgres"). That is deliberate:
 * the file is written by `./equin start`, so its absence means "this host
 * has no embedded cluster", not "this call is broken". Callers that genuinely
 * need a live cluster must fail on the *connection*, where the error names the
 * real problem — not here, where it could only say "file missing".
 *
 * Two hand-rolled copies of this reader used to exist (the CLI's `bin/paths.ts`
 * and the `migrations-in-sync` check) with DIVERGENT semantics: the CLI's threw
 * on ENOENT while the other two fell back, so the same missing file produced a
 * crash or a default depending on which entry point you came through. Keep
 * exactly one reader here.
 */
export function readDatabaseConfigSync(): DatabaseConfig {
  if (cached) return cached;
  let raw: string | null;
  try {
    raw = readFileSync(CONFIG_PATH, "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    raw = null;
  }
  cached = parseDatabaseConfig(raw);
  return cached;
}

let loading: Promise<DatabaseConfig> | null = null;

/**
 * `readDatabaseConfigSync`'s async twin, for a backend: the same file, the
 * same tolerant semantics and the same process-wide memo, read without
 * holding the JS thread. A backend loads it once at boot (the database
 * driver's `ready()`), then reads it from memory (`loadedDatabaseConfig`).
 */
export function loadDatabaseConfig(): Promise<DatabaseConfig> {
  if (cached) return Promise.resolve(cached);
  loading ??= (async () => {
    let raw: string | null;
    try {
      raw = await readFile(CONFIG_PATH, "utf-8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      raw = null;
    }
    cached ??= parseDatabaseConfig(raw);
    return cached;
  })().catch((err: unknown) => {
    // Not kept: a failed read is retried by the next caller, never cached.
    loading = null;
    throw err;
  });
  return loading;
}

/**
 * The config this process already read (`loadDatabaseConfig` or
 * `readDatabaseConfigSync`), from memory. Throws when neither ran: a backend
 * reads it only after its boot loaded it, so asking before is a boot-order bug.
 */
export function loadedDatabaseConfig(): DatabaseConfig {
  if (cached) return cached;
  throw new Error(
    `[database] the database config (${CONFIG_PATH}) was asked for before this process loaded it: ` +
      "await loadDatabaseConfig() first (the database driver does in ready()).",
  );
}

/** The file's text (null: there is none) as a config — the one tolerance rule. */
function parseDatabaseConfig(raw: string | null): DatabaseConfig {
  if (raw === null) return parsedDatabaseConfig(systemPgDefaults());
  let file: DatabaseConfigFile;
  try {
    file = JSON.parse(raw) as DatabaseConfigFile;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    file = systemPgDefaults();
  }
  return parsedDatabaseConfig(file);
}

/**
 * The libpq environment (`PGHOST` / `PGPORT` / `PGUSER`) reaching `cluster`,
 * for a child process or a raw `pg.Client`, derived from
 * `readDatabaseConfigSync()` — so it inherits that function's single, tolerant
 * failure semantics (and `clusterConnection`'s rule for an ambient `PG*`).
 */
export function libpqEnvSync(cluster: DatabaseCluster): Record<string, string> {
  const connection = clusterConnection(readDatabaseConfigSync(), cluster);
  return {
    PGHOST: connection.host,
    PGPORT: String(connection.port),
    PGUSER: connection.user,
  };
}

/**
 * Where `cluster`'s Postgres is dialled directly (never through PgBouncer).
 *
 * An explicitly-set `PGHOST` / `PGPORT` / `PGUSER` in the ambient environment
 * wins on a host with ONE cluster (a system Postgres reached by its usual
 * variables). On a split host it is ignored: one set of variables cannot name
 * two clusters, and honouring it would send every database to whichever one
 * it names.
 */
export function clusterConnection(
  config: DatabaseConfig,
  cluster: DatabaseCluster,
): ClusterEndpoints["connection"] {
  const connection = config.clusters[cluster].connection;
  if (config.split) return connection;
  return {
    host: process.env.PGHOST ?? connection.host,
    port: Number(process.env.PGPORT ?? connection.port),
    user: process.env.PGUSER ?? connection.user,
  };
}

/**
 * Build a libpq connection string from config connection params.
 * Hosts starting with "/" are treated as Unix-socket directories.
 */
export function buildConnectionString(
  conn: ClusterEndpoints["connection"],
  database: string,
): string {
  if (conn.host.startsWith("/")) {
    return `postgres://${conn.user}@/${database}?host=${encodeURIComponent(conn.host)}&port=${conn.port}`;
  }
  return `postgres://${conn.user}@${conn.host}:${conn.port}/${database}`;
}

export { CONFIG_PATH as DATABASE_CONFIG_PATH };
