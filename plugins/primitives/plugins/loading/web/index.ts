import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export { Loading, RailLoadingMark, ShimmerBlock } from "./internal/loading";
export type { LoadingProps, LoadingVariant } from "./internal/loading";

export default {
  description:
    "Single entry point for the loading state: text / spinner / skeleton-rows / skeleton-cards / shimmer-block variants composing Placeholder and Spinner, with a built-in CSS delay-before-show (~120ms) so fast loads never flash. In an app sidebar's icon rail every list-shaped variant (text, spinner, rows, cards) is one rail cell, the spinner — its words for a screen reader, its skeleton not drawn; block keeps its caller's shape.",
  contributions: [],
} satisfies PluginDefinition;
