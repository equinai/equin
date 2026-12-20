import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ConfigV2 } from "@plugins/config_v2/web";
import { agentSandboxConfig } from "../core";

export default {
  description: "Registers the Agent Bash sandbox switch for Settings → Config.",
  contributions: [ConfigV2.WebRegister({ descriptor: agentSandboxConfig })],
} satisfies PluginDefinition;
