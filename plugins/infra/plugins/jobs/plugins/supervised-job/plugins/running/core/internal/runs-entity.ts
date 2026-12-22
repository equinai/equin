import { nullable } from "@plugins/fields/core";
import { dateField } from "@plugins/fields/plugins/date/plugins/config/core";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import { entityRef } from "@plugins/infra/plugins/entities/core";

/**
 * The built-in ledger's entity (`supervised_job_runs`): what a browser may read
 * of a run. Everything the failure policy and the reconciler keep is a server
 * field of the table (`server/internal/tables.ts`).
 */
export const supervisedJobRunsEntityRef = entityRef("supervised_job_runs", {
  /** The run id — also the child id, the transcript and marker name. */
  id: textField(),
  /**
   * What the run is called while it runs ("Copy the database for a new agent")
   * — the job's declared `activity.title`, copied here at the claim so a reader
   * needs no registry of jobs. Null when the job declared that its child
   * records an op of its own (`activity: { ownOp }`), and on a row claimed
   * before the column existed.
   */
  title: nullable(textField()),
  /** The verb of what it is doing ("Copying") — `activity.doing`; null with `title`. */
  doing: nullable(textField()),
  startedAt: dateField(),
});
