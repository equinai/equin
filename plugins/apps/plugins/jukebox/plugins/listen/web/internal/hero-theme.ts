import { both, defineSubTheme } from "@plugins/ui/plugins/theme-engine/core";
import { surfacePartsGroup } from "@plugins/ui/plugins/tokens/plugins/surface-parts/core";
import { typeScaleGroup } from "@plugins/ui/plugins/tokens/plugins/type-scale/core";

/**
 * The home hero's title (the mockup's `.hero h1`): 34px, between the app's
 * page title (28px) and a tag's or an artist's name (40px, its `display`); and
 * its glow, the accent from the top-left corner over the panel (`.hero`).
 */
export const jukeboxHeroTheme = defineSubTheme({
  id: "jukebox-hero",
  label: "Jukebox home hero",
  fragments: [
    surfacePartsGroup.fragment(
      both({
        partCardWashAccent: "var(--part-card-fill)",
        partCardWashImage:
          "radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, var(--primary) 34%, transparent), transparent 60%)",
      }),
    ),
    typeScaleGroup.fragment(
      both({ fontSizeDisplay: "2.125rem", lineHeightDisplay: "2.5rem" }),
    ),
  ],
});
