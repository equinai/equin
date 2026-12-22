import { sql } from "drizzle-orm";
import { serveCollection } from "@plugins/network/plugins/live/machine";
import { runningJobs } from "@plugins/infra/plugins/jobs/plugins/supervised-job/plugins/running/core";
import { _supervisedJobRuns } from "../../server";

// The open rows: the in-flight unique index is the partial index on exactly them.
export const runningJobsSource = {
  from: _supervisedJobRuns,
  where: sql`${_supervisedJobRuns.finishedAt} IS NULL`,
};

export const runningJobsServed = serveCollection(
  runningJobs,
  runningJobsSource,
);
