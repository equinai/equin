import { isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { db } from "@plugins/database/server";
import { observeRun } from "../../core";
import { builtinKindIdFor, builtinLedgerFor } from "./builtin-ledger";
import { getSupervisedRunKind } from "./run/registry";
import { reportRunFailure } from "./run/supervisor";
import { _supervisedJobRuns } from "./tables";

/**
 * Close the open rows of jobs this backend no longer has.
 *
 * The reconciler asks each REGISTERED kind for its unfinished runs, so a run
 * whose job was removed or renamed while its child ran is named by nobody: its
 * row would stay open for good, and the list of runs in flight would show it
 * as running for good. Read once at boot — a job only disappears with the code,
 * and new code is a new backend. A child still running then keeps its row until
 * the next boot.
 *
 * A row that cannot be settled (a malformed exit marker) is reported and left
 * open, at the cost of that row alone — like the reconciler's pass.
 *
 * Answers the ids it closed.
 */
export async function closeRunsOfRemovedJobs(
  conn: NodePgDatabase = db,
  now: Date = new Date(),
): Promise<readonly string[]> {
  const open = await conn
    .select({
      id: _supervisedJobRuns.id,
      jobName: _supervisedJobRuns.jobName,
      pid: _supervisedJobRuns.pid,
    })
    .from(_supervisedJobRuns)
    .where(isNull(_supervisedJobRuns.finishedAt));
  const closed: string[] = [];
  for (const row of open) {
    try {
      const kindId = builtinKindIdFor(row.jobName);
      if (getSupervisedRunKind(kindId) !== undefined) continue;
      const observed = await observeRun(kindId, row.id, row.pid, now);
      if (observed.state === "running") continue;
      await builtinLedgerFor(row.jobName, conn).closeRow(
        row.id,
        observed.terminal,
      );
      closed.push(row.id);
    } catch (err) {
      reportRunFailure(`run ${row.jobName}/${row.id} (its job is gone)`, err);
    }
  }
  return closed;
}
