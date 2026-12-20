import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ConfigV2 } from "@plugins/config_v2/web";
import { agentOutputConfig } from "../core";

export default {
  description:
    "Registers the Agent output folder setting for Settings → Config.",
  contributions: [ConfigV2.WebRegister({ descriptor: agentOutputConfig })],
} satisfies PluginDefinition;
