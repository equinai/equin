import { Permissions } from "@plugins/auth/plugins/privileged-access/server";
import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { hostRunJob } from "./internal/job";
import { hostRun } from "./internal/permission";

export default {
  description:
    "The host.run permission: an agent asks for ONE command to be run outside its sandbox, as the user, and the user approves the whole text with Touch ID (never a click). Main runs it once in a supervised child (a redeploy does not cut it, a replay never starts it again), ends it at its limit, and wakes the agent with its exit code and the end of its output. The escape hatch for what no narrower permission covers.",
  contributions: [Permissions.Permission(hostRun)],
  register: [hostRunJob],
} satisfies MachinePluginDefinition;
