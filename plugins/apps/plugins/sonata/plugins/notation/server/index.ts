import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { notationConfig } from "../shared/config";

// The server runtime only registers the sheet's config descriptor: config_v2
// reads a descriptor registered on both sides.
export default {
  description:
    "Server registration of the sheet music's config: layout, note size, and which learning aids are on.",
  contributions: [ConfigV2.Register({ descriptor: notationConfig })],
} satisfies ServerPluginDefinition;
