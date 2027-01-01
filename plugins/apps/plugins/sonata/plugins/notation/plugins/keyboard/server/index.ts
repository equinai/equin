import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { sheetKeyboardConfig } from "../shared/config";

export default {
  description:
    "Server registration of the sheet keyboard's config: the keys of the piece, or all 88.",
  contributions: [ConfigV2.Register({ descriptor: sheetKeyboardConfig })],
} satisfies ServerPluginDefinition;
