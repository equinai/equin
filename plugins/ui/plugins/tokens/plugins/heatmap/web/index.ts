import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ThemeEngine } from "@plugins/ui/plugins/theme-engine/web";
import { heatmapGroup } from "../core";

export default {
  description:
    "Heatmap token group: the height, corners and gap of chart-kit's Heatmap cells, the fill of an empty cell (a count mixes chart-1 into it) and the row heads' width; every default is the look before the part existed. Its customizer section is the `customizer` child.",
  contributions: [
    ThemeEngine.TokenGroup({
      id: "heatmap",
      label: "Heatmap",
      descriptor: heatmapGroup,
    }),
  ],
} satisfies PluginDefinition;
