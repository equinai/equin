import { defineDataDir } from "@plugins/infra/plugins/paths/core";

/**
 * One directory per approved command (`<grantId>/`): `output.log` (what it
 * printed) and `outcome.json` (how it ended). The directory is made as the
 * command starts, so its presence says the command was started.
 */
export const hostRunsDir = defineDataDir({
  kind: "state",
  name: "host-runs",
  owner: "auth/privileged-access/host-run",
  description:
    "Commands the user approved an agent to have run outside its sandbox (host.run): each one's output and how it ended",
  reclaim: { kind: "ttl", ttlDays: 30 },
});

export default [hostRunsDir];
