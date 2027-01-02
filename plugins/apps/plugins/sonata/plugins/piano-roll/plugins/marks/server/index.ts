import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { rollMarksConfig } from "../shared/config";

// config_v2 reads a descriptor registered on both sides.
export default {
  description:
    "Server registration of the piano roll's sheet marks config: which marks are on.",
  contributions: [ConfigV2.Register({ descriptor: rollMarksConfig })],
} satisfies ServerPluginDefinition;
