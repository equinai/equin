import { both, defineSubTheme } from "@plugins/ui/plugins/theme-engine/core";
import { colorPaletteGroup } from "@plugins/ui/plugins/tokens/plugins/color-palette/core";
import { shapeGroup } from "@plugins/ui/plugins/tokens/plugins/shape/core";
import { typeScaleGroup } from "@plugins/ui/plugins/tokens/plugins/type-scale/core";

/**
 * The open deck card's History / All cards (`.btn.ghost.sm`): 13px muted
 * words at 11px corners in a 1.5px `--line` edge, words and edge both to the
 * ink on hover. Their 36px height, 14px padding and 8px gap are the `lg`
 * control, set by the app's theme. A sub-theme on those two buttons, the
 * only ones the mock draws this small and quiet.
 */
export const deckActionsTheme = defineSubTheme({
  id: "flashcards-deck-actions",
  label: "Flashcards deck actions",
  fragments: [
    colorPaletteGroup.fragment(
      both({
        frameBorder: "var(--border)",
        frameForeground: "var(--muted-foreground)",
        frameHoverBorder: "var(--foreground)",
      }),
    ),
    shapeGroup.fragment(
      both({ borderFrame: "1.5px", radiusControl: "0.6875rem" }),
    ),
    typeScaleGroup.fragment(
      both({
        fontSizeControl: "0.8125rem",
        // The mock's 1.45 line on 13px words.
        lineHeightControl: "1.178rem",
      }),
    ),
  ],
});
