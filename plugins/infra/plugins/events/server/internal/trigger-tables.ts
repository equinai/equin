import { getTableColumns, getTableName, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  db,
  writeAtomically,
  type AtomicWrite,
  type DbExecutor,
} from "@plugins/database/server";
import { executeRows } from "@plugins/database/plugins/sql-rows/core";
import { triggerTableRegistry } from "./registry";

// Every event has a trigger table of its own, so "every binding" is a question
// over N tables. Asked one table at a time it costs N round trips, and each
// one waits its turn on the event loop: nothing on a quiet backend, seconds on
// one whose tabs are replaying their reads (41 serial boot deletes held
// `onReady:infra.events` for up to 9.9 s, main 2027-01-01). Everything here is
// ONE statement over every registered table, whatever their number.

/** The columns every trigger table has (`eventTriggerColumns`). */
type TriggerColumns = Record<
  "id" | "jobName" | "jobWith" | "enabled" | "oneShot" | "declared",
  AnyPgColumn
>;

export interface TriggerTableRows {
  eventName: string;
  table: PgTable;
  /**
   * As `db.select().from(table)` reads them, keyed by property. Each row crosses
   * as JSON, which every column a trigger table can have survives: the base ones
   * and `text` filters (`FilterColumn`).
   */
  rows: Record<string, unknown>[];
}

const columnsOf = (table: PgTable) =>
  getTableColumns(table) as Record<string, AnyPgColumn> & TriggerColumns;

/**
 * The registered trigger tables, by event name, in table-name order: one
 * statement locks them all, in the order `database/db-triggers`' installer
 * takes them, so the two never deadlock.
 */
function tablesInLockOrder(): [eventName: string, table: PgTable][] {
  return [...triggerTableRegistry].sort(([, a], [, b]) =>
    getTableName(a) < getTableName(b) ? -1 : 1,
  );
}

/** Every row of every registered trigger table, in one read. */
export async function readTriggerTables(
  exec: DbExecutor = db,
): Promise<TriggerTableRows[]> {
  const entries = tablesInLockOrder();
  if (entries.length === 0) return [];
  const answer = await executeRows(exec, {
    label: "events: every trigger row",
    row: z.object({
      at: z.number(),
      row: z.record(z.string(), z.unknown()),
    }),
    query: sql.join(
      entries.map(
        ([, table], at) =>
          sql`SELECT ${sql.raw(String(at))}::int AS "at", to_jsonb(t) AS "row" FROM ${table} AS t`,
      ),
      sql` UNION ALL `,
    ),
  });
  const out = entries.map(([eventName, table]) => ({
    eventName,
    table,
    columns: Object.entries(columnsOf(table)),
    rows: [] as Record<string, unknown>[],
  }));
  for (const { at, row } of answer) {
    const into = out[at]!;
    into.rows.push(
      Object.fromEntries(
        into.columns.map(([key, column]) => {
          const value = row[column.name];
          if (value === undefined) {
            throw new Error(
              `[events] trigger table of "${into.eventName}" has no column "${column.name}"`,
            );
          }
          return [
            key,
            value === null ? null : column.mapFromDriverValue(value),
          ];
        }),
      ),
    );
  }
  return out.map(({ eventName, table, rows }) => ({ eventName, table, rows }));
}

/** One write per registered trigger table, all in one atomic statement. */
export async function writeTriggerTables(
  write: (table: PgTable, columns: TriggerColumns) => AtomicWrite,
  exec: DbExecutor = db,
): Promise<void> {
  await writeAtomically(
    exec,
    tablesInLockOrder().map(([, t]) => write(t, columnsOf(t))),
  );
}

/**
 * Delete every binding of the jobs `jobNames`, in every registered trigger
 * table, and answer the job name of each row deleted: one statement, so what
 * is answered is exactly what was removed.
 */
export async function deleteBindingsOf(
  jobNames: readonly string[],
  exec: DbExecutor = db,
): Promise<string[]> {
  const tables = tablesInLockOrder().map(([, table]) => table);
  if (jobNames.length === 0 || tables.length === 0) return [];
  const arms: SQL[] = tables.map((table, i) => {
    const { jobName } = columnsOf(table);
    const deleted = db
      .delete(table)
      .where(sql`${jobName} = ANY(${sql.param([...jobNames])}::text[])`)
      .returning({ jobName });
    return sql`${sql.raw(`d${i}`)} AS (${deleted.getSQL()})`;
  });
  const rows = await executeRows(exec, {
    label: "events: delete the bindings of jobs",
    row: z.object({ job_name: z.string() }),
    query: sql`WITH ${sql.join(arms, sql`, `)} ${sql.join(
      tables.map((_, i) => sql.raw(`SELECT job_name FROM d${i}`)),
      sql` UNION ALL `,
    )}`,
  });
  return rows.map((r) => r.job_name);
}
