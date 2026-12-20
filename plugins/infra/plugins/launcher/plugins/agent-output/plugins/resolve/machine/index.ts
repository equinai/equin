import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";

export { agentOutputDir } from "./internal/output-dir";

export default {
  description:
    "agentOutputDir(): the Agent output folder on this computer — the main instance's setting read off disk and checked — for the agent launch (the output folder variable and the write list) and for backend code that keeps files there (the recorder's recordings).",
} satisfies MachinePluginDefinition;
