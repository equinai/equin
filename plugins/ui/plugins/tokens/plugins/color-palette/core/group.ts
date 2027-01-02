import { defineTokenGroup } from "@plugins/ui/plugins/theme-engine/core";

export const colorPaletteGroup = defineTokenGroup("color-palette", {
  background: {
    default: "oklch(1 0 0)",
    darkDefault: "oklch(0.145 0 0)",
    surface: "panel",
    label: "Background",
  },
  foreground: {
    default: "oklch(0.145 0 0)",
    darkDefault: "oklch(0.82 0 0)",
    label: "Text",
  },
  card: {
    default: "oklch(1 0 0)",
    darkDefault: "oklch(0.205 0 0)",
    surface: "panel",
    label: "Card",
  },
  cardForeground: {
    default: "oklch(0.145 0 0)",
    darkDefault: "oklch(0.82 0 0)",
    label: "Card text",
  },
  popover: {
    default: "oklch(1 0 0)",
    darkDefault: "oklch(0.205 0 0)",
    surface: "panel",
    label: "Popover",
  },
  popoverForeground: {
    default: "oklch(0.145 0 0)",
    darkDefault: "oklch(0.82 0 0)",
    label: "Popover text",
  },
  primary: {
    default: "oklch(0.44 0.09 240)",
    darkDefault: "oklch(0.44 0.09 240)",
    label: "Primary",
  },
  primaryForeground: {
    default: "oklch(0.985 0 0)",
    darkDefault: "oklch(0.985 0 0)",
    label: "On primary",
  },
  secondary: {
    default: "oklch(0.97 0 0)",
    darkDefault: "oklch(0.269 0 0)",
    label: "Secondary",
  },
  secondaryForeground: {
    default: "oklch(0.205 0 0)",
    darkDefault: "oklch(0.82 0 0)",
    label: "On secondary",
  },
  muted: {
    default: "oklch(0.97 0 0)",
    darkDefault: "oklch(0.269 0 0)",
    surface: "well",
    label: "Muted surface",
  },
  mutedForeground: {
    default: "oklch(0.556 0 0)",
    darkDefault: "oklch(0.62 0 0)",
    label: "Muted text",
  },
  // The second, dimmer text tier below `mutedForeground`: hints, placeholders,
  // at-rest glyphs that should recede until pointed at.
  faintForeground: {
    default: "oklch(0.7 0 0)",
    darkDefault: "oklch(0.48 0 0)",
    label: "Faint text",
  },
  accent: {
    default: "oklch(0.97 0 0)",
    darkDefault: "oklch(0.269 0 0)",
    surface: "highlight",
    label: "Accent",
  },
  accentForeground: {
    default: "oklch(0.205 0 0)",
    darkDefault: "oklch(0.82 0 0)",
    label: "On accent",
  },
  destructive: {
    default: "oklch(0.577 0.245 27.325)",
    darkDefault: "oklch(0.704 0.191 22.216)",
    label: "Destructive",
  },
  destructiveForeground: {
    default: "oklch(1 0 0)",
    darkDefault: "oklch(0.985 0 0)",
    label: "Destructive text",
  },
  success: {
    default: "oklch(0.53 0.18 142)",
    darkDefault: "oklch(0.72 0.16 142)",
    label: "Success",
  },
  successForeground: {
    default: "oklch(1 0 0)",
    darkDefault: "oklch(0.145 0 0)",
    label: "Success text",
  },
  warning: {
    default: "oklch(0.72 0.17 60)",
    darkDefault: "oklch(0.78 0.14 60)",
    label: "Warning",
  },
  warningForeground: {
    default: "oklch(0.145 0 0)",
    darkDefault: "oklch(0.145 0 0)",
    label: "Warning text",
  },
  info: {
    default: "oklch(0.54 0.16 232)",
    darkDefault: "oklch(0.72 0.14 232)",
    label: "Info",
  },
  infoForeground: {
    default: "oklch(1 0 0)",
    darkDefault: "oklch(0.985 0 0)",
    label: "Info text",
  },
  border: {
    default: "oklch(0.922 0 0)",
    darkDefault: "oklch(1 0 0 / 10%)",
    label: "Border",
  },
  input: {
    default: "oklch(0.922 0 0)",
    darkDefault: "oklch(1 0 0 / 15%)",
    label: "Input border",
  },
  ring: {
    default: "oklch(0.708 0 0)",
    darkDefault: "oklch(0.556 0 0)",
    label: "Focus ring",
  },
  // Role colours below default to the value (or the mix) the surface always
  // painted, so a theme that leaves them out renders exactly as before; a theme
  // sets one to restyle that role alone.
  //
  // The primary colour used AS TEXT on a surface (a link, a checked menu
  // mark), apart from `primary`, which is a FILL first (every primary button,
  // read with `primaryForeground` on it). One value cannot serve both: a fill
  // dark enough for a near-white label at 4.5:1 is too dark to read at 4.5:1
  // on a dark surface, and a pale fill too light on a light one. So it
  // follows the fill (`var(--primary)`) under a text contrast floor against
  // the theme's surfaces: wherever the fill does not read there, in
  // either scheme, the resolved value is the fill's hue moved in lightness by
  // the least amount that does (the default theme's dark L 0.44 primary reads
  // as a lifted blue). A theme that sets it itself keeps its value.
  primaryText: {
    default: "var(--primary)",
    contrastFloor: {
      role: "text",
    },
    label: "Primary as text",
  },
  // Emphasised text above body text: a conversation pane's title.
  strongForeground: {
    default: "var(--foreground)",
    label: "Strong text",
  },
  // Quiet text between body and muted: a header chip's label, a footer pill's.
  subtleForeground: {
    default: "var(--muted-foreground)",
    label: "Subtle text",
  },
  // A menu's section label (`MENU_LABEL_PAINT`: a dropdown's, a select's, a
  // control panel's heading over a run of rows). Default = the faint text it
  // always was; a theme whose menus head their sections in muted text sets it.
  menuLabelForeground: {
    default: "var(--faint-foreground)",
    label: "Menu section label",
  },
  // A selected row's fill (a tree row, a list view's active row). Default =
  // the hover fill it always shared, so a theme that leaves it out paints
  // hover and selection alike; a theme sets it to separate the two tiers.
  selected: {
    default: "var(--accent)",
    surface: "highlight",
    label: "Selected row",
  },
  // A selected row's text — a `Row`, a tree row, a table row: one tier, so
  // a list and a tree beside it select alike. Default = the accent's own
  // text, which a selected `Row` always wore (it reads brighter than its
  // neighbours where the accent text is brighter than the body text); a
  // theme sets it to tint the selection (a file browser's accent-blue
  // selection, Mail's accent).
  selectedForeground: {
    default: "var(--accent-foreground)",
    label: "Selected row text",
  },
  // A selected tree row's secondary cells (an aligned date / size column).
  // Default = the muted text they always wore; set apart from
  // `selectedForeground` because the two default to different tiers.
  selectedMetaForeground: {
    default: "var(--muted-foreground)",
    label: "Selected row meta text",
  },
  // A tree's indent guides (`TreeModelArgs.guides`): the hairline per
  // ancestor level. Default = the border colour; a theme sets a softer rule.
  treeGuide: {
    default: "var(--border)",
    label: "Tree indent guide",
  },
  // A tree row's text (`TreeRowChrome`, a selected row aside). Default
  // `currentColor`: the ink of what the tree sits in, as it always was; a
  // theme whose tree rows are quieter than the nav rows above them (a
  // sidebar's tag tree in the faint ink) sets it.
  treeRowForeground: {
    default: "currentColor",
    label: "Tree row text",
  },
  // A quiet group head's text (`SectionHeaderRow`'s `group` form, a control
  // panel's group heading). Default = the muted text it always wore.
  groupForeground: {
    default: "var(--muted-foreground)",
    label: "Group heading text",
  },
  // A pane header's title (`PaneChrome`). Default = the header's own ink
  // (`currentColor`: the toolbar foreground it always inherited).
  paneTitleForeground: {
    default: "currentColor",
    label: "Pane title text",
  },
  // A floating panel's edge (popover / dropdown / select content, drawn as
  // the overlay surface's 1px border, inside the box — the panel's whole
  // edge: `shadow-popover` may hold no ring). Default = the 10% foreground
  // line it always drew on light; on dark a firmer 24% hairline, so a submenu
  // drawn over its parent keeps a visible edge.
  popoverBorder: {
    default: "color-mix(in oklab, var(--foreground) 10%, transparent)",
    darkDefault: "color-mix(in oklab, var(--foreground) 24%, transparent)",
    label: "Popover border",
  },
  // A highlighted row's fill INSIDE a floating panel (a menu row under the
  // pointer or arrow keys) — the overlay surface's own hover, the way the
  // sidebar has `sidebarAccent`. Default = the selected-row fill it always
  // shared, so a theme that leaves it out changes nothing; a theme whose
  // popover sits a step above its cards sets it a step above the popover,
  // without moving the selected rows of its lists and trees.
  popoverHover: {
    default: "var(--selected)",
    surface: "highlight",
    label: "Popover row hover",
  },
  // The current row's fill INSIDE a floating panel (a `selected` row in a
  // menu) — the overlay surface's own selected tone, published as
  // `--selected-fill` by the overlay surface the way `popoverHover` is its
  // `--hover-fill`. Default = that hover step: the palette's `selected` tier
  // is calibrated against the canvas, and a theme whose popover IS that tier
  // (Mist) drew every selected row in a menu as no highlight at all. A theme
  // sets it to tell the current row apart from the hovered one.
  popoverSelected: {
    default: "var(--popover-hover)",
    surface: "highlight",
    label: "Popover selected row",
  },
  // The backdrop a modal lays over the page under it (a sheet's, a dialog's).
  // Default = the faint 10% black they always drew; a theme sets a deeper
  // one (the phone action button's sheets dim the page to 60%).
  scrim: {
    default: "oklch(0 0 0 / 0.1)",
    darkDefault: "oklch(0 0 0 / 0.1)",
    label: "Modal backdrop",
  },
  // The backdrop under a phone's bottom sheet (a popover, menu, select or
  // dialog in its sheet form, `sheet-form.tsx`). Its own role, not `scrim`:
  // a sheet covers the screen's foot and the page must read as behind it,
  // where the faint 10% a desktop dialog lays down vanishes on a dark page.
  // Default = the 60% black of the phone action button's sheets.
  sheetScrim: {
    default: "oklch(0 0 0 / 0.6)",
    darkDefault: "oklch(0 0 0 / 0.6)",
    label: "Phone sheet backdrop",
  },
  // A slider's knob (`css/slider`), the halo ring drawn round it and the
  // track's filled part. Defaults = the primary knob and fill with no halo it
  // always wore; a theme sets a text-colour knob in a soft accent ring, or a
  // quiet neutral fill. The rest of the track stays `border`.
  sliderTrackFill: {
    default: "var(--primary)",
    label: "Slider fill",
  },
  sliderKnob: {
    default: "var(--primary)",
    label: "Slider knob",
  },
  sliderKnobRing: {
    default: "transparent",
    label: "Slider knob ring",
  },
  // A meter (`css/meter`): its empty track and its default fill. Defaults =
  // the translucent ink track (a step off any surface) and the accent text
  // colour it always wore; a theme sets a solid track and a fill of its own
  // (Flashcards' known-cards green).
  meterTrack: {
    default: "color-mix(in oklab, var(--foreground) 10%, transparent)",
    label: "Meter track",
  },
  meterFill: {
    default: "var(--primary-text)",
    label: "Meter fill",
  },
  // A segmented control's track (`SegmentedControl variant="track"`,
  // `css/toggle-chip`): the track's fill and hairline, and the selected
  // segment's fill and ring. Defaults = the muted track with the selected
  // segment raised onto the page it always wore; a theme sets an outlined
  // track with the pick on a raised fill.
  segmentTrackFill: { default: "var(--muted)", label: "Segmented track fill" },
  segmentTrackBorder: {
    default: "var(--border)",
    label: "Segmented track border",
  },
  segmentOnFill: {
    default: "var(--background)",
    label: "Selected segment fill",
  },
  segmentOnRing: { default: "var(--border)", label: "Selected segment ring" },
  // An unselected segment's ink at rest (hover brings it to `foreground`).
  segmentOffInk: {
    default: "var(--muted-foreground)",
    label: "Unselected segment ink",
  },
  // A segment's count drawn quiet (density `segmentCount: quiet`): its ink.
  // Default = the segment's own ink, so it reads on a picked chip as on the
  // rest.
  segmentCountInk: { default: "currentColor", label: "Segment count ink" },
  // A switch (`css/switch`): its OFF track, and its knob off and on (the ON
  // track is `primary`). Defaults = the `input` track (at 80% in dark mode),
  // `background` knob and `primary-foreground` on-knob it always wore.
  switchTrack: {
    default: "var(--input)",
    darkDefault: "color-mix(in oklab, var(--input) 80%, transparent)",
    label: "Switch track (off)",
  },
  switchKnob: {
    default: "var(--background)",
    label: "Switch knob (off)",
  },
  switchKnobOn: {
    default: "var(--primary-foreground)",
    label: "Switch knob (on)",
  },
  // A text field's fill (Input, Textarea, SearchInput); its outline is
  // `input`. Default = the fill it always wore.
  field: {
    default: "transparent",
    darkDefault: "color-mix(in oklab, var(--input) 30%, transparent)",
    label: "Field fill",
  },
  // A text field's fill and outline INSIDE a floating panel (a menu's search
  // row, a picker's filter). Default = the canvas field, so a theme that
  // leaves them out changes nothing; a theme whose popover sits a step above
  // its cards sets the fill a step below the popover — a sunken well that
  // reads as the menu's first row, not a separate control.
  popoverField: {
    default: "var(--field)",
    label: "Popover field fill",
  },
  popoverFieldBorder: {
    default: "var(--input)",
    label: "Popover field border",
  },
  // A neutral header chip's fill (a conversation's model chip).
  chip: {
    default: "var(--muted)",
    label: "Chip",
  },
  // The user's message card in a conversation thread.
  messageCard: {
    default: "var(--background)",
    surface: "panel",
    label: "Message card",
  },
  messageCardBorder: {
    default: "color-mix(in oklab, var(--border) 60%, transparent)",
    label: "Message card border",
  },
  // The "solid" fill role: the fill a small saturated status control wears at
  // rest, with light text on it (a filled Reload pill, the bell's badge, a
  // failed build's dot). Kept apart from `info` / `destructive` / `warning` / `success`,
  // which double as TEXT colours — a theme can deepen the fill (the app
  // chrome's navy, oxblood and deep amber) without making every status label
  // on the same surface unreadable. Default = the status colour itself, so a theme that leaves
  // them out paints exactly as before.
  infoSolid: {
    default: "var(--info)",
    label: "Info fill",
  },
  infoSolidForeground: {
    default: "var(--info-foreground)",
    label: "On info fill",
  },
  destructiveSolid: {
    default: "var(--destructive)",
    label: "Destructive fill",
  },
  destructiveSolidForeground: {
    default: "var(--destructive-foreground)",
    label: "On destructive fill",
  },
  warningSolid: {
    default: "var(--warning)",
    label: "Warning fill",
  },
  warningSolidForeground: {
    default: "var(--warning-foreground)",
    label: "On warning fill",
  },
  successSolid: {
    default: "var(--success)",
    label: "Success fill",
  },
  successSolidForeground: {
    default: "var(--success-foreground)",
    label: "On success fill",
  },
  // A collapsible transcript card: a tool call, a thinking block, a hook row.
  threadCard: {
    default: "color-mix(in oklab, var(--muted) 20%, transparent)",
    surface: "well",
    label: "Thread card",
  },
  threadCardBorder: {
    default: "color-mix(in oklab, var(--border) 50%, transparent)",
    label: "Thread card border",
  },
  // The fill of an app's bottom bar (the app-wide row under the sidebar and
  // the panes: Jukebox's player — app-shell's `bottomBarSlot`). Default
  // transparent: the app canvas shows through, as it always did; a theme
  // matching a mock's filled player band sets it (`var(--card)`, a panel
  // colour). Its padding is density `bottomBarPadX` / `bottomBarPadY`.
  bottomBar: {
    default: "transparent",
    label: "App bottom bar fill",
  },
  // A pressed toggle Button (`<Button pressed>` / `<IconButton pressed>`),
  // in its two looks (`pressedLook`, ui-kit Button), each a fill, a text and
  // a hairline that every quiet variant (ghost, outline, frame, dashed,
  // floating) wears while pressed, so a toggle always reads on vs off. On a
  // floating button the fill is a layer over its solid fill. Each text is
  // floored on its fill laid over each surface (`over`), not on the bare
  // surface: a translucent fill moves the ground.
  //
  // `shown` (the default): a panel, a view or a mode is open — the Pages
  // panel, Wrap lines, Match case. Neutral: the `secondary` fill and text, so
  // a toolbar of open panels does not read as "something is on" (decision
  // dec-1797698194-e8gwzx). A theme matching a mock's "on" pill sets them
  // (an outlined pill: `pressed: transparent`, `pressedBorder:
  // var(--primary)`).
  pressed: {
    default: "var(--secondary)",
    label: "Pressed button fill",
  },
  pressedForeground: {
    default: "var(--secondary-foreground)",
    contrastFloor: {
      role: "text",
      over: "--pressed",
    },
    label: "Pressed button text",
  },
  pressedBorder: {
    default: "transparent",
    label: "Pressed button border",
  },
  // `marked`: a state set ON a thing — bookmarked, starred, done, Autoplay
  // on. The app's accent: accent text and glyph over a faint accent tint, the
  // accent-tinted "on" of the Jukebox mock's chips (decision
  // dec-1797619150-dikygf).
  pressedMarked: {
    default: "color-mix(in oklab, var(--primary) 14%, transparent)",
    label: "Marked button fill",
  },
  pressedMarkedForeground: {
    default: "var(--primary-text)",
    contrastFloor: {
      role: "text",
      over: "--pressed-marked",
    },
    label: "Marked button text",
  },
  pressedMarkedBorder: {
    default: "transparent",
    label: "Marked button border",
  },
  // A prompt box's fill (the text editor): transparent in light mode, a faint
  // wash of the input colour in dark mode.
  composer: {
    default: "transparent",
    darkDefault: "color-mix(in oklab, var(--input) 30%, transparent)",
    label: "Composer",
  },
  // An `outline` Button's hairline and fill (the prompt's split template
  // chips, among others).
  outlineBorder: {
    default: "var(--border)",
    darkDefault: "var(--input)",
    label: "Outline control border",
  },
  outlineFill: {
    default: "var(--background)",
    darkDefault: "color-mix(in oklab, var(--input) 30%, transparent)",
    label: "Outline control fill",
  },
  // An `outline` Button's hovered fill and label. Its own token, not `muted`:
  // a theme whose `outlineFill` IS its muted tone (Mist) would otherwise hover
  // to the colour it already wears.
  outlineHover: {
    default: "var(--muted)",
    darkDefault: "color-mix(in oklab, var(--input) 50%, transparent)",
    label: "Outline control hover",
  },
  outlineHoverForeground: {
    default: "var(--foreground)",
    label: "Outline control hover text",
  },
  // A `frame` Button's look (its hairline, its words at rest and its hairline
  // under the pointer or while its popover is open). Defaults = what it always
  // wore: the `border` hairline, the words it inherits (`currentColor`) and the
  // same hairline on hover. A theme drawing a quiet framed button (muted words
  // brought to the ink on hover, the edge with them) sets
  // `var(--muted-foreground)` / `var(--foreground)`. Its hover words are the
  // `foreground`, as always; its edge width is shape `borderFrame`.
  frameBorder: {
    default: "var(--border)",
    label: "Frame control border",
  },
  frameForeground: {
    default: "currentColor",
    label: "Frame control text",
  },
  frameHoverBorder: {
    default: "var(--frame-border)",
    label: "Frame control hover border",
  },
  // The round primary action's fill and glyph (`icon-button`'s
  // `PrimaryActionLook`: a card's Play, a player's transport Play). Default =
  // the accent button's pair; a theme drawing it in the page ink (an inverse
  // disc) sets `var(--foreground)` / `var(--background)`.
  primaryAction: {
    default: "var(--primary)",
    label: "Primary action fill",
  },
  primaryActionForeground: {
    default: "var(--primary-foreground)",
    label: "Primary action glyph",
  },
  // The inline-code chip's hairline (only drawn where a theme gives the chip a
  // border width, `borderCode` in density).
  codeBorder: {
    default: "var(--border)",
    label: "Inline code border",
  },
  // The glyphs and counters of a pane's toolbar strip, and a prompt box's own
  // icon actions (the mic). `currentColor` = the text colour they always
  // inherited.
  toolbarForeground: {
    default: "currentColor",
    label: "Toolbar icons",
  },
  // Selected TEXT: the fill behind a text selection — the browser's own
  // (`::selection`) and an editor-painted one (the page editor's cross-block
  // span, `::highlight(page-text-span)`) alike. ONE token for both, so a
  // native selection and a painted one cannot be told apart where they meet.
  // Clearly blue in both schemes — a selection must read as one at a glance,
  // which a faint primary tint over a dark background did not — and
  // translucent, so a selection over a tinted surface (a callout, a code
  // background) still shows the surface through it.
  textSelection: {
    default: "oklch(0.62 0.16 250 / 0.35)",
    darkDefault: "oklch(0.62 0.16 255 / 0.5)",
    label: "Text selection",
  },
  // Find-in-page matches (`search/find-in-surface`): every match a translucent
  // amber wash, the current one solid amber with dark ink — the convention
  // readers know from every browser's find, and distinct from the blue of a
  // text selection, so a match is never mistaken for selected text.
  findMatch: {
    default: "oklch(0.86 0.15 90 / 0.45)",
    darkDefault: "oklch(0.8 0.14 85 / 0.32)",
    label: "Find match",
  },
  findMatchActive: {
    default: "oklch(0.8 0.17 75)",
    darkDefault: "oklch(0.83 0.15 82)",
    label: "Find match (current)",
  },
  findMatchActiveForeground: {
    // Dark ink on the amber match in both schemes.
    default: "oklch(0.2 0.03 75)",
    darkDefault: "oklch(0.2 0.03 75)",
    label: "Find match (current) text",
  },
});

export type ColorPaletteTokenValues = {
  [K in keyof typeof colorPaletteGroup.schema]: string;
};
