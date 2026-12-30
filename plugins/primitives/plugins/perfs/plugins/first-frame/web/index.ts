import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export { hideFrame, whenFramePainted } from "./internal/first-frame";

export default {
  description:
    "When a committed frame is really painted: whenFramePainted() resolves once nothing hides the document and the browser has drawn a frame since, its first paint on record (at once in a page nobody sees, 5 s at most in one the browser draws no frame for). hideFrame() is the one way to hold a committed frame back (the icons' first-frame gate), so nothing waiting for the paint can mistake a hidden commit for one. The boot starts its deferred plugins and background loads from it.",
  contributions: [],
} satisfies PluginDefinition;
