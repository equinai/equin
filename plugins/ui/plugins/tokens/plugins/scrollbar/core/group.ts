import { defineTokenGroup } from "@plugins/ui/plugins/theme-engine/core";

/**
 * The colours of the scrollbars a theme paints: `scrollbarColor` is a CSS
 * `scrollbar-color` value — `<thumb> <track>`, or `auto` for the platform's
 * own colours.
 *
 * The default is DERIVED from the theme's own palette, so every theme (code,
 * saved, imported from tweakcn; light and dark) gets a bar in its colours
 * without having to set this group: the thumb is the theme's text colour
 * (`--foreground`) at 35% alpha, the track transparent. Translucent rather
 * than a solid tone, so the thumb keeps the same contrast over every surface
 * it crosses (page, card, sidebar, popover): about 2.3:1 against the page in
 * the Default and Mist palettes, light and dark — clearly visible, yet softer
 * than the platform's grey. A theme may still set its own pair (Mist does).
 *
 * Only the colour is themed, never the bar. `app.css` applies it at every
 * theme-scope root as `scrollbar-color`, which Chromium honours on its NATIVE
 * scrollbar — on macOS the overlay bar: no reserved space, shown only while
 * scrolling, widening under the pointer. A page-drawn `::-webkit-scrollbar`
 * would own the width and hover look too, but Chromium lays it out as a
 * classic bar that always takes its width, so that route is closed on
 * purpose. A `transparent` track also removes the rail the overlay bar draws
 * behind its thumb while hovered. With macOS "Always show scroll bars" the
 * bar is the classic one: it keeps its width, and per `scrollbar-color` its
 * track shows the surface behind it rather than a grey gutter (not checked on
 * a real Mac with that setting).
 */
export const scrollbarGroup = defineTokenGroup("scrollbar", {
  scrollbarColor: {
    default:
      "color-mix(in oklab, var(--foreground) 35%, transparent) transparent",
    label: "Scrollbar colour (auto | <thumb> <track>)",
  },
});

export type ScrollbarTokenValues = {
  [K in keyof typeof scrollbarGroup.schema]: string;
};
