import { both, defineTheme } from "@plugins/ui/plugins/theme-engine/core";
import { colorPaletteGroup } from "@plugins/ui/plugins/tokens/plugins/color-palette/core";
import { dataViewGroup } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import { densityGroup } from "@plugins/ui/plugins/tokens/plugins/density/core";
import { fontFamilyGroup } from "@plugins/ui/plugins/tokens/plugins/font-family/core";
import { iconsGroup } from "@plugins/ui/plugins/tokens/plugins/icons/core";
import { materialGroup } from "@plugins/ui/plugins/tokens/plugins/material/core";
import { overlayGroup } from "@plugins/ui/plugins/tokens/plugins/overlay/core";
import { shadowGroup } from "@plugins/ui/plugins/tokens/plugins/shadow/core";
import { shapeGroup } from "@plugins/ui/plugins/tokens/plugins/shape/core";
import { surfacePartsGroup } from "@plugins/ui/plugins/tokens/plugins/surface-parts/core";
import { typeScaleGroup } from "@plugins/ui/plugins/tokens/plugins/type-scale/core";

/*
 * The Flashcards look: the approved prototype (proto-1796941087-qzib19). Each
 * constant is the mockup's custom property of the same name — `:root` for the
 * light side, `:root[data-theme="dark"]` for the dark one. The app is dark by
 * default (`colorMode: "dark"` in its `defineApp`); the light side is kept for
 * a user who switches the app to light.
 */

/** The mockup's default `--accent` (persimmon), the same in both schemes. */
const ACCENT = "#e4572e";

const LIGHT = {
  bg: "#f4f1ea", // --bg
  surface: "#fffdf8", // --surface
  sunk: "#ece8de", // --sunk
  ink: "#1c1a17", // --ink
  muted: "#6f6a60", // --muted
  line: "#e2dccf", // --line
  good: "#1f8a5b", // --good
  bad: "#c8372d", // --bad
  far: "#5b6ee1", // --far
  meh: "#b7791f", // --meh
  fill: "#3fa58a", // --fill
  shadow: "0 1px 2px rgba(40,30,10,.05), 0 8px 28px rgba(40,30,10,.07)", // --shadow
  // The accent as TEXT: the persimmon darkened to the least lightness that
  // reads 4.5:1 on the page (the mockup's #e4572e is 3.27:1 there).
  accentText: "oklch(0.557 0.184 36.5)",
};

const DARK = {
  bg: "#131210", // --bg
  surface: "#1d1b17", // --surface
  sunk: "#25231e", // --sunk
  ink: "#f1ede3", // --ink
  muted: "#a39d8f", // --muted
  line: "#34312a", // --line
  good: "#4cc38a", // --good
  bad: "#f0685c", // --bad
  far: "#8f9dff", // --far
  meh: "#e9b949", // --meh
  fill: "#3fa58a", // --fill
  shadow: "0 1px 2px rgba(0,0,0,.3), 0 10px 30px rgba(0,0,0,.35)", // --shadow
  accentText: ACCENT, // reads on the dark page as the mockup draws it
};

/**
 * Surfaces and text, per scheme. `primary` is the mockup's filled button
 * (`.btn.primary`: the accent, white text); `accent` is the palette's hover
 * tone, the mockup's `--sunk` (`.icon-btn:hover`). `success` is
 * `--good` (a right answer), `destructive` `--bad` (a miss), `warning` `--meh`
 * (a shaky answer), `info` `--far` (the "not soon" answer). `meterFill` is `--fill` (a known card's share
 * of a bar) on a `--sunk` track (`meterTrack`).
 */
function palette(c: typeof LIGHT) {
  return {
    background: c.bg,
    foreground: c.ink,
    card: c.surface,
    cardForeground: c.ink,
    popover: c.surface,
    popoverForeground: c.ink,
    primary: ACCENT,
    primaryForeground: "#ffffff",
    primaryText: c.accentText,
    secondary: c.sunk,
    secondaryForeground: c.ink,
    muted: c.sunk,
    mutedForeground: c.muted,
    faintForeground: c.muted,
    accent: c.sunk,
    accentForeground: c.ink,
    destructive: c.bad,
    destructiveForeground: "#ffffff",
    success: c.good,
    successForeground: "#ffffff",
    warning: c.meh,
    warningForeground: "#1c1a17",
    info: c.far,
    infoForeground: "#ffffff",
    border: c.line,
    input: c.line,
    ring: c.muted,
    meterFill: c.fill,
    meterTrack: c.sunk,
    // A menu's hairline (`.menu`: 1px `--line`).
    popoverBorder: c.line,
    // A pane header's icon buttons (`.icon-btn`: Back) rest in the muted ink.
    toolbarForeground: c.muted,
    // The Rows / Gallery toggle (`.seg`): a sunk track with no outline, the
    // pick on the surface, lifted by a shadow rather than a ring.
    segmentTrackFill: c.sunk,
    segmentTrackBorder: "transparent",
    segmentOnFill: c.surface,
    segmentOnRing: "transparent",
    // A chip's count (`.chip small`): the chip's own ink at 70%.
    segmentCountInk: "color-mix(in srgb, currentColor 70%, transparent)",
  };
}

const colorPalette = colorPaletteGroup.fragment({
  light: palette(LIGHT),
  dark: palette(DARK),
});

/**
 * The mockup's text is the system UI face (`body`), its display face — deck
 * names, a card's English side, the finish title — Fraunces (`--display`),
 * which the Google Fonts loader serves from its catalog. Its italic (a
 * card's latin word, `.f-word`) is the browser's slanted roman in the mockup
 * too: the mockup's sheet loads no italic either. Antialiased, as the
 * mockup's `body`.
 */
const fontFamily = fontFamilyGroup.fragment(
  both({
    fontSans: 'system-ui, -apple-system, "Segoe UI", sans-serif',
    fontSerif: 'Fraunces, Georgia, "Times New Roman", serif',
    fontSmoothing: "antialiased",
    fontOpticalAxis: "variable",
  }),
);

/**
 * The mockup's `body` line (`line-height: 1.45`): the line every element
 * inherits when no role sets its own, so a Flashcards rule sizing plain text
 * gets the mock's line without restating it. A role (a `Button`'s control
 * words, a `ToggleChip`'s tag) keeps its own line height.
 */
const typeScale = typeScaleGroup.fragment(
  both({
    lineHeightBase: "1.45",
    // The mock writes in two weights, 400 and 600: a chip's and a button's
    // words are semibold (`.chip`, `.btn`), plain words regular.
    fontWeightControl: "var(--font-weight-semibold)",
    fontWeightTag: "var(--font-weight-semibold)",
    fontWeightLabel: "var(--font-weight-normal)",
  }),
);

/**
 * The home column (`.home`): at most 620px wide with its 20px insets
 * (border-box), 64px under.
 */
const surfaceParts = surfacePartsGroup.fragment(
  both({
    // The decks start where the mock's do, 74px down (its 40px header row,
    // `.top`, then the column's 34px top inset): that less the pane header.
    partPagePadTop: "calc(4.63rem - var(--chrome-pane-h))",
    partPageMaxW: "38.75rem",
    partPagePadX: "1.25rem",
    partPagePadBottom: "4rem",
  }),
);

/**
 * The brand row (`.top`) is the standard pane header, top left on the pane
 * edge like every app's (the user's pick over a brand row on the page
 * column): its title at the mock's 18px semibold (the heading rung), with no
 * rule under it.
 */
const density = densityGroup.fragment(
  both({
    chromePaneTitleRole: "heading",
    chromePaneTitleEmphasis: "semibold",
    chromePaneRule: "0px",
    // The decks are one ungrouped DataView section: no band above its rows
    // (the mock's list starts at the column's top inset).
    sectionBodyPadTop: "0px",
    // A chip (`.chip`): 34px tall — 6px above and below its 13px words
    // (18.85px line, the 1.5px border inside the 34).
    padChipY: "0.375rem",
    padChipX: "0.75rem",
    // A card's row in All cards (`.cr`): 18px in from the panel's edges, a
    // 16px gap between its fields.
    padRowX: "1.125rem",
    rowGap: "1rem",
    // All cards' gallery (`.gal`): tiles at least 140px wide, 10px apart.
    galleryCardMin: "8.75rem",
    galleryGapX: "0.625rem",
    galleryGapY: "0.625rem",
    // A chip's count (`.chip small`): quiet words, no pill.
    segmentCount: "quiet",
    // The layout toggle's track (`.seg`): no line around it, its segments
    // 3px in.
    segmentTrackEdge: "0px",
    segmentTrackPad: "3px",
    // The mock's small button (`.btn.sm`: a deck's History / All cards) is
    // the 36px `lg` control (the default height), 14px in, its glyph 8px
    // from its words.
    controlPadLg: "0.875rem",
    controlGapLg: "0.5rem",
  }),
);

/**
 * Corners: a raised card (a deck, a gallery card, the rows' panel —
 * `.deck`, `.gt`, `.rows`) at 16px, a menu (`.menu`) at 14px.
 */
const shape = shapeGroup.fragment(
  both({
    radiusCard: "1rem",
    radiusCover: "1rem",
    radiusPopover: "0.875rem",
  }),
);

/**
 * All cards' DataView (`.cards`): the toolbar band (`.cards-head`: 14px
 * above, 12px under, 12px between its lines), the search field (`.find`: a
 * 38px surface well with a 1px line at 12px corners, its words at 14px), the
 * controls in the muted ink (the layout toggle, `.seg`, is coloured by the
 * palette's segment tokens), a picked Memory chip (`.chip.on`: the ink
 * filled, the page's colour on it), the headers — a part of the deck
 * (`.par-h`: Fraunces 18px semibold, in the ink), a section under it
 * (`.grp-h`: 13px semibold muted, 4px in, no block padding) — and a card's
 * words (`.cr i`, `.gt i`: the word in Fraunces 16px medium; `.gt .en`: its
 * English 13px muted).
 * Picks are measured off the mock, so literal: never stepped down.
 */
const dataView = dataViewGroup.fragment(
  both({
    pickStep: "base",
    toolbarPadTop: "0.875rem",
    toolbarPadBottom: "0.75rem",
    toolbarGap: "0.75rem",
    toolbarControlH: "2.125rem",
    toolbarControlInk: "var(--muted-foreground)",
    searchRole: "body",
    searchEmphasis: "normal",
    searchFamily: "sans",
    searchHeight: "2.375rem",
    searchRadius: "0.75rem",
    // 240px, and the first in the row to give way (`.find`: flex 0 100 240px,
    // 110px at least), so the title and the card count stay whole.
    searchYield: "first",
    searchWidth: "15rem",
    searchWidthMin: "110px",
    searchBorder: "var(--border)",
    searchFill: "var(--card)",
    searchPlaceholderInk: "var(--muted-foreground)",
    searchIconInk: "var(--muted-foreground)",
    // The glyph (`FIND`: 15px).
    searchIconSize: "0.9375rem",
    // The toolbar runs on the cards' reading column (`.cards-head` inside
    // `.cards`): its count, search, chips and view controls share the
    // cards' edges. The panel triggers drawn as glyphs (below) leave the
    // card count room on the 680px column.
    toolbarSpan: "column",
    // A filter chip's box (`.chip`: 34px tall, 12px in, a 1.5px line).
    quickFilterChipHeight: "2.125rem",
    quickFilterChipPadX: "0.75rem",
    quickFilterChipEdge: "1.5px",
    groupLabelRole: "heading",
    groupLabelEmphasis: "semibold",
    groupLabelFamily: "serif",
    groupLabelInk: "var(--foreground)",
    subgroupLabelRole: "label",
    subgroupLabelEmphasis: "semibold",
    subgroupLabelFamily: "sans",
    subgroupLabelInk: "var(--muted-foreground)",
    quickFilterActiveFill: "var(--foreground)",
    quickFilterActiveInk: "var(--background)",
    quickFilterActiveBorder: "var(--foreground)",
    groupCountRole: "caption",
    groupCountEmphasis: "normal",
    groupHeaderPadTop: "0px",
    groupHeaderPadBottom: "0px",
    groupHeaderPadX: "0.25rem",
    listTitleRole: "subheading",
    listTitleEmphasis: "medium",
    listTitleFamily: "serif",
    // A row's English after its word (`.cr .en`: 14.5px muted — the body
    // rung's 14px here — set apart by the row's own 16px gap, no middot).
    listSubtitleRole: "body",
    listSubtitleEmphasis: "normal",
    listSubtitleLead: "gap",
    cardTitleRole: "subheading",
    cardTitleEmphasis: "medium",
    cardTitleFamily: "serif",
    // A tile's English under its word (`.gt .en`: 13px muted, wrapping).
    cardSubtitleRole: "label",
    cardSubtitleEmphasis: "normal",
    cardSubtitleLines: "3",
    cardTokenRole: "label",
    cardTokenEmphasis: "normal",
    cardTokenInk: "var(--muted-foreground)",
    // A tile's mark (`.gt .sp`: the deck's glyph at 46px, regular weight) —
    // the display rung (48px), not bold.
    cardMarkRole: "display",
    cardMarkEmphasis: "normal",
    // The toolbar's panel triggers (Properties, Filter, Sort, View
    // settings) are glyphs, their names in the tooltip — the user's call
    // over the mock's labelled Fields chip (task-1797871403-psb5wc).
    toolbarControlForm: "icon",
    // An open card (`.cd`, rows and gallery: 10 / 18 / 20 / 18px, its
    // summary `.gx .cr` 18px in) on the spacing steps nearest the mock's
    // placeholders — the user's D44 (dec-1797812371-r0cew3), never pixels.
    detailPadTop: "var(--space-smd)",
    detailPadX: "var(--space-lg)",
    detailPadBottom: "var(--space-lg)",
    cardOpenSummaryPadX: "var(--space-lg)",
    // A gallery card's frame is the surface on its shadow, no hairline
    // (`.gt`).
    coverFill: "var(--card)",
    coverRing: "transparent",
  }),
);

/** The layout toggle's picked segment, lifted (`.seg button.on`). */
const SEGMENT_ON_SHADOW = "0 1px 3px rgba(0,0,0,.12)";

/**
 * A raised surface (a deck, a card, a gallery card's frame, a menu) wears
 * the mockup's `--shadow`; the layout toggle's pick its own small lift.
 */
const shadow = shadowGroup.fragment({
  light: {
    "shadow-lg": LIGHT.shadow,
    "shadow-cover": LIGHT.shadow,
    "shadow-popover": LIGHT.shadow,
    "shadow-segment-on": SEGMENT_ON_SHADOW,
  },
  dark: {
    "shadow-lg": DARK.shadow,
    "shadow-cover": DARK.shadow,
    "shadow-popover": DARK.shadow,
    "shadow-segment-on": SEGMENT_ON_SHADOW,
  },
});

/** The mock's key hint in the search field (`.find kbd`): the field's muted ink at
 *  45%. The tokens reach every key hint of the app; the search field's `/` is
 *  the only one drawn today (the mock draws them all this way, at 45–50%). */
const KEY_INK = "color-mix(in srgb, var(--muted-foreground) 45%, transparent)";

/**
 * A menu's entry (`.menu`: `fadein .15s`, up 6px, no scaling) and the search
 * field's `/` key (`kbd`: 10px semibold mono in a 1px outline of its own ink,
 * no fill, 4px corners, 2px / 5px in). Every floating panel enters this way,
 * the History dialog too. The mock's tooltips are the browser's own (`title`),
 * so the tooltip's box and words keep the defaults.
 */
const overlay = overlayGroup.fragment(
  both({
    overlayEnterDuration: "150ms",
    overlayEnterEasing: "ease",
    overlayEnterTranslate: "0 6px",
    overlayEnterScale: "1",
    kbdFill: "transparent",
    kbdBorder: KEY_INK,
    kbdForeground: KEY_INK,
    kbdRadius: "4px",
    kbdHeight: "1rem",
    kbdPadX: "0.3125rem",
    kbdRole: "3xs",
    kbdEmphasis: "semibold",
  }),
);

/** A menu is the solid surface (`.menu`: `--surface`), nothing showing
 *  through: the group's defaults, measured on the mock. Floating chrome is
 *  left unset, the mock draws none. */
const material = materialGroup.fragment(
  both({
    popoverFill: "var(--popover)",
    popoverBackdrop: "none",
  }),
);

/**
 * Line icons as the mockup draws them (2.2 stroke, round caps): the app's own
 * family (`flashcardsIcons`, flashcards/icons), which falls back to each
 * symbol's Lucide counterpart for the names it does not draw.
 */
const icons = iconsGroup.fragment(both({ iconFamily: "flashcards" }));

/**
 * The Flashcards app's own theme. Selected for the app in
 * `config/ui/theme-engine/@app/flashcards/theme.jsonc`. A group it does not
 * mention paints that group's schema defaults.
 */
export const flashcardsTheme = defineTheme({
  id: "flashcards",
  label: "Flashcards",
  fragments: [
    colorPalette,
    dataView,
    density,
    fontFamily,
    icons,
    material,
    overlay,
    shadow,
    shape,
    surfaceParts,
    typeScale,
  ],
});
