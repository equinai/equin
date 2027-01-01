import {
  defineServerContribution,
  reportServerError,
  untimedStep,
  type BootStep,
  type SchemaOwner,
} from "@plugins/framework/plugins/server-core/core";
import { sql } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { getAllRegisteredJobNames } from "@plugins/infra/plugins/jobs/server";
import { db, writeAtomically, type DbExecutor } from "@plugins/database/server";
import { triggerTableRegistry } from "./registry";
import { declaredTriggerRow } from "./trigger";
import { planTriggerSync } from "./trigger-sync-plan";
import {
  deleteBindingsOf,
  readTriggerTables,
  type TriggerTableRows,
} from "./trigger-tables";
import type { TriggerSpec } from "./trigger";

// biome-ignore lint/suspicious/noExplicitAny: type params erased at the contribution boundary
export const Trigger = defineServerContribution<TriggerSpec<any, any>>(
  "trigger",
  {
    docLabel: (t) => t.do.name,
    partial: {
      reason:
        "a trigger is its contributor's own reaction to an event (an event → one of its jobs): a host that does not boot the contributor does not react, and nothing a host serves reads the binding to answer",
    },
  },
);

/**
 * Make the trigger tables hold exactly the declared triggers: every declared
 * row (`declared`, whatever job it names — one whose contribution was renamed
 * or removed included) and every row of a job a contribution binds are
 * replaced by the contributions' rows.
 *
 * A declared row of a job no longer declared is the code's own change, not a
 * leak: nothing could have deleted it but this sync. Leaving it for
 * `sweepStaleTriggers` reported every rename of a declared trigger's job as an
 * error, once per database (`tasks.auto-start-cancel-on-drop`, 2026-11-04).
 *
 * Owning EVERY declared row assumes the backend syncing is the only plugin set
 * that database serves: a composition gets a database of its own
 * (`ensureDatabase`, never a fork), and only the schema owner may sync — the
 * `SchemaOwner` an `exec` child (often a partial start) never holds.
 *
 * At most one write statement, only for the rows that differ, and none at all
 * when nothing does. It was one DELETE per table per job, then one INSERT per
 * trigger — ~750 serial statements on a main boot (~900 ms of `onReady`), with
 * a window between a job's delete and its re-insert in which its event fired
 * into nothing.
 */
async function syncTriggerContributions(
  stored: readonly TriggerTableRows[],
  exec: DbExecutor,
): Promise<void> {
  const declared = Trigger.getContributions();
  const jobNames = new Set(declared.map((t) => t.do.name));

  const rowsByTable = new Map<PgTable, Record<string, unknown>[]>();
  for (const t of declared) {
    const { table, values } = declaredTriggerRow(t);
    const rows = rowsByTable.get(table);
    if (rows) rows.push(values);
    else rowsByTable.set(table, [values]);
  }

  // Write only the difference with what the tables hold: a row
  // already equal to a contribution's stays (its id too), a row nothing
  // declares any more is deleted, a contribution with no equal row is
  // inserted. A boot of unchanged code writes nothing — before, it deleted
  // and re-inserted every declared row on every boot, so each boot paid the
  // writes, the change feed's statement triggers on every trigger table, and
  // the recompute (and persist) of every live read over them, to land the
  // same rows under new ids.
  // The sync walks the registry's tables: a contribution's table outside it
  // would otherwise be skipped without a word.
  const registered = new Set(triggerTableRegistry.values());
  for (const t of declared) {
    if (!registered.has(declaredTriggerRow(t).table)) {
      throw new Error(
        `[events] Trigger(${t.do.name}) binds an event whose trigger table is not registered — its defineTriggerEvent never ran in this graph`,
      );
    }
  }
  const writes = stored.flatMap(({ table, rows }) => {
    const { deletes, inserts } = planTriggerSync(
      rows.filter((r) => isSynced(r, jobNames)),
      rowsByTable.get(table) ?? [],
    );
    // biome-ignore lint/suspicious/noExplicitAny: dynamic id column access on untyped PgTable.
    const id = (table as any).id as AnyPgColumn;
    return [
      deletes.length === 0
        ? null
        : db
            .delete(table)
            .where(sql`${id} = ANY(${sql.param(deletes)}::uuid[])`),
      inserts.length === 0 ? null : db.insert(table).values(inserts),
    ];
  });
  // ONE statement: every delete and insert are arms of one data-modifying CTE,
  // so the event never fires into a job's missing rows and no trigger table
  // stays locked across an app round trip. Every arm sees the tables as they
  // were before the statement, so an insert arm never meets the rows a delete
  // arm removes (and their ids are fresh, so no key is re-inserted). Nothing
  // to write → no statement at all. A row a runtime `trigger()` adds for a
  // declared job between the read and this write is left in place: the next
  // boot's sync replaces it, as it would have been then anyway.
  await writeAtomically(exec, writes);
}

/** Whether the sync owns a stored row: a declared one, or any of a job a contribution binds. */
function isSynced(
  row: Record<string, unknown>,
  boundJobs: ReadonlySet<string>,
): boolean {
  return row.declared === true || boundJobs.has(row.jobName as string);
}

// A dangling trigger is a row whose `jobName` is not in the live job registry —
// its target job was removed, so the trigger can never deliver and every
// emission of its event would try to deliver to a job that is gone. The
// retry storm that motivated this sweep (`improve.apply-queue-top` ×589 dead
// jobs) is exactly that: a deleted job whose trigger row outlived it.
//
// The sweep deletes every binding of the jobs the boot's read found dangling, in
// one atomic `DELETE … RETURNING`: what we report is precisely what we removed
// (never a row reported-but-kept or swept-but-unreported), and a binding of
// such a job that landed since the read goes with the others. A binding of
// another missing job landing in that instant waits for the next boot, as one
// landing right after the sweep always did. Nothing dangling → no statement at
// all; until 2027-01 every boot sent one DELETE per trigger table, in turn.
// Deletion is surfaced loudly — a silent boot delete would hide the signal that
// a job was removed without cleaning up its triggers.
async function sweepStaleTriggers(
  stored: readonly TriggerTableRows[],
  exec: DbExecutor,
): Promise<void> {
  const registered = getAllRegisteredJobNames();
  // An empty registry means jobs haven't registered yet; sweeping now would
  // delete every (valid) trigger. By `onReady` the register phase has run, so
  // this guard is belt-and-suspenders against an out-of-order call.
  if (registered.size === 0) return;

  // What the tables hold once synced: the contributions' rows, and the stored
  // rows the sync does not own.
  const bound = new Set(Trigger.getContributions().map((t) => t.do.name));
  const held = stored.flatMap(({ rows }) =>
    rows.filter((r) => !isSynced(r, bound)).map((r) => r.jobName as string),
  );
  const dangling = [...new Set([...bound, ...held])].filter(
    (name) => !registered.has(name),
  );
  const swept = await deleteBindingsOf(dangling, exec);

  if (swept.length > 0) {
    const byJob = [...new Set(swept)].join(", ");
    reportServerError({
      message: `[events] swept ${swept.length} dangling trigger(s) targeting unregistered job(s): ${byJob}`,
      errorType: "DanglingTriggers",
    });
  }
}

/**
 * The boot's reconciliation of the stored bindings with the code: sync the
 * declared ones, then sweep the dangling ones. ONE read of every trigger table
 * feeds both, and each writes only when it has something to, so a boot of
 * unchanged code costs one round trip however many events exist. It runs while
 * every reopened tab replays its reads, where a round trip can wait 200 ms+ for
 * the event loop, and every plugin that emits waits for it.
 *
 * In `onReady`, after the register phase has fully populated the job registry,
 * so "not registered" reflects the complete job set — and only in the schema
 * owner (the `SchemaOwner` it takes; see `process-role.ts`), whose registry is
 * the whole app's, never a partial process's subset. Not `onReadyBlocking`: the
 * previous backend still serves then, and would be handed bindings of jobs it
 * does not have — for good, if this boot then failed.
 */
export async function reconcileTriggers(
  _owner: SchemaOwner,
  step: BootStep = untimedStep,
  exec: DbExecutor = db,
): Promise<void> {
  const stored = await step("read", () => readTriggerTables(exec));
  await step("sync", () => syncTriggerContributions(stored, exec));
  await step("sweep", () => sweepStaleTriggers(stored, exec));
}
