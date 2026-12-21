import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { FontFamily } from "@plugins/ui/plugins/tokens/plugins/font-family/web";
import { ExternalHosts } from "@plugins/framework/plugins/browser-server/web";
import { googleFontsService } from "../core";
import { GoogleFontsLoader } from "./internal/google-fonts-loader";

export default {
  description:
    "Loads the Google Fonts that the theme each scope selects asks for (the desktop's and every app's own), so a per-app font loads whether or not that app is focused. Exposes the google-fonts browser service (core: googleFontsService) that every page plugin loading Google Fonts names.",
  contributions: [
    FontFamily.Root({
      component: GoogleFontsLoader,
      companion: true,
      scope: "page",
    }),
    ExternalHosts.Declare({
      service: googleFontsService,
      reason:
        "The fonts a selected theme asks for (the loader's stylesheet and font files).",
    }),
  ],
} satisfies PluginDefinition;
