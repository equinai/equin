import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { agentSandboxConfig } from "../core";

export default {
  description:
    "Registers the Agent Bash sandbox switch (Settings → Config): run the Bash of every agent in a worktree or a registered repository inside Claude Code's OS sandbox, writing only to the launch's declared write list. On by default; macOS only.",
  contributions: [ConfigV2.Register({ descriptor: agentSandboxConfig })],
} satisfies ServerPluginDefinition;
