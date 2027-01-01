import { both, defineTheme } from "@plugins/ui/plugins/theme-engine/core";
import { chartGroup } from "@plugins/ui/plugins/tokens/plugins/chart/core";
import { colorPaletteGroup } from "@plugins/ui/plugins/tokens/plugins/color-palette/core";
import { dataViewGroup } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import { densityGroup } from "@plugins/ui/plugins/tokens/plugins/density/core";
import { fontFamilyGroup } from "@plugins/ui/plugins/tokens/plugins/font-family/core";
import { heatmapGroup } from "@plugins/ui/plugins/tokens/plugins/heatmap/core";
import { iconsGroup } from "@plugins/ui/plugins/tokens/plugins/icons/core";
import { materialGroup } from "@plugins/ui/plugins/tokens/plugins/material/core";
import { overlayGroup } from "@plugins/ui/plugins/tokens/plugins/overlay/core";
import { shadowGroup } from "@plugins/ui/plugins/tokens/plugins/shadow/core";
import { shapeGroup } from "@plugins/ui/plugins/tokens/plugins/shape/core";
import { sidebarMetricsGroup } from "@plugins/ui/plugins/tokens/plugins/sidebar-metrics/core";
import { sidebarPaletteGroup } from "@plugins/ui/plugins/tokens/plugins/sidebar-palette/core";
import { surfacePartsGroup } from "@plugins/ui/plugins/tokens/plugins/surface-parts/core";
import { topSearchGroup } from "@plugins/ui/plugins/tokens/plugins/top-search/core";
import { typeScaleGroup } from "@plugins/ui/plugins/tokens/plugins/type-scale/core";

/*
 * The Jukebox look: the "Bookmark Jukebox" mockup (`proto-1792801597-cohp0r`),
 * its amber accent, dark and light. Every ink is the mockup's custom property
 * of the same name; every length is measured off its CSS (px / 16).
 */
interface Inks {
  bg: string;
  panel: string;
  raised: string;
  line: string;
  ink: string;
  ink2: string;
  ink3: string;
  hover: string;
  /** The amber as words or a mark on the page. On the light page it reads at
   *  1.9:1, so light leaves it to the resolver, which darkens it until it does. */
  accentInk: string | undefined;
}

const DARK: Inks = {
  bg: "#0e0e10",
  panel: "#16161a",
  raised: "#1e1e24",
  line: "#2a2a31",
  ink: "#ececf1",
  ink2: "#a3a3ad",
  ink3: "#6b6b76",
  hover: "#ffffff0d",
  accentInk: "#f5a524",
};

const LIGHT: Inks = {
  bg: "#f6f5f2",
  panel: "#ffffff",
  raised: "#efeee9",
  line: "#e2e0da",
  ink: "#1b1b1f",
  ink2: "#5b5b66",
  ink3: "#94949e",
  hover: "#0000000a",
  accentInk: undefined,
};

const ACCENT = "#f5a524"; // --accent
const ON_ACCENT = "#111111"; // the ink on every amber fill

/** The accent at `pct`%, over whatever is under it. */
const accent = (pct: number) =>
  `color-mix(in srgb, ${ACCENT} ${pct}%, transparent)`;

/** One record per scheme, from that scheme's inks. */
function schemes<T>(of: (c: Inks) => T): { light: T; dark: T } {
  return { light: of(LIGHT), dark: of(DARK) };
}

/**
 * Three surfaces: the page (`--bg`), a panel on it (`--panel`: the sidebar,
 * the cards, the player, popovers) and a raised box (`--raised`: buttons,
 * fields, empty pictures). Three inks. The palette's `accent` is its hover
 * tone, the mockup's translucent `--hover`; the amber is `primary`.
 */
const colorPalette = colorPaletteGroup.fragment(
  schemes((c) => ({
    background: c.bg,
    foreground: c.ink,
    card: c.panel,
    cardForeground: c.ink,
    popover: c.panel,
    popoverForeground: c.ink,
    primary: ACCENT,
    primaryForeground: ON_ACCENT,
    ...(c.accentInk === undefined
      ? {}
      : { primaryText: c.accentInk, pressedMarkedForeground: c.accentInk }),
    secondary: c.raised,
    secondaryForeground: c.ink,
    muted: c.raised,
    mutedForeground: c.ink2,
    faintForeground: c.ink3,
    accent: c.hover,
    accentForeground: c.ink,
    border: c.line,
    input: c.line,
    ring: ACCENT,
    field: c.raised,
    popoverBorder: c.line,
    popoverHover: c.hover,
    // The queue's song playing (`.song.now`).
    popoverSelected: accent(12),
    popoverField: c.raised,
    popoverFieldBorder: c.line,
    // The current tag, the playing song.
    selected: accent(16),
    selectedForeground: c.ink,
    selectedMetaForeground: c.ink3,
    treeRowForeground: c.ink2,
    groupForeground: c.ink3,
    outlineBorder: c.line,
    outlineFill: c.raised,
    // The mock keeps the raised fill and lightens the hairline on hover. The
    // `frame` button has that hairline but no fill at rest, so these stay
    // `outline` and the fill answers the hover.
    outlineHover: `color-mix(in srgb, ${c.raised} 92%, ${c.ink})`,
    outlineHoverForeground: c.ink,
    // `.right button.on`: the accent as ink and hairline, on the button's fill.
    pressedMarked: c.raised,
    pressedMarkedBorder: ACCENT,
    // `.fab`: the round play over a station's cover.
    primaryAction: ACCENT,
    primaryActionForeground: ON_ACCENT,
    // `.seg`: the list / grid toggle.
    segmentTrackFill: "transparent",
    segmentTrackBorder: c.line,
    segmentOnFill: c.raised,
    segmentOnRing: "transparent",
    segmentOffInk: c.ink3,
    // `.bar`: a bare amber bar, no track.
    meterTrack: "transparent",
    meterFill: ACCENT,
    chip: c.raised,
    bottomBar: c.panel,
    // `.dialog`'s backdrop.
    scrim: "#00000099",
  })),
);

const sidebarPalette = sidebarPaletteGroup.fragment(
  schemes((c) => ({
    sidebar: c.panel,
    sidebarForeground: c.ink2,
    sidebarPrimary: ACCENT,
    sidebarPrimaryForeground: ON_ACCENT,
    sidebarBorder: c.line,
    sidebarAccent: c.hover,
    sidebarAccentForeground: c.ink,
    sidebarActive: accent(16),
    sidebarActiveForeground: c.ink,
    sidebarHeadingForeground: c.ink3,
    sidebarHeadingHover: "transparent",
    sidebarCountForeground: c.ink3,
    // The Inbox's pill, the one count to look at.
    sidebarCountAttention: ACCENT,
    sidebarCountAttentionForeground: ON_ACCENT,
    sidebarBrandTile: ACCENT,
    sidebarBrandTileForeground: ON_ACCENT,
    sidebarToggleForeground: c.ink3,
    sidebarRing: ACCENT,
  })),
);

/** `.brand`, `.node.top`, `.sec`, `.node .n` and `.node .badge`. */
const sidebarMetrics = sidebarMetricsGroup.fragment(
  both({
    sidebarPanelWidth: "16rem",
    sidebarRowHeight: "1.9375rem",
    // `.ico`: a 14px symbol centred in an 18px box, 10px in, 10px to the label.
    sidebarRowPadX: "0.75rem",
    sidebarRowPadEnd: "0.625rem",
    sidebarRowPadY: "0.4375rem",
    sidebarActiveEmphasis: "normal",
    sidebarIconSize: "0.875rem",
    sidebarIconGap: "0.75rem",
    sidebarEndPad: "1rem",
    sidebarHeadingCase: "upper",
    sidebarHeadingTracking: "0.08em",
    // An 11px line, 18px above it and 6px under.
    sidebarHeadingHeight: "2.3125rem",
    sidebarHeadingPad: "1.125rem 0.625rem 0.375rem",
    sidebarSectionPadTop: "0px",
    sidebarHeadingRole: "2xs",
    sidebarHeadingEmphasis: "semibold",
    sidebarCountRole: "2xs",
    sidebarCountEmphasis: "normal",
    sidebarCountAttentionRole: "2xs",
    sidebarCountAttentionEmphasis: "semibold",
    sidebarCountAttentionHeight: "0.9375rem",
    sidebarCountAttentionPad: "1px 7px",
    sidebarBrandMarkSize: "1rem",
    sidebarBrandTileSize: "1.75rem",
    sidebarBrandTileRadius: "0.5rem",
    sidebarBrandGap: "0.625rem",
    sidebarBrandNameRole: "body",
    sidebarBrandNameEmphasis: "bold",
    sidebarBrandNamePadX: "0px",
    // A 28px tile, 18px above it, 14px under and the tree's own 4px.
    sidebarBrandHeight: "4rem",
    sidebarBrandPad: "1.125rem 0.75rem 1.125rem 1.125rem",
  }),
);

/**
 * The page column (`.page`), a panel (`.panel`: 18px, r14), a small card in a
 * grid (`.stat`, `.card`: r12) and the hero's box (`.hero`: 26px, r16; its
 * glow is the hero's own, `jukebox/listen`'s sub-theme).
 */
const surfaceParts = surfacePartsGroup.fragment(
  schemes((c) => ({
    partPageMaxW: "80rem",
    partPagePadX: "1.75rem",
    partPagePadTop: "0.5rem",
    partPagePadBottom: "2.5rem",
    partCardPadX: "1.125rem",
    partCardBodyPadTop: "1.125rem",
    partCardBodyPadBottom: "1.125rem",
    partCardRadius: "0.875rem",
    partCardShadow: "0 0 #0000",
    // A notice on a card (`.ip-ok`, `.ip-warn`): the amber, the rose.
    partCardWashAccent: `color-mix(in srgb, ${ACCENT} 10%, var(--part-card-fill))`,
    partCardWashFailed:
      "color-mix(in srgb, #f43f5e 12%, var(--part-card-fill))",
    partCardCompactPadX: "0.625rem",
    partCardCompactBodyPadTop: "0.625rem",
    partCardCompactBodyPadBottom: "0.625rem",
    partCardCompactRadius: "0.75rem",
    partCardRoomyPadX: "1.625rem",
    partCardRoomyBodyPadTop: "1.625rem",
    partCardRoomyBodyPadBottom: "1.625rem",
    partCardRoomyRadius: "1rem",
    // `.card:hover`: the edge brightens and the card rises.
    partCardHoverBorder: c.ink3,
    partCardHoverLift: "1px",
  })),
);

/** `.gs-field` and its panel: the raised pill, the panel's fill once open. */
const topSearch = topSearchGroup.fragment(
  schemes((c) => ({
    topStripPadX: "1.75rem",
    topStripRule: c.line,
    topSearchFill: c.raised,
    topSearchBorder: c.line,
    topSearchHoverBorder: c.ink3,
    topSearchInk: c.ink3,
    topSearchFocusFill: c.panel,
    topSearchFocusBorder: `color-mix(in srgb, ${ACCENT} 70%, ${c.line})`,
    topSearchPanelFill: c.panel,
    topSearchPanelBorder: c.line,
    topSearchPanelShadow: "0 24px 60px #0009",
    // `.gs-panel h6` and `.gs-row b`.
    topSearchHeadingRole: "2xs",
    topSearchHeadingEmphasis: "semibold",
    topSearchHeadingTracking: "0.08em",
    topSearchTitleEmphasis: "medium",
    topSearchRowActive: c.hover,
    topSearchEmptyGlyph: c.raised,
  })),
);

/** 8px boxes, 7px sidebar rows, 10px shelf pictures; every button a pill (`.btn`). */
const shape = shapeGroup.fragment(
  both({
    radius: "0.5rem",
    radiusCard: "0.75rem",
    radiusControl: "9999px",
    radiusControlSm: "9999px",
    radiusControlXs: "9999px",
    radiusNavRow: "0.4375rem",
    radiusPanelRow: "0.5rem",
    radiusPopover: "0.75rem",
    radiusSegmentTrack: "0.5rem",
    radiusSegment: "0px",
    radiusCover: "0.625rem",
  }),
);

/**
 * Buttons: `.btn` is the `md` control (37px, 16px sides, 8px gap), `.btn.sm`
 * the `xs` one (25px, 10px sides, 12px words), an icon button 28px (`sm`).
 * Song rows: a 72×40.5 still, 5 / 8px padding, 14px gaps. Tag rows: 28px,
 * 14px per level.
 */
const density = densityGroup.fragment(
  both({
    // 14px between cards, 30px between a page's sections.
    "space-lg": "0.875rem",
    "space-2xl": "1.875rem",
    controlHeightMd: "2.3125rem",
    controlPadMd: "0.9375rem",
    controlGapMd: "0.5rem",
    controlHeightXs: "1.5625rem",
    controlPadXs: "0.5625rem",
    primaryActionSize: "2.375rem",
    primaryActionBorder: "0px",
    padRowX: "0.5rem",
    padRowY: "0.3125rem",
    rowGap: "0.875rem",
    padChipX: "0.4375rem",
    padChipY: "0.0625rem",
    coverThumbW: "4.5rem",
    coverThumbH: "2.53125rem",
    treeRowH: "1.75rem",
    treeChevronW: "1rem",
    // `.chev` is ink-3: the muted ink at 60%.
    treeChevronOpacity: "0.6",
    treeIndent: "0.875rem",
    treeRowPadStart: "0.375rem",
    treeRowPadEnd: "0.5rem",
    // 6px to the glyph: the tree row centres it (14px) in a 20px box.
    treeRowGap: "0.1875rem",
    treeIconSize: "0.875rem",
    treeRootGap: "0px",
    // The song lists stand on the page's column (`.page`): 28px in, 1280px
    // at most, from the start edge.
    documentPadX: "1.75rem",
    bottomBarPadX: "1.125rem",
    bottomBarPadY: "0.625rem",
    bottomBarRuleTop: "0px",
    bottomBarRuleBottom: "0px",
    // `.cards`: 180px at least, 16px apart.
    galleryCardMin: "11.25rem",
    galleryGapX: "1rem",
    galleryGapY: "1rem",
    segmentHeight: "1.6875rem",
    segmentPadX: "0.625rem",
    segmentTrackPad: "0px",
    popoverPad: "0.625rem",
    // `.queue`: a list of songs, each a title over its artist.
    popoverWidthDescribed: "22.5rem",
  }),
);

/** The platform's own face. */
const fontFamily = fontFamilyGroup.fragment(
  both({
    fontSans: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
    fontMono: "ui-monospace, SFMono-Regular, Menlo, monospace",
  }),
);

/**
 * 14px throughout on the face's natural line; the page titles 40 (a tag, an
 * artist) and 28px, a card's figure 26, a section's 17, a group's 15, 12px
 * meta and 11px chips and counts. `label` is a sidebar row (400) or, strong, a
 * station (600), and a song's name is `medium` (the lists below, `SongNames`); `group` is the quiet 13px beside a section's title.
 */
const typeScale = typeScaleGroup.fragment(
  both({
    fontSizeBase: "0.875rem",
    lineHeightBase: "1.2",
    letterSpacingEyebrow: "0.1em",
    "font-size-2xs": "0.6875rem",
    "line-height-2xs": "0.8125rem",
    fontSizeDisplay: "2.5rem",
    lineHeightDisplay: "2.9375rem",
    letterSpacingDisplay: "-0.02em",
    fontSizeHeadline: "1.75rem",
    lineHeightHeadline: "2.0625rem",
    letterSpacingHeadline: "-0.02em",
    fontSizeTitle: "1.625rem",
    lineHeightTitle: "1.9375rem",
    fontWeightTitle: "700",
    letterSpacingTitle: "-0.02em",
    fontSizeHeading: "1.0625rem",
    lineHeightHeading: "1.25rem",
    fontWeightHeading: "700",
    letterSpacingHeading: "0em",
    fontSizeSubheading: "0.9375rem",
    lineHeightSubheading: "1.125rem",
    fontWeightSubheading: "700",
    fontSizeBody: "0.875rem",
    lineHeightBody: "1.0625rem",
    fontSizeLabel: "0.875rem",
    lineHeightLabel: "1.0625rem",
    fontWeightLabel: "400",
    fontWeightLabelStrong: "600",
    fontSizeCaption: "0.75rem",
    lineHeightCaption: "0.9375rem",
    fontSizeGroup: "0.8125rem",
    lineHeightGroup: "1rem",
    fontWeightGroup: "400",
    fontSizeControl: "0.875rem",
    lineHeightControl: "1.0625rem",
    fontWeightControlFilled: "600",
    fontSizeTag: "0.6875rem",
    lineHeightTag: "0.8125rem",
    fontWeightTag: "400",
    fontSizeTagCompact: "0.6875rem",
    lineHeightTagCompact: "0.8125rem",
  }),
);

/**
 * `.dv-bar` (a ruled band of labelled 12px pickers, "Group │ Genre", the
 * tally and the list / grid toggle), `.ghead` (a 26px picture, a bold 15px
 * name, its count, the chevron), `.song` (title over artist, outlined 11px
 * tag chips) and `.tile` (a still with 7px to its title, zooming under the
 * pointer).
 */
const dataView = dataViewGroup.fragment(
  schemes((c) => ({
    pickStep: "base",
    toolbarControlForm: "labelled",
    toolbarControlH: "1.6875rem",
    // 14px of gap and this: the 30px from a heading to its toolbar.
    toolbarPadTop: "1rem",
    toolbarPadBottom: "0.75rem",
    toolbarGap: "0.375rem",
    toolbarRuleBottom: "1px",
    toolbarRuleInk: c.line,
    toolbarSpaceBelow: "0px",
    toolbarPickerBorder: c.line,
    toolbarPickerRadius: "0.5rem",
    toolbarPickerLabelFill: c.raised,
    toolbarPickerLabelInk: c.ink3,
    toolbarPickerValueFill: c.panel,
    toolbarPickerValueInk: c.ink,
    toolbarPickerPadX: "0.5rem",
    pillPadX: "0px",
    pillPadY: "0px",
    pillGap: "0.375rem",
    tallyInk: c.ink3,
    groupLabelRole: "subheading",
    groupLabelInk: c.ink,
    groupCountRole: "caption",
    groupCountEmphasis: "normal",
    groupCountInk: c.ink3,
    groupHeaderGap: "0.625rem",
    groupHeaderPadTop: "0.875rem",
    groupHeaderPadBottom: "0.5rem",
    groupHeaderPadX: "0.5rem",
    groupGap: "0.375rem",
    groupChevronSize: "1rem",
    groupChevronReveal: "always",
    groupChipSize: "1.625rem",
    groupChipRadius: "9999px",
    listTitleRole: "label",
    listTitleEmphasis: "medium",
    listSubtitleRole: "caption",
    listSubtitleEmphasis: "normal",
    listSlotGap: "0.875rem",
    listTimeInk: c.ink3,
    rowTermForm: "chip",
    rowTermRole: "tag",
    rowTermChipBorder: c.line,
    rowTermChipRadius: "0.375rem",
    rowTermChipPadX: "0.4375rem",
    rowTermChipInk: c.ink2,
    rowTermChipDot: "hide",
    galleryBodyPadY: "0.25rem",
    cardMetaPadTop: "0.4375rem",
    cardTitleRole: "label",
    cardTitleEmphasis: "medium",
    // `.tile .t`: up to two lines.
    cardTitleLines: "2",
    cardSubtitleRole: "caption",
    cardSubtitleEmphasis: "normal",
    cardSubtitleGap: "2px",
    cardSubtitleInk: c.ink3,
    coverFill: c.raised,
    // `.ph`: a faint note on the raised tone.
    coverIconFill: c.raised,
    coverIconInk: c.ink3,
    coverRing: "transparent",
    coverAspect: "16 / 9",
    coverLift: "0px",
    coverZoom: "1.04",
  })),
);

const shadow = shadowGroup.fragment(
  both({
    "shadow-cover": "0 0 #0000",
    "shadow-cover-hover": "0 0 #0000",
    // `.fab`
    "shadow-primary-action": "0 4px 14px #0006",
    // `.queue`
    "shadow-popover": "0 20px 50px #0008",
    "shadow-segment-on": "0 0 #0000",
  }),
);

/** `.queue`, `.info-pop`, `.dialog`: solid panels, nothing showing through. */
const material = materialGroup.fragment(
  schemes((c) => ({ popoverFill: c.panel, popoverBackdrop: "none" })),
);

/** `.tip` (the page's ink as the fill, its ground as the words) and `.gs kbd`. */
const overlay = overlayGroup.fragment(
  schemes((c) => ({
    tooltipFill: c.ink,
    tooltipForeground: c.bg,
    tooltipBorder: "transparent",
    tooltipRadius: "0.5rem",
    tooltipPadX: "0.625rem",
    tooltipPadY: "0.375rem",
    tooltipShadow: "0 0 #0000",
    tooltipArrowSize: "0px",
    tooltipOffset: "10px",
    kbdFill: "transparent",
    kbdBorder: c.line,
    kbdForeground: c.ink3,
    kbdRadius: "5px",
    kbdHeight: "17px",
    kbdPadX: "6px",
    kbdEmphasis: "normal",
  })),
);

/** `.heat`: 22px cells, r3, 2px apart, amber on the raised tone; `.legend` 10px
 *  under it. */
const heatmap = heatmapGroup.fragment(
  schemes((c) => ({
    heatCellH: "1.375rem",
    heatCellRadius: "0.1875rem",
    heatCellGap: "0.125rem",
    heatEmpty: c.raised,
    heatLegendGap: "0.625rem",
    heatLabelW: "9.375rem",
  })),
);

/** The heatmap's amber. On the light page the accent reads at 1.9:1: there it
 *  is the same hue, darkened to the 3:1 a chart's mark needs. */
const chart = chartGroup.fragment({
  light: { "chart-1": "#c27f02" },
  dark: { "chart-1": ACCENT },
});

/**
 * The app's own icons, drawn after the mockup's symbols: the `jukebox` family
 * (`jukeboxIcons`, jukebox/icons), which falls back to each symbol's Lucide
 * counterpart for the names it does not draw.
 */
const icons = iconsGroup.fragment(
  both({
    iconFamily: "jukebox",
    // `.node.on`: a selected row changes its ink and its ground, never its icon.
    iconActiveFill: "outline",
  }),
);

export const jukeboxTheme = defineTheme({
  id: "jukebox",
  label: "Jukebox",
  fragments: [
    colorPalette,
    sidebarPalette,
    sidebarMetrics,
    surfaceParts,
    topSearch,
    shape,
    density,
    fontFamily,
    typeScale,
    dataView,
    shadow,
    material,
    overlay,
    heatmap,
    chart,
    icons,
  ],
});
