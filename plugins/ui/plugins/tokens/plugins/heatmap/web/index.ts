import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ThemeEngine } from "@plugins/ui/plugins/theme-engine/web";
import { heatmapGroup } from "../core";

export default {
  description:
    "Heatmap token group: the height, corners and gap of chart-kit's Heatmap cells, the fills of an empty cell and of the fewest counted (a count is drawn between that one and chart-1, in proportion), the space above the legend and the row heads' width. Its customizer section is the `customizer` child.",
  contributions: [
    ThemeEngine.TokenGroup({
      id: "heatmap",
      label: "Heatmap",
      descriptor: heatmapGroup,
    }),
  ],
} satisfies PluginDefinition;
