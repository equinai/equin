import {
  buildConnectionString,
  clusterConnection,
  namespaceClusterSync,
  readDatabaseConfigSync,
} from "@plugins/database/core";
import { Pool } from "pg";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";

/**
 * Main's database, READ ONLY, for a script that judges something by records
 * only main holds and keeps current — a task's status, whether the user
 * answered a decision. A worktree's database is a fork taken when it was
 * made, so its tasks and decisions are as old as the fork.
 *
 * Every transaction is read only (`default_transaction_read_only`), so a
 * script cannot write the user's data through it. The `openDeployDb` sibling
 * is the writable one, and it refuses main.
 */
export interface MainDbReader {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<R[]>;
  /** Close the pool. Idempotent. */
  close(): Promise<void>;
}

export function openMainDbReadOnly(): MainDbReader {
  const config = readDatabaseConfigSync();
  const pool = new Pool({
    connectionString: buildConnectionString(
      clusterConnection(config, namespaceClusterSync(MAIN_WORKTREE_NAME)),
      MAIN_WORKTREE_NAME,
    ),
    options: "-c default_transaction_read_only=on",
    max: 1,
  });
  let closed = false;
  return {
    query: async <R extends Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = [],
    ): Promise<R[]> => (await pool.query<R>(sql, [...params])).rows,
    close: async () => {
      if (closed) return;
      closed = true;
      await pool.end();
    },
  };
}
