import { both, defineSubTheme } from "@plugins/ui/plugins/theme-engine/core";
import { colorPaletteGroup } from "@plugins/ui/plugins/tokens/plugins/color-palette/core";
import { densityGroup } from "@plugins/ui/plugins/tokens/plugins/density/core";
import { shadowGroup } from "@plugins/ui/plugins/tokens/plugins/shadow/core";

/**
 * The transport's one big control: a 48px text-coloured disc lifted off the
 * bar, the stage's ink for its glyph; while playing it casts a light of the
 * accent instead of its shadow. Apart from the app's other primary actions (a
 * song's Play in the library), which stay the accent.
 */
export const sonataTransportTheme = defineSubTheme({
  id: "sonata-transport",
  label: "Sonata player transport",
  fragments: [
    colorPaletteGroup.fragment(
      both({
        primaryAction: "var(--foreground)",
        primaryActionForeground: "var(--background)",
      }),
    ),
    densityGroup.fragment(
      both({
        primaryActionSize: "3rem",
        primaryActionIcon: "1rem",
        primaryActionBorder: "0px",
      }),
    ),
    shadowGroup.fragment(
      both({
        "shadow-primary-action": "0 8px 24px rgb(0 0 0 / 0.4)",
        "shadow-primary-action-playing":
          "0 0 30px color-mix(in oklab, var(--primary) 45%, transparent)",
      }),
    ),
  ],
});
