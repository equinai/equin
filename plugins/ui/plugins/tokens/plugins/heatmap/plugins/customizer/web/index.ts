import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ThemeCustomizer } from "@plugins/ui/plugins/theme-engine/plugins/theme-customizer/web";
import { tokenGroupMatchesSearch } from "@plugins/ui/plugins/theme-engine/core";
import { HeatmapSection } from "./components/heatmap-section";
import { heatmapGroup } from "@plugins/ui/plugins/tokens/plugins/heatmap/core";

export default {
  description: "Customizer section for the heatmap token group.",
  contributions: [
    ThemeCustomizer.Section({
      companion: true,
      id: "heatmap",
      label: "Heatmap",
      component: HeatmapSection,
      // No token in this group answers the search box ⇒ no card.
      useAvailable: ({ search }) =>
        tokenGroupMatchesSearch(heatmapGroup, search),
    }),
  ],
} satisfies PluginDefinition;
