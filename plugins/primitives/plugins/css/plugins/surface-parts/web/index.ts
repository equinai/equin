import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export {
  Part,
  type CardActivation,
  type CardLayout,
  type CardInset,
  type CardWash,
  type PaneLayout,
  type PanelLayout,
  type PanelSkin,
  type PartBars,
  type PartCardProps,
  type PartFoldState,
  type PartFullProps,
  type PartPaneProps,
  type PartPanelProps,
  type PartStandInProps,
  type PartStateProps,
} from "./internal/parts";
export {
  PART_OWED_END,
  PART_OWED_START,
  partOutEdgeEndVar,
  partOutEdgeStartVar,
  partOwedEndVar,
  partOwedStartVar,
} from "./internal/script-vars";

export default {
  description:
    "The surfaces feature code builds a screen from, none of which can state an inset (research/2026-11-27-global-surface-parts.md). Part.Pane (a pane's body, rendered by PaneChrome's layout prop, never written by hand: toolbar, footer, overlay, layout flow | page | fill), Part.Panel (popover, menu, dialog, sidebar, floating card: header, toolbar, media, footer, skin menu | card | popover (the skin InlinePopover draws), layout flow | fill) and Part.Card (a head, toolbar, footer, layout flow | fill; a card in a card is a well; `activation` makes a head-less card one control with the theme's hover look) own their bars and their body's inset; their look is the ui/tokens/surface-parts token group, set per app theme. In a body: Part.Full (a block edge to edge: a DataView, a table, media), Part.State (text standing in for content, on the text edge in every layout) and Part.StandIn (a state in place of a pane's whole body). No part takes className or a padding prop. Content inside a surface is written by the app; this plugin has no content parts, but shared components draw most of it (a DataView's gallery / list / masonry views, Grid, Scroll axis x, hover reveal, IconButton): use one before declaring a local part. Feature code states no inset (lint surface-parts/no-spacing-in-feature).",
  contributions: [],
} satisfies PluginDefinition;
