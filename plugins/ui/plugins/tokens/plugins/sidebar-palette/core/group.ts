import { defineTokenGroup } from "@plugins/ui/plugins/theme-engine/core";

export const sidebarPaletteGroup = defineTokenGroup("sidebar-palette", {
  sidebar: {
    default: "oklch(0.965 0 0)",
    darkDefault: "oklch(0.205 0 0)",
    surface: "well",
    label: "Sidebar",
  },
  sidebarForeground: {
    default: "oklch(0.145 0 0)",
    darkDefault: "oklch(0.88 0 0)",
    label: "Sidebar text",
  },
  sidebarPrimary: {
    default: "oklch(0.205 0 0)",
    darkDefault: "oklch(0.488 0.243 264.376)",
    label: "Sidebar primary",
  },
  sidebarPrimaryForeground: {
    default: "oklch(0.985 0 0)",
    darkDefault: "oklch(0.985 0 0)",
    label: "Sidebar primary text",
  },
  sidebarBorder: {
    default: "oklch(0.902 0 0)",
    darkDefault: "oklch(1 0 0 / 15%)",
    label: "Sidebar border",
  },
  sidebarAccent: {
    default: "oklch(0.94 0 0)",
    darkDefault: "oklch(0.269 0 0)",
    surface: "highlight",
    label: "Sidebar accent",
  },
  sidebarAccentForeground: {
    default: "oklch(0.205 0 0)",
    darkDefault: "oklch(0.88 0 0)",
    label: "Sidebar accent text",
  },
  // The current row (a nav row's `data-active`, a sidebar list's active
  // entry): its fill and its text. Defaults = the hover pair, so the current
  // row and a hovered one look alike, as they always did; a theme that marks
  // the current view apart from a hovered one (an accent wash under a grey
  // hover) sets these.
  sidebarActive: {
    default: "var(--sidebar-accent)",
    surface: "highlight",
    label: "Sidebar current row",
  },
  sidebarActiveForeground: {
    default: "var(--sidebar-accent-foreground)",
    label: "Sidebar current row text",
  },
  // Every section head's text (a pane section's, `SidebarGroupLabel`; a nav
  // group's, reorder's header node). Unset (`initial`, the default), each
  // keeps the ink it always wore: the sidebar text at 70% for a pane
  // section's, `groupForeground` for a nav group's. A theme with faint heads
  // sets one colour for both.
  sidebarHeadingForeground: {
    default: "initial",
    label: "Sidebar heading text",
  },
  // A nav group head's fill under the pointer (its whole box, padding
  // included). Default = the nav rows' hover; a theme whose heads carry their
  // spacing as padding (sidebar-metrics `sidebarHeadingPad`) sets
  // `transparent`, as a pane section's head has no fill.
  sidebarHeadingHover: {
    default: "var(--sidebar-accent)",
    label: "Sidebar heading hover",
  },
  // The nav icons' colour at rest. `currentColor` (the default) paints them in
  // the row's text colour, as they always were; a theme can quiet them. A
  // hovered or active row paints its icon in its own text colour either way.
  sidebarIcon: {
    default: "currentColor",
    label: "Sidebar icon",
  },
  // A count (app-shell nav-count: a nav entry's, a pane section head's, a
  // tree row's): its fill and its number. Defaults = no fill and the faint
  // text `<Text variant="count" tone="faint">` draws; a theme with count
  // pills sets a fill (and sizes the pill with sidebar-metrics'
  // `sidebarCountHeight` / `Pad`).
  sidebarCount: { default: "transparent", label: "Sidebar count fill" },
  sidebarCountForeground: {
    default: "var(--faint-foreground)",
    label: "Sidebar count text",
  },
  // A count with the `attention` tone (one asking for action): its fill and
  // number. Defaults = the plain count's, so the tone draws nothing of its
  // own until a theme sets these (an accent pill: the accent fill, a dark
  // ink).
  sidebarCountAttention: {
    default: "var(--sidebar-count)",
    label: "Sidebar attention count fill",
  },
  sidebarCountAttentionForeground: {
    default: "var(--sidebar-count-foreground)",
    label: "Sidebar attention count text",
  },
  // The brand header's launcher tile (sidebar-metrics `sidebarBrandTileSize`
  // / `Radius`): its fill and the mark's ink. Defaults = no fill and
  // `currentColor` (the launcher button's own ink, which its hover changes:
  // the ghost button it always was); a theme with a filled brand tile sets
  // both (an accent fill, a dark glyph). A mark that paints its own colours
  // (a drawn logo) keeps them.
  sidebarBrandTile: {
    default: "transparent",
    label: "Sidebar brand tile fill",
  },
  sidebarBrandTileForeground: {
    default: "currentColor",
    label: "Sidebar brand tile ink",
  },
  // The sidebar toggle's ink at rest. Default `currentColor`: the ink of the
  // bar it stands in, as a ghost button wears it.
  sidebarToggleForeground: {
    default: "currentColor",
    label: "Sidebar toggle ink",
  },
  sidebarRing: {
    default: "oklch(0.708 0 0)",
    darkDefault: "oklch(0.556 0 0)",
    label: "Sidebar ring",
  },
});

export type SidebarPaletteTokenValues = {
  [K in keyof typeof sidebarPaletteGroup.schema]: string;
};
