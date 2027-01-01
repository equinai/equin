import { z } from "zod";
import { definePermission } from "@plugins/auth/plugins/privileged-access/server";
import { serverDateFormatter } from "@plugins/fields/plugins/date/plugins/format/server";
import { dataRoot } from "@plugins/infra/plugins/paths/core";
import { processStopJob } from "./job";
import {
  describeTarget,
  findTargets,
  listNow,
  PIDS_MAX,
  readArgv,
} from "./processes";
import { ProcessStopScopeSchema, type ProcessStopScope } from "./scope";

/** The list as the user reads it, in their own date settings. */
function describeAll({ processes }: ProcessStopScope): string {
  const fmt = serverDateFormatter();
  return processes.map((p) => describeTarget(p, fmt)).join("\n");
}

const count = (n: number) => (n === 1 ? "1 process" : `${n} processes`);

/**
 * Stop processes the agent did not start itself in the same command, which its
 * sandbox never lets it signal. The agent names numbers only; what each one is,
 * the kernel says, and each is checked again as it is stopped.
 */
export const processStop = definePermission<
  ProcessStopScope,
  { pids: number[] }
>({
  id: "process.stop",
  summary: "Stop processes running on this Mac",
  level: "approved",
  scope: ProcessStopScopeSchema,
  ask: {
    input: z.strictObject({
      pids: z.array(z.number().int().min(2)).min(1).max(PIDS_MAX),
    }),
    resolve: ({ pids }) => {
      if (process.platform !== "darwin")
        return Promise.resolve({
          kind: "refused",
          message: "processes can only be read on macOS.",
        });
      const found = findTargets(pids, {
        list: listNow,
        argv: readArgv,
        selfPid: process.pid,
        uid: process.getuid!(),
        dataRoot: dataRoot(),
      });
      return Promise.resolve(
        found.kind === "refused"
          ? { kind: "refused", message: found.why }
          : { kind: "scope", scope: { processes: found.targets } },
      );
    },
  },
  // The identities alone: the same request signs the same bytes.
  signedScope: ({ processes }) => ({
    processes: processes
      .map((p) => `${p.pid}@${p.startUs} ${p.command}`)
      .join("\n"),
  }),
  title: ({ processes }) => `Stop ${count(processes.length)}`,
  subject: ({ processes }) => `stop ${count(processes.length)} on your Mac`,
  verbatim: describeAll,
  lifetime: {
    kind: "once",
    defaultMinutes: 1,
    maxMinutes: 1,
    start: async (grant) => {
      await processStopJob.enqueue({ grantId: grant.id });
    },
    // Over in seconds, so there is nothing to interrupt: one still in the
    // queue reads its grant closed and does nothing.
    stop: () => Promise.resolve("not-running"),
  },
  guidance: `stop processes your sandbox will not let you signal: a leftover test worker, a stuck server, one an earlier command of yours left running. \`scope: { pids: [123, 456] }\`, at most ${PIDS_MAX}; find them in the health log (health-owners.jsonl) or with listProcesses (packages/proc-table), which works in your sandbox. equin reads what each one is and shows that to the user, then checks it is still the same process, sends SIGTERM, and SIGKILL after 5 s. You are woken with what became of each. Never the app's own server, gateway or database.`,
  recorded: { elsewhere: "What became of each process, on this request" },
  opened: () => "",
  afterClose: () =>
    "Some of them may have been stopped first: look at what still runs.",
});
