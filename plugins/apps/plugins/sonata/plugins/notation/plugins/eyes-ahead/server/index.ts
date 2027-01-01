import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { eyesAheadConfig } from "../shared/config";

export default {
  description:
    "Server registration of Eyes ahead's config: how many notes are hidden, by note or whole bar, and what is left.",
  contributions: [ConfigV2.Register({ descriptor: eyesAheadConfig })],
} satisfies ServerPluginDefinition;
