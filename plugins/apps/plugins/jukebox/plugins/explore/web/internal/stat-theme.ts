import { both, defineSubTheme } from "@plugins/ui/plugins/theme-engine/core";
import { surfacePartsGroup } from "@plugins/ui/plugins/tokens/plugins/surface-parts/core";

/**
 * Explore's figures (the mockup's `.stat`): a small card as the stations'
 * are, its words 16px from its sides and 14px from its top and bottom — a
 * station's picture stands 10px in. Inside a panel (Housekeeping) it keeps the
 * panel's own fill, its hairline alone setting it apart.
 */
export const jukeboxStatTheme = defineSubTheme({
  id: "jukebox-stat",
  label: "Jukebox figures",
  fragments: [
    surfacePartsGroup.fragment(
      both({
        partCardCompactPadX: "1rem",
        partCardCompactBodyPadTop: "0.875rem",
        partCardCompactBodyPadBottom: "0.875rem",
        partCardWellFill: "var(--part-card-fill)",
      }),
    ),
  ],
});
