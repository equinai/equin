import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ThemeEngine } from "@plugins/ui/plugins/theme-engine/web";
import { topSearchGroup } from "../core";

export default {
  description:
    "Top search token group: the app shell's top search strip (height, glass once scrolled under), its pill field (width, height, radius, fill, border, the ring while open, the type its text picks), the results panel and its rows. Its customizer section is the `customizer` child.",
  contributions: [
    ThemeEngine.TokenGroup({
      id: "top-search",
      label: "Top search",
      descriptor: topSearchGroup,
    }),
  ],
} satisfies PluginDefinition;
