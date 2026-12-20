import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { DataViewSlots } from "@plugins/primitives/plugins/data-view/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { MASONRY_SLOTS, MasonryView } from "./components/masonry-view";
import {
  ZoomInline,
  ZoomSetting,
  activeIsMasonry,
  describeZoom,
} from "./components/zoom-setting";

export type {
  MasonryStage,
  MasonryTileContext,
  MasonryViewOptions,
} from "../core";

export default {
  description:
    "Masonry view child for the data-view primitive: every row a tile in shortest-column placement, its height from its picture's aspect ratio, with continuous zoom (the Thumbnail size setting, ⌘-scroll, pinch) from large tiles to a contact sheet; windowed for large sets.",
  contributions: [
    DataViewSlots.View({
      type: "masonry",
      companion: true,
      title: "Masonry",
      icon: symbol("dashboard"),
      loadingVariant: "cards",
      loadingCount: 12,
      component: MasonryView,
      slots: MASONRY_SLOTS,
      // Keys each tile by its place and its record apart (`entryRowKey`).
      placesRows: true,
    }),
    // The zoom, in the view's settings — promotable to a toolbar control of
    // its own (`promotedSettings={["data-view.masonry-zoom"]}`).
    DataViewSlots.Setting({
      id: "data-view.masonry-zoom",
      scope: "view",
      isApplicable: activeIsMasonry,
      component: ZoomSetting,
      promote: {
        label: "Thumbnail size",
        icon: symbol("photo-size-select-large"),
        describe: describeZoom,
        inline: ZoomInline,
      },
    }),
  ],
} satisfies PluginDefinition;
