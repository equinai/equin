import { z } from "zod";
import { db } from "@plugins/database/server";
import { finishOnce } from "@plugins/auth/plugins/privileged-access/machine";
import { readGrant } from "@plugins/auth/plugins/privileged-access/server";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { listNow } from "./processes";
import { ProcessStopScopeSchema } from "./scope";
import { stopProcesses, stopResult } from "./stop";

/** Stops the processes one approved request names, and tells its agent. A replay finds them ended: it stops nothing twice. */
export const processStopJob = defineJob({
  name: "privileged-access.process-stop",
  description:
    "Stops the processes the user approved an agent to stop, each only while it is still the same process, then tells the agent what became of each.",
  // SIGTERM's 5 s and SIGKILL's 2 s.
  hold: "seconds",
  input: z.object({ grantId: z.string() }),
  event: z.never(),
  dedup: "none",
  run: async ({ input: { grantId } }) => {
    const grant = await readGrant(db, grantId);
    if (grant?.state !== "open") return;
    const { processes } = ProcessStopScopeSchema.parse(grant.scope);
    const outcomes = await stopProcesses(processes, {
      list: listNow,
      signal: (pid, signal) => void process.kill(pid, signal),
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    });
    await finishOnce(grantId, { result: stopResult(outcomes) });
  },
  onDead: async ({ input: { grantId } }) => {
    await finishOnce(grantId, {
      result:
        "It failed before it could say what it stopped: some of the processes may have ended. Look at what still runs before asking again.",
    });
  },
});
