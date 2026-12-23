import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export { WorldAtlas } from "./components/world-atlas";
export type { WorldAtlasProps } from "./components/world-atlas-impl";

export default {
  description:
    "A map of the world's countries drawn from data shipped with the app (no tiles, no key, no network): <WorldAtlas country/> shows a globe and a close-up opening on one country, highlighted among its neighbours; drag, scroll or pinch moves and zooms them, and the country under the pointer is lit and named. Loaded on first use.",
  contributions: [],
} satisfies PluginDefinition;
