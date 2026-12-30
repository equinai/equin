import { both, defineSubTheme } from "@plugins/ui/plugins/theme-engine/core";
import { colorPaletteGroup } from "@plugins/ui/plugins/tokens/plugins/color-palette/core";
import { shadowGroup } from "@plugins/ui/plugins/tokens/plugins/shadow/core";

/**
 * The player bar's transport (the mockup's `.ctrl .play`): the round Play in
 * the page's own ink, flat — the round Play over a cover is the accent, raised.
 */
export const jukeboxTransportTheme = defineSubTheme({
  id: "jukebox-transport",
  label: "Jukebox player transport",
  fragments: [
    colorPaletteGroup.fragment(
      both({
        primaryAction: "var(--foreground)",
        primaryActionForeground: "var(--background)",
      }),
    ),
    shadowGroup.fragment(both({ "shadow-primary-action": "0 0 #0000" })),
  ],
});
