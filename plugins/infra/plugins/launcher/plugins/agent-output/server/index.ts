import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { agentOutputConfig } from "../core";

export default {
  description:
    "Registers the Agent output folder setting (Settings → Config): where agents put files meant to last, one folder for the whole machine.",
  contributions: [ConfigV2.Register({ descriptor: agentOutputConfig })],
} satisfies ServerPluginDefinition;
