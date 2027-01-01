import { Permissions } from "@plugins/auth/plugins/privileged-access/server";
import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { processStopJob } from "./internal/job";
import { processStop } from "./internal/permission";

export default {
  description:
    "The process.stop permission: an agent names the numbers of processes its sandbox will not let it signal, main reads from the kernel what each one is, and the user approves that list with a click (or Touch ID, once raised). Each is stopped only while it is still the same process (number and start time): SIGTERM, then SIGKILL after 5 s; the agent is woken with what became of each. Never the app's own server, gateway or database, nor another account's process.",
  contributions: [Permissions.Permission(processStop)],
  register: [processStopJob],
} satisfies MachinePluginDefinition;
