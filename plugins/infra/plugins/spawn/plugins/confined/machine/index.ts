import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";

export type { ConfinedSpawnOptions, Confinement } from "./internal/confined";
export {
  CannotConfineError,
  confinement,
  spawnConfined,
} from "./internal/confined";

export default {
  description:
    "A child process that can reach almost nothing: spawnConfined(argv, { readOnly, workDir, socketDir?, machServices?, timeoutMs }) runs a program under the macOS sandbox (sandbox-exec) with no network, writes only inside its work folder, reads only the system, the paths it is given and its work folder (the rest of /Users and /Volumes denied), and an environment of its own (HOME and TMPDIR inside the work folder, nothing inherited). For a program fed a stranger's file (an office document converter). confinement() says whether this host can confine (one real trial run); on a host that cannot, spawnConfined throws CannotConfineError: there is no unconfined run.",
} satisfies MachinePluginDefinition;
