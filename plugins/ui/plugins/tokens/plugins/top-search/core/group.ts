import {
  PICK_EMPHASES,
  PICK_FAMILIES,
  PICK_RUNGS,
  type RolePart,
} from "@plugins/primitives/plugins/css/plugins/text/core";
import { defineTokenGroup } from "@plugins/ui/plugins/theme-engine/core";
import { tokenVarName } from "@plugins/ui/plugins/theme-engine/plugins/token-var-name/core";

/**
 * The look of the app shell's top search strip (app-shell `top-search`): an
 * app's one search, centred at the top of its content in place of the panes'
 * title band, with its results in a panel under the field. The page starts
 * under the strip; once it is scrolled, the strip draws its hairline.
 *
 * The defaults are the design that introduced it (the Jukebox mock,
 * proto-1792801597-cohp0r): a 64px strip, a pill field up to 600px wide, a
 * rounded panel of 46px rows. Every colour is drawn from the palette, so an app
 * that themes its palette recolours the strip with it.
 */
export const topSearchGroup = defineTokenGroup("top-search", {
  // The strip: its height (the content starts under it) and, once the page
  // scrolls under it, its glass fill, blur and hairline.
  // The strip: its height (the page starts under it), its side inset (the
  // field never comes closer to the pane's edges), where its leading control
  // (the sidebar toggle, once the sidebar is closed) stands from the pane's
  // start, and its hairline, drawn once the page under it is scrolled.
  topStripH: { default: "4rem", label: "Strip height" },
  topStripPadX: { default: "var(--document-pad-x)", label: "Strip inset X" },
  topStripLeadInset: { default: "0.125rem", label: "Strip lead inset" },
  topStripRule: {
    default: "var(--border)",
    label: "Strip rule once the page is scrolled",
  },
  // The pill field.
  topSearchMaxW: { default: "37.5rem", label: "Field max width" },
  topSearchH: { default: "2.375rem", label: "Field height" },
  topSearchRadius: { default: "9999px", label: "Field radius" },
  topSearchPadStart: { default: "0.875rem", label: "Field inset start" },
  topSearchPadEnd: { default: "0.5rem", label: "Field inset end" },
  topSearchGap: { default: "0.625rem", label: "Field gap" },
  topSearchIconSize: { default: "1rem", label: "Field icon size" },
  // The field's text (what is typed, and the placeholder): its type, picked
  // as every themed part's is (a rung, a shared weight, a family — never a
  // size). Unset, the rung is `body`, what a field draws at its default
  // density, so a theme that leaves these out keeps the field's type.
  topSearchFieldRole: {
    default: "initial",
    label: "Field type role",
    values: PICK_RUNGS,
  },
  topSearchFieldEmphasis: {
    default: "role",
    label: "Field emphasis",
    values: PICK_EMPHASES,
  },
  topSearchFieldFamily: {
    default: "role",
    label: "Field family",
    values: PICK_FAMILIES,
  },
  topSearchFill: { default: "var(--card)", label: "Field fill" },
  topSearchBorder: { default: "var(--border)", label: "Field border" },
  topSearchHoverBorder: {
    default: "var(--muted-foreground)",
    label: "Field border on hover",
  },
  topSearchInk: {
    default: "var(--muted-foreground)",
    label: "Field icon and placeholder ink",
  },
  topSearchFocusFill: {
    default: "var(--popover)",
    label: "Field fill while open",
  },
  topSearchFocusBorder: {
    default: "color-mix(in srgb, var(--primary) 70%, var(--border))",
    label: "Field border while open",
  },
  topSearchFocusRing: {
    default: "0 0 0 3px color-mix(in srgb, var(--primary) 18%, transparent)",
    label: "Field ring while open (box-shadow)",
  },
  // The results panel under the field.
  topSearchPanelGap: { default: "0.5rem", label: "Panel gap under the field" },
  topSearchPanelPad: { default: "0.5rem", label: "Panel inset" },
  topSearchPanelRadius: { default: "1rem", label: "Panel radius" },
  topSearchPanelFill: { default: "var(--popover)", label: "Panel fill" },
  topSearchPanelBorder: { default: "var(--border)", label: "Panel border" },
  topSearchPanelShadow: {
    default: "0 24px 60px rgb(0 0 0 / 0.56)",
    label: "Panel shadow",
  },
  topSearchPanelMaxH: { default: "40rem", label: "Panel max height" },
  // Its rows.
  topSearchRowMinH: { default: "2.875rem", label: "Row min height" },
  topSearchRowPadX: { default: "0.5rem", label: "Row inset X" },
  topSearchRowPadY: { default: "0.375rem", label: "Row inset Y" },
  topSearchRowGap: { default: "0.75rem", label: "Row gap" },
  topSearchRowRadius: { default: "0.5625rem", label: "Row radius" },
  topSearchRowActive: { default: "var(--accent)", label: "Active row fill" },
  topSearchLeadW: { default: "3.5rem", label: "Row lead width" },
  topSearchEmptyGlyph: {
    default: "var(--muted)",
    label: "No-results glyph fill",
  },
  topSearchMark: {
    default: "color-mix(in srgb, var(--primary) 28%, transparent)",
    label: "Matched text fill",
  },
});

/**
 * The field's type pick (`topSearchFieldRole` / `Emphasis` / `Family`), for
 * `rolePickScope` + `rolePickClass` (text web) on the field. Unset, it draws
 * `body`, the rung a field draws at its default density.
 */
export const TOP_SEARCH_FIELD_PICK = {
  role: tokenVarName("topSearchFieldRole"),
  emphasis: tokenVarName("topSearchFieldEmphasis"),
  family: tokenVarName("topSearchFieldFamily"),
  fallback: "body",
} as const satisfies RolePart;

export type TopSearchTokenValues = {
  [K in keyof typeof topSearchGroup.schema]: string;
};
