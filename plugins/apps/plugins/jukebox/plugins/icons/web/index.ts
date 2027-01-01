import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Icons } from "@plugins/ui/plugins/icons/web";
import { jukeboxIcons } from "../core";

export default {
  description:
    "Contributes the jukebox icon family (jukeboxIcons) to Icons.Family, so a scope whose iconFamily is jukebox — the Jukebox theme's — draws its glyphs.",
  contributions: [Icons.Family({ family: jukeboxIcons })],
} satisfies PluginDefinition;
