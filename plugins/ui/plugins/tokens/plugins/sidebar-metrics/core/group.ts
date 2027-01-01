import {
  PICK_EMPHASES,
  PICK_FAMILIES,
  PICK_RUNGS,
  type PickRung,
  type RolePart,
} from "@plugins/primitives/plugins/css/plugins/text/core";
import { defineTokenGroup } from "@plugins/ui/plugins/theme-engine/core";
import { tokenVarName } from "@plugins/ui/plugins/theme-engine/plugins/token-var-name/core";

/**
 * The sizes of the app-shell sidebar's chrome: how wide the panel is, and the
 * geometry of a nav row (its height, inline padding, icon and icon-to-label
 * gap). NOT its type: a nav row's label is the `label` role (`text-label`,
 * type-scale), so it follows the theme's role ladder and `--font-scale` like
 * every other label — this group declares no font size, line height or weight
 * (the `type-scale:closed-role-ladder` check fails on one). A section heading's
 * type is a PICK (`sidebarHeading…`): a rung, a shared weight and a family by
 * name, never a size, as DataView's per-part picks are.
 *
 * Every default is the value the sidebar had before these were tokens, so a
 * theme that says nothing about this group paints today's sidebar exactly. The
 * padding and gap defaults read the density ramp (`--space-sm`) rather than
 * copying its number, so a density preset still moves them as it always did.
 *
 * A row's LEAD column is `sidebarRowPadX` in from the row's edge and
 * `sidebarIconSize` wide, and its label starts `sidebarIconGap` after it. A
 * sidebar list that wants its own leads on the nav rows' columns (the agent
 * manager's conversation rows) sizes them with the same `size-sidebar-icon` /
 * `gap-sidebar-icon` utilities.
 */
export const sidebarMetricsGroup = defineTokenGroup("sidebar-metrics", {
  // `sidebar-panel-width`, not `sidebar-width`: the ui-kit `SidebarProvider`
  // writes `--sidebar-width` inline (it switches it for the mobile sheet), and
  // reads this token for the desktop panel.
  sidebarPanelWidth: { default: "16rem", label: "Sidebar width" },
  sidebarRowHeight: { default: "2rem", label: "Sidebar row height" },
  sidebarRowPadX: {
    default: "var(--space-sm)",
    label: "Sidebar row padding X",
  },
  // A nav row's inset at its end, after its count. Default unset: the same as
  // at its start, read where the row is (a script override of that one, below
  // the theme's scope, still moves both).
  sidebarRowPadEnd: { default: "initial", label: "Sidebar row padding end" },
  // A nav row's block padding (`py-sidebar-row`). Default = the density
  // ramp's `sm` step it always had; the row's height (`sidebarRowHeight`)
  // still sets its box, so this moves only where the label sits in it.
  sidebarRowPadY: {
    default: "var(--space-sm)",
    label: "Sidebar row padding Y",
  },
  // The current nav row's weight (`data-active`), picked by name as the
  // heads' is (`PICK_EMPHASES`: a shared weight, never a number). Default
  // `medium`, the weight it was always forced to; `role` keeps the row's
  // own rung weight, so the current row differs only by its fill and ink.
  // Read by a container style query (ui-kit `SIDEBAR_ACTIVE_EMPHASIS_CLASS`):
  // an engine without style queries draws `medium`.
  sidebarActiveEmphasis: {
    default: "medium",
    label: "Sidebar current row emphasis",
    values: PICK_EMPHASES,
  },
  sidebarIconSize: { default: "1rem", label: "Sidebar icon size" },
  sidebarIconGap: { default: "var(--space-sm)", label: "Sidebar icon gap" },
  // The inset under the sidebar's last item (`h-sidebar-end`). Default 0:
  // the last item sits on the sidebar's bottom edge, as it always did.
  sidebarEndPad: { default: "0px", label: "Sidebar bottom inset" },
  // The sidebar's rail: the inset its bands (section heads, the brand-free
  // content) pay and its row pills sit in by (`part-sidebar`). Default =
  // the `sm` step it always was.
  sidebarRail: { default: "var(--space-sm)", label: "Sidebar rail" },
  // The icon rail's one glyph box (`data-rail-cell`, ui-kit
  // `sidebar-rail-cell.tsx`): every glyph in the rail sits in a square this
  // size, centred on the rail's axis — its hover and active pill too.
  // Default = the nav row's height, the 32px square the rail always drew.
  sidebarRailCell: {
    default: "var(--sidebar-row-height)",
    label: "Sidebar rail glyph box",
  },
  // A section heading's case and tracking — every section head the sidebar
  // draws: a pane section's (`SidebarGroupLabel`: "Tags", "Sites") and a nav
  // group's (the layout's header node: "Views", "More"). Case `none` keeps
  // the words as written; `upper` sets them in capitals. Tracking defaults to
  // `initial` (UNSET: the heading inherits its letter spacing, as it always
  // did); a theme with small-caps heads sets `upper` and a tracking
  // (`0.08em`). A picked rung that carries its own tracking (display,
  // headline, title, heading) keeps it: the pick outranks this utility.
  sidebarHeadingCase: {
    default: "none",
    label: "Sidebar heading case",
    values: ["upper", "none"] as const,
  },
  sidebarHeadingTracking: {
    default: "initial",
    label: "Sidebar heading tracking",
  },
  // A section head's box, both kinds ("Tags", "Views"): its height — a
  // LENGTH, padding included (the icon rail folds a pane section's head away
  // by a negative margin of this height) — and its padding (a `padding`
  // shorthand). Both default to `initial` (UNSET): each head keeps the box it
  // always drew — `2rem` / `0 var(--space-sm)` for a pane section's (ui-kit
  // `SidebarGroupLabel`), the row's own (`p-row`, as tall as its line) for a
  // nav group's (reorder's header node). A mock whose heads are a bare 13px
  // line with 18px above and 6px below, 10px in, is `calc(13px + 24px)` +
  // `18px 10px 6px`: set both together.
  sidebarHeadingHeight: {
    default: "initial",
    label: "Sidebar heading height",
  },
  sidebarHeadingPad: {
    default: "initial",
    label: "Sidebar heading padding",
  },
  // The space a pane section adds above its head (ui-kit `SidebarGroup`), on
  // top of the head's own padding; a nav group adds none. Default = the `sm`
  // step it always was; `0px` spaces both kinds of head alike.
  sidebarSectionPadTop: {
    default: "var(--space-sm)",
    label: "Sidebar section top padding",
  },
  // A section heading's type, picked (`SIDEBAR_HEADING_PICKS`): its rung,
  // its weight (`role` = the rung's own) and its family (`role` = the rung's
  // own). The rung defaults to `initial` (UNSET): each head keeps the rung it
  // always drew — `label` for a pane section's, `group` for a nav group's. A
  // theme that sets it gives every section head the same type (small
  // semibold heads: `caption` + `semibold`).
  sidebarHeadingRole: {
    default: "initial",
    label: "Sidebar heading type role",
    values: PICK_RUNGS,
  },
  sidebarHeadingEmphasis: {
    default: "role",
    label: "Sidebar heading emphasis",
    values: PICK_EMPHASES,
  },
  sidebarHeadingFamily: {
    default: "role",
    label: "Sidebar heading family",
    values: PICK_FAMILIES,
  },
  // A count (app-shell nav-count: the count a nav entry's `useCount`, a pane
  // section head's `count` read or a tree row's `count` hands the shell as
  // data, "Inbox 12"): its type, picked as the heads' is (a rung, a shared
  // weight, a family — never a size), and its box. The rung defaults to
  // `initial` (UNSET: `caption`) and the weight to `control` (the control
  // role's weight token): the compact control type `<Text variant="count">`
  // draws, in every theme; height `auto` and padding 0
  // draw the bare number. A theme with count pills sets a box (`15px`,
  // `1px 7px`) and sidebar-palette's `sidebarCount` fill.
  sidebarCountRole: {
    default: "initial",
    label: "Sidebar count type role",
    values: PICK_RUNGS,
  },
  sidebarCountEmphasis: {
    default: "control",
    label: "Sidebar count emphasis",
    values: PICK_EMPHASES,
  },
  sidebarCountFamily: {
    default: "role",
    label: "Sidebar count family",
    values: PICK_FAMILIES,
  },
  sidebarCountHeight: { default: "auto", label: "Sidebar count height" },
  sidebarCountPad: { default: "0px", label: "Sidebar count padding" },
  // Its corners: a pill by default (with no fill — the default — they draw
  // nothing).
  sidebarCountRadius: { default: "9999px", label: "Sidebar count corners" },
  // A count with the `attention` tone (one that asks for action: an inbox
  // waiting to be filed): its weight and box, its colours sidebar-palette's
  // `sidebarCountAttention…`. Its family is the plain count's. Defaults =
  // the plain count's look (the same rung, weight, height, padding and
  // corners), so marking a count `attention` changes nothing until a theme
  // sets these: a mock with one amber pill among plain numbers is
  // `2xs`, `semibold`, `15px`, `1px 7px` plus the attention fill and ink; a chip
  // (the agent manager's waiting backlog) is the `tag` rung, `role`, the
  // chip padding and `calc(var(--radius) * 0.8)`.
  sidebarCountAttentionRole: {
    default: "initial",
    label: "Sidebar attention count type role",
    values: PICK_RUNGS,
  },
  sidebarCountAttentionEmphasis: {
    default: "control",
    label: "Sidebar attention count emphasis",
    values: PICK_EMPHASES,
  },
  sidebarCountAttentionHeight: {
    default: "var(--sidebar-count-height)",
    label: "Sidebar attention count height",
  },
  sidebarCountAttentionPad: {
    default: "var(--sidebar-count-pad)",
    label: "Sidebar attention count padding",
  },
  sidebarCountAttentionRadius: {
    default: "var(--sidebar-count-radius)",
    label: "Sidebar attention count corners",
  },
  // The brand heading the sidebar (`AppShell.Brand`'s header form): the
  // launcher mark's size, the gap after the launcher, and the app name
  // button's inline padding. Defaults = the 24px mark, `2xs` gap and `md`
  // control padding it always had; a theme that wants the name tight to a
  // smaller mark (a 16px glyph, 8px to its name) sets them.
  sidebarBrandMarkSize: { default: "1.5rem", label: "Sidebar brand mark size" },
  // The launcher's own box in the brand header — the TILE the mark sits on:
  // its size and corners (its fill and ink are sidebar-palette's
  // `sidebarBrandTile` / `sidebarBrandTileForeground`). Defaults = the
  // `md` icon button it always was (`--control-height-md` square, the
  // control's corners, no fill), so a theme that sets nothing keeps a ghost
  // button. A mock's 28px accent tile with 8px corners and a 16px glyph is
  // `sidebarBrandTileSize: "28px"`, `sidebarBrandTileRadius: "8px"`,
  // `sidebarBrandMarkSize: "16px"` plus the tile's fill and ink.
  sidebarBrandTileSize: {
    default: "var(--control-height-md)",
    label: "Sidebar brand tile size",
  },
  sidebarBrandTileRadius: {
    default: "var(--radius-control)",
    label: "Sidebar brand tile corners",
  },
  sidebarBrandGap: { default: "var(--space-2xs)", label: "Sidebar brand gap" },
  // The app name beside the launcher: its type, picked (a rung, a weight, a
  // family — never a size). Defaults = the `label` rung, bold, the role's
  // family: the name it always drew. A mock's 16px/700 name is `body` (or
  // whichever rung is 16px in the theme) + `bold`.
  sidebarBrandNameRole: {
    default: "initial",
    label: "Sidebar brand name type role",
    values: PICK_RUNGS,
  },
  sidebarBrandNameEmphasis: {
    default: "bold",
    label: "Sidebar brand name emphasis",
    values: PICK_EMPHASES,
  },
  sidebarBrandNameFamily: {
    default: "role",
    label: "Sidebar brand name family",
    values: PICK_FAMILIES,
  },
  sidebarBrandNamePadX: {
    default: "var(--control-pad-md)",
    label: "Sidebar brand name padding X",
  },
  // The brand header's own box (`h-sidebar-brand` + `p-sidebar-brand`): its
  // height and its padding (a `padding` shorthand), the brand centred in what
  // is left. Defaults = the chrome bar's height and inline inset it always had;
  // a theme that wants the brand as a row hung from the sidebar's top edge
  // gives it a block-start pad inside a shorter box.
  sidebarBrandHeight: {
    default: "var(--chrome-bar-h)",
    label: "Sidebar brand height",
  },
  sidebarBrandPad: {
    default: "0 var(--chrome-pad-x)",
    label: "Sidebar brand padding",
  },
});

export type SidebarMetricsTokenValues = {
  [K in keyof typeof sidebarMetricsGroup.schema]: string;
};

/**
 * The sidebar section heads' type picks (`sidebarHeadingRole` / `Emphasis` /
 * `Family`), one per kind of head, each with the rung it draws while the role
 * is unset — for `rolePickScope` + `rolePickClass` (text web) on the head, in
 * the shape of `DATA_VIEW_PICKS`. No step token: a sidebar head draws the
 * rung it names (it was never a compact-stepping variant).
 *
 * - `section` — a pane section's heading (app-shell `SidebarPaneSection`, on
 *   ui-kit's `SidebarGroupLabel`): `label`.
 * - `group` — a nav group's head (the layout's header node in a sidebar:
 *   reorder's `HeaderBox`): `group`.
 */
const sidebarHeadingPick = (fallback: PickRung): RolePart => ({
  role: tokenVarName("sidebarHeadingRole"),
  emphasis: tokenVarName("sidebarHeadingEmphasis"),
  family: tokenVarName("sidebarHeadingFamily"),
  fallback,
});

export const SIDEBAR_HEADING_PICKS = {
  section: sidebarHeadingPick("label"),
  group: sidebarHeadingPick("group"),
} as const satisfies Record<string, RolePart>;

/**
 * A nav row's count's type pick (`sidebarCountRole` / `Emphasis` / `Family`),
 * for `<Text pick step="base">` in app-shell's nav-count. Unset, it
 * draws `caption` at the control weight (the emphasis token's default,
 * `control`) — `<Text variant="count">`'s look, which never steps down.
 */
export const SIDEBAR_COUNT_PICK = {
  role: tokenVarName("sidebarCountRole"),
  emphasis: tokenVarName("sidebarCountEmphasis"),
  family: tokenVarName("sidebarCountFamily"),
  fallback: "caption",
} as const satisfies RolePart;

/**
 * An `attention` count's type pick: the plain count's family, its own rung
 * and weight (`sidebarCountAttentionRole` / `Emphasis`, unset = the plain
 * count's defaults: `caption` at `control`).
 */
export const SIDEBAR_COUNT_ATTENTION_PICK = {
  ...SIDEBAR_COUNT_PICK,
  role: tokenVarName("sidebarCountAttentionRole"),
  emphasis: tokenVarName("sidebarCountAttentionEmphasis"),
} as const satisfies RolePart;

/**
 * The brand name's type pick (`sidebarBrandNameRole` / `Emphasis` /
 * `Family`), for app-launcher's header form. Unset, it draws the `label`
 * rung, bold.
 */
export const SIDEBAR_BRAND_NAME_PICK = {
  role: tokenVarName("sidebarBrandNameRole"),
  emphasis: tokenVarName("sidebarBrandNameEmphasis"),
  family: tokenVarName("sidebarBrandNameFamily"),
  fallback: "label",
} as const satisfies RolePart;
