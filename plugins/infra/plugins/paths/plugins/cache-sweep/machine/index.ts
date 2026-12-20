import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { cacheSweepJob } from "./internal/job";

export default {
  description:
    "The one cache-dir sweep: the daily main-only paths.cache-sweep job bounds every cache data dir that declares `sweep` — files unused past its age, then the least recently used past its size cap, and in-progress entries once their writer is dead.",
  register: [cacheSweepJob],
} satisfies MachinePluginDefinition;
