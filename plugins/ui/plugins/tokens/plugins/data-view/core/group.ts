import {
  PICK_EMPHASES,
  PICK_FAMILIES,
  PICK_RUNGS,
  PICK_STEPS,
  type PickRung,
  type RolePart,
} from "@plugins/primitives/plugins/css/plugins/text/core";
import { defineTokenGroup } from "@plugins/ui/plugins/theme-engine/core";
import { tokenVarName } from "@plugins/ui/plugins/theme-engine/plugins/token-var-name/core";

/**
 * Each picked part and its fallback rung (= its default role, today's). A
 * part's three tokens (`<part>Role` / `Emphasis` / `Family`, enumerated over
 * the closed `PICK_*` vocabulary — type-scale rule 6b) are written out in the
 * schema below: the token-usage reader needs every key literally.
 */
const PICKED_PARTS = {
  viewChip: "caption",
  viewChipCount: "caption",
  search: "caption",
  create: "control",
  cardTitle: "label",
  cardSubtitle: "caption",
  cardToken: "caption",
  cardTokenNumeric: "code",
  cardMark: "display",
  groupLabel: "group",
  groupCount: "group",
  columnHeader: "caption",
  titleCell: "caption",
  titleCellSubtitle: "caption",
  cell: "caption",
  cellNumeric: "caption",
  listTitle: "label",
  listSubtitle: "caption",
  toolbarPicker: "caption",
  tally: "caption",
} as const satisfies Record<string, PickRung>;

export type DataViewPickedPart = keyof typeof PICKED_PARTS;

/**
 * How a DataView looks, part by part: the type each part picks, its inks, and
 * the metrics of the toolbar, the gallery card and its cover, the group
 * headers, and the soft table presentation.
 *
 * **Every default is the modern DataView look** (a flat toolbar strip, soft
 * neutral view chips, caption group headers, sentence-case faint column
 * captions, hover-revealed affordances), so a theme that says nothing about
 * the group gets it; a theme that wants the earlier, heavier chrome (boxed
 * pills, accent chips, UPPERCASE headers, a sort arrow on every column, ruled
 * group headers) restores it by setting the values back — and an app theme
 * that wants a different DataView altogether (Sonata, Prototypes) sets its
 * own. A default of `initial` is UNSET: the consumer's own fallback applies
 * (`var(--x, <fallback>)`).
 *
 * Type is picked, never sized: a part's `…Role` names a rung of the closed
 * ladder (or 2xs / 3xs), `…Emphasis` a shared weight (`parent` = the weight of
 * the control the words sit in), `…Family` sans / mono — the type-scale group
 * still owns every metric, and `--font-scale` still scales them.
 */
export const dataViewGroup = defineTokenGroup("data-view", {
  // Whether every pick steps down to its rung's compact form inside a compact
  // (`xs`) region, as the variant it replaced did (`ambient`), or draws the
  // rung it names (`base`) — a theme whose picks are measured off a mockup.
  pickStep: {
    default: "ambient",
    label: "Type picks in compact regions",
    values: PICK_STEPS,
  },
  // ── Type picks ─────────────────────────────────────────────────────────
  // A view chip's name: the chip's caption size at the chip's (`font-tag`)
  // weight.
  viewChipRole: {
    default: "caption",
    label: "View chip type role",
    values: PICK_RUNGS,
  },
  viewChipEmphasis: {
    default: "parent",
    label: "View chip emphasis",
    values: PICK_EMPHASES,
  },
  // The active chip's weight; unset (`initial`), the chip's `viewChipEmphasis`
  // (`DATA_VIEW_ACTIVE_CHIP_PICK`).
  viewChipActiveEmphasis: {
    default: "initial",
    label: "Active view chip emphasis",
    values: PICK_EMPHASES,
  },
  viewChipFamily: {
    default: "role",
    label: "View chip family",
    values: PICK_FAMILIES,
  },
  // A view chip's count after its name: the chip's caption, regular weight.
  viewChipCountRole: {
    default: "caption",
    label: "View chip count type role",
    values: PICK_RUNGS,
  },
  viewChipCountEmphasis: {
    default: "normal",
    label: "View chip count emphasis",
    values: PICK_EMPHASES,
  },
  viewChipCountFamily: {
    default: "role",
    label: "View chip count family",
    values: PICK_FAMILIES,
  },
  // The toolbar search field's text (a `sm` field: caption).
  searchRole: {
    default: "caption",
    label: "Search type role",
    values: PICK_RUNGS,
  },
  searchEmphasis: {
    default: "role",
    label: "Search emphasis",
    values: PICK_EMPHASES,
  },
  searchFamily: {
    default: "role",
    label: "Search family",
    values: PICK_FAMILIES,
  },
  // The create button's label (a `Button`: the control role).
  createRole: {
    default: "control",
    label: "Create type role",
    values: PICK_RUNGS,
  },
  createEmphasis: {
    default: "role",
    label: "Create emphasis",
    values: PICK_EMPHASES,
  },
  createFamily: {
    default: "role",
    label: "Create family",
    values: PICK_FAMILIES,
  },
  // The gallery card's three lines (`CardMeta`).
  cardTitleRole: {
    default: "label",
    label: "Card title type role",
    values: PICK_RUNGS,
  },
  cardTitleEmphasis: {
    default: "role",
    label: "Card title emphasis",
    values: PICK_EMPHASES,
  },
  cardTitleFamily: {
    default: "role",
    label: "Card title family",
    values: PICK_FAMILIES,
  },
  // A tile card's mark (`card: "tile"`): the leading field drawn large on
  // top of the tile.
  cardMarkRole: {
    default: "display",
    label: "Card mark type role",
    values: PICK_RUNGS,
  },
  cardMarkEmphasis: {
    default: "role",
    label: "Card mark emphasis",
    values: PICK_EMPHASES,
  },
  cardMarkFamily: {
    default: "role",
    label: "Card mark family",
    values: PICK_FAMILIES,
  },
  cardSubtitleRole: {
    default: "caption",
    label: "Card subtitle type role",
    values: PICK_RUNGS,
  },
  cardSubtitleEmphasis: {
    default: "role",
    label: "Card subtitle emphasis",
    values: PICK_EMPHASES,
  },
  cardSubtitleFamily: {
    default: "role",
    label: "Card subtitle family",
    values: PICK_FAMILIES,
  },
  cardTokenRole: {
    default: "caption",
    label: "Card token type role",
    values: PICK_RUNGS,
  },
  cardTokenEmphasis: {
    default: "role",
    label: "Card token emphasis",
    values: PICK_EMPHASES,
  },
  cardTokenFamily: {
    default: "role",
    label: "Card token family",
    values: PICK_FAMILIES,
  },
  cardTokenNumericRole: {
    default: "code",
    label: "Card numeric token type role",
    values: PICK_RUNGS,
  },
  cardTokenNumericEmphasis: {
    default: "role",
    label: "Card numeric token emphasis",
    values: PICK_EMPHASES,
  },
  cardTokenNumericFamily: {
    default: "role",
    label: "Card numeric token family",
    values: PICK_FAMILIES,
  },
  // A standard group header's label and its count.
  groupLabelRole: {
    default: "group",
    label: "Group label type role",
    values: PICK_RUNGS,
  },
  groupLabelEmphasis: {
    default: "role",
    label: "Group label emphasis",
    values: PICK_EMPHASES,
  },
  groupLabelFamily: {
    default: "role",
    label: "Group label family",
    values: PICK_FAMILIES,
  },
  // A nested sub-group's label (depth 1 or more,
  // `DATA_VIEW_SUBGROUP_LABEL_PICK`): its rung and family unset (`initial`)
  // — the group label's; its weight medium, the step down it always drew
  // whatever the group label's weight.
  subgroupLabelRole: {
    default: "initial",
    label: "Sub-group label type role",
    values: PICK_RUNGS,
  },
  subgroupLabelEmphasis: {
    default: "medium",
    label: "Sub-group label emphasis",
    values: PICK_EMPHASES,
  },
  subgroupLabelFamily: {
    default: "initial",
    label: "Sub-group label family",
    values: PICK_FAMILIES,
  },
  groupCountRole: {
    default: "group",
    label: "Group count type role",
    values: PICK_RUNGS,
  },
  groupCountEmphasis: {
    default: "role",
    label: "Group count emphasis",
    values: PICK_EMPHASES,
  },
  groupCountFamily: {
    default: "role",
    label: "Group count family",
    values: PICK_FAMILIES,
  },
  // The table's column labels (the caption role, at a medium weight).
  columnHeaderRole: {
    default: "caption",
    label: "Column header type role",
    values: PICK_RUNGS,
  },
  columnHeaderEmphasis: {
    default: "medium",
    label: "Column header emphasis",
    values: PICK_EMPHASES,
  },
  columnHeaderFamily: {
    default: "role",
    label: "Column header family",
    values: PICK_FAMILIES,
  },
  // A table's title cell (two lines under `titleCell: "stacked"`) and its
  // other cells (the grid row's caption).
  titleCellRole: {
    default: "caption",
    label: "Title cell type role",
    values: PICK_RUNGS,
  },
  titleCellEmphasis: {
    default: "role",
    label: "Title cell emphasis",
    values: PICK_EMPHASES,
  },
  titleCellFamily: {
    default: "role",
    label: "Title cell family",
    values: PICK_FAMILIES,
  },
  titleCellSubtitleRole: {
    default: "caption",
    label: "Title cell subtitle type role",
    values: PICK_RUNGS,
  },
  titleCellSubtitleEmphasis: {
    default: "role",
    label: "Title cell subtitle emphasis",
    values: PICK_EMPHASES,
  },
  titleCellSubtitleFamily: {
    default: "role",
    label: "Title cell subtitle family",
    values: PICK_FAMILIES,
  },
  cellRole: {
    default: "caption",
    label: "Cell type role",
    values: PICK_RUNGS,
  },
  cellEmphasis: {
    default: "role",
    label: "Cell emphasis",
    values: PICK_EMPHASES,
  },
  cellFamily: {
    default: "role",
    label: "Cell family",
    values: PICK_FAMILIES,
  },
  // A soft row's cell whose value is a number (mono figures in a theme that
  // wants them), as a card's numeric token is to its text token. Default =
  // the cell's own pick.
  cellNumericRole: {
    default: "caption",
    label: "Numeric cell type role",
    values: PICK_RUNGS,
  },
  cellNumericEmphasis: {
    default: "role",
    label: "Numeric cell emphasis",
    values: PICK_EMPHASES,
  },
  cellNumericFamily: {
    default: "role",
    label: "Numeric cell family",
    values: PICK_FAMILIES,
  },
  // A list row's title (the list view's title field, on one line or over
  // its subtitle lines): the label it always was.
  listTitleRole: {
    default: "label",
    label: "List title type role",
    values: PICK_RUNGS,
  },
  listTitleEmphasis: {
    default: "role",
    label: "List title emphasis",
    values: PICK_EMPHASES,
  },
  listTitleFamily: {
    default: "role",
    label: "List title family",
    values: PICK_FAMILIES,
  },
  // A list row's subtitle run (the `line2` fields: after the title on one
  // line, or each line under it in the stacked shape): the caption it always
  // was.
  listSubtitleRole: {
    default: "caption",
    label: "List subtitle type role",
    values: PICK_RUNGS,
  },
  listSubtitleEmphasis: {
    default: "role",
    label: "List subtitle emphasis",
    values: PICK_EMPHASES,
  },
  listSubtitleFamily: {
    default: "role",
    label: "List subtitle family",
    values: PICK_FAMILIES,
  },
  // A labelled toolbar picker's words (`toolbarControlForm: labelled`): caption.
  toolbarPickerRole: {
    default: "caption",
    label: "Toolbar picker type role",
    values: PICK_RUNGS,
  },
  toolbarPickerEmphasis: {
    default: "role",
    label: "Toolbar picker emphasis",
    values: PICK_EMPHASES,
  },
  toolbarPickerFamily: {
    default: "role",
    label: "Toolbar picker family",
    values: PICK_FAMILIES,
  },
  // The toolbar's tally (`DataViewProps.tally`): caption.
  tallyRole: {
    default: "caption",
    label: "Tally type role",
    values: PICK_RUNGS,
  },
  tallyEmphasis: {
    default: "role",
    label: "Tally emphasis",
    values: PICK_EMPHASES,
  },
  tallyFamily: {
    default: "role",
    label: "Tally family",
    values: PICK_FAMILIES,
  },

  // ── Inks ───────────────────────────────────────────────────────────────
  cardSubtitleInk: {
    default: "var(--muted-foreground)",
    label: "Card subtitle ink",
  },
  cardTokenInk: { default: "var(--muted-foreground)", label: "Card token ink" },
  // A card's excerpt (the `excerpt` slot: a note, a description) and the rule
  // down its start edge that sets it apart from the card's own lines.
  cardExcerptInk: {
    default: "var(--muted-foreground)",
    label: "Card excerpt ink",
  },
  cardExcerptRule: { default: "var(--border)", label: "Card excerpt rule" },
  // A poster card's caption, written on its cover over the scrim: the title's
  // ink and the subtitle's.
  cardOnCoverInk: {
    default: "#ffffff",
    // On the cover's scrim, not the page: the same in both schemes.
    darkDefault: "#ffffff",
    label: "Card caption ink",
  },
  cardOnCoverSubtleInk: {
    default: "rgb(255 255 255 / 0.86)",
    darkDefault: "rgb(255 255 255 / 0.86)",
    label: "Card caption subtitle ink",
  },
  cardTokenIconInk: {
    default: "var(--muted-foreground)",
    label: "Card token icon ink",
  },
  // A group header's label (muted: the header reads as a caption).
  groupLabelInk: {
    default: "var(--muted-foreground)",
    label: "Group label ink",
  },
  // A nested sub-group's label: unset (`initial`), the group label's ink.
  subgroupLabelInk: { default: "initial", label: "Sub-group label ink" },
  // A soft row's cells (default: the row's own ink, inherited).
  cellInk: { default: "currentColor", label: "Cell ink" },
  groupCountInk: {
    default: "var(--faint-foreground)",
    label: "Group count ink",
  },
  columnHeaderInk: {
    default: "var(--faint-foreground)",
    label: "Column header ink",
  },
  // The sorted column's label stands out from the faint others.
  columnHeaderSortedInk: {
    default: "var(--foreground)",
    label: "Sorted column header ink",
  },
  // The active view chip: a soft neutral fill, the foreground ink, no ring
  // (the old look: `var(--accent)` / `var(--accent-foreground)`).
  viewChipActiveFill: {
    default: "color-mix(in oklab, var(--foreground) 7%, transparent)",
    label: "Active view fill",
  },
  viewChipActiveInk: {
    default: "var(--foreground)",
    label: "Active view ink",
  },
  viewChipActiveRing: { default: "transparent", label: "Active view ring" },
  // A segmented quick filter's picked chip (`quick-filter-chips`): its fill,
  // ink and border. Unset (`initial`): the solid chip's own primary fill,
  // resolved at the chip — so a sub-theme that sets only `primary` reaches
  // it, which a `var(--primary)` default here (another group) would not.
  quickFilterActiveFill: {
    default: "initial",
    label: "Picked quick filter fill",
  },
  quickFilterActiveInk: {
    default: "initial",
    label: "Picked quick filter ink",
  },
  quickFilterActiveBorder: {
    default: "initial",
    label: "Picked quick filter border",
  },
  // A quick filter chip's box, picked or not: its height, inline padding and
  // edge (the border's width). Unset (`initial`), the chip's own control
  // size (`control-*`, `px-control-*`, 1px) — a theme drawing a mock's
  // filter chips sets them (`quick-filter-chips`, applied behind a style
  // query, so an unset one changes nothing).
  quickFilterChipHeight: {
    default: "initial",
    label: "Quick filter chip height",
  },
  quickFilterChipPadX: {
    default: "initial",
    label: "Quick filter chip padding",
  },
  quickFilterChipEdge: {
    default: "initial",
    label: "Quick filter chip edge",
  },
  // An inactive view chip's inset ring (none) — an outlined chip, as a
  // strip of source pills.
  viewChipRing: { default: "transparent", label: "Inactive view ring" },
  // A chip's count: faint on an inactive chip; on the active one the active
  // ink's own tier (unset: the same faint ink).
  viewChipCountInk: {
    default: "var(--faint-foreground)",
    label: "View chip count ink",
  },
  viewChipActiveCountInk: {
    default: "initial",
    label: "Active view chip count ink",
  },
  // The rule before the add-view button and before Create (`bg-border`).
  pillDividerInk: { default: "var(--border)", label: "Pill divider ink" },
  // The toolbar's search well (the `filled` field: `bg-muted`, the theme
  // radius, a faint 14px glyph, its text after `pl-xl`).
  searchFill: { default: "var(--muted)", label: "Search fill" },
  // The well's hairline (none: `transparent`, the `filled` field's own; a
  // mock's bordered search sets its line colour), the typed words' ink
  // (unset: the text colour the field inherits) and the placeholder's.
  searchBorder: { default: "transparent", label: "Search border" },
  searchInk: { default: "initial", label: "Search text ink" },
  searchPlaceholderInk: {
    default: "var(--faint-foreground)",
    label: "Search placeholder ink",
  },
  searchIconInk: {
    default: "var(--faint-foreground)",
    label: "Search icon ink",
  },
  // The cover's hairline, drawn over the picture (`ring-border/60`).
  coverRing: {
    default: "color-mix(in oklab, var(--border) 60%, transparent)",
    label: "Cover ring",
  },

  // ── Toolbar (`PillsToolbar`) ───────────────────────────────────────────
  // Whether a toolbar pill draws its own surface (`float`: fill, border,
  // shadow, blur, padding — the old boxed look) or sits flat on the band
  // (`flat`). An overlay pill (the floating toolbar) keeps its glass either way.
  toolbarPillSurface: {
    default: "flat",
    label: "Toolbar pill surface",
    values: ["flat", "float"] as const,
  },
  // How wide the in-flow band's rows run on a surface with a reading column
  // (`DataViewProps.measure` / `viewOptions[type].measure`): across the
  // whole surface (`pane`, the default) or centred on that column with the
  // rows under it (`column`: a mock whose toolbar sits over its list). No
  // column (no measure, or a layout without one): the whole surface either
  // way. An arrangement of its own (Mail's) centres itself.
  toolbarSpan: {
    default: "pane",
    label: "Toolbar span",
    values: ["pane", "column"] as const,
  },
  // The row's block padding (`py-sm`) and the gap between its pills
  // (`gap-sm`); the room under the band (the fade tail's runway).
  toolbarPadY: { default: "var(--space-sm)", label: "Toolbar block padding" },
  toolbarGap: { default: "var(--space-sm)", label: "Toolbar gap" },
  // Its top and bottom block padding apart, for a band whose room above
  // differs from the room below (a header that already leaves its own
  // space); unset = `toolbarPadY` each.
  toolbarPadTop: { default: "initial", label: "Toolbar padding top" },
  toolbarPadBottom: { default: "initial", label: "Toolbar padding bottom" },
  // A rule under the band (a mock's sticky bar with a `--line` hairline under
  // it): its width (none by default) and its ink. Drawn on the pinned band
  // itself, across the surface's edge, so it stays under the bar as it sticks.
  toolbarRuleBottom: { default: "0px", label: "Toolbar rule (bottom)" },
  toolbarRuleInk: { default: "var(--border)", label: "Toolbar rule ink" },
  toolbarSpaceBelow: {
    default: "calc(var(--sticky-fade-tail) - var(--space-sm))",
    label: "Space below toolbar",
  },
  // The height of the toolbar's `sm` controls (view chips, icon triggers,
  // search, Create) — the toolbar re-states `--control-height-sm` from it, so
  // a theme sizes its toolbar pills without resizing every `sm` control of
  // the app. Unset = the density's own `sm`. On touch it is at least the
  // density's `sm` (36px), whatever a theme set: a finger's control.
  toolbarControlH: {
    default: "var(--control-height-sm)",
    touchMin: "var(--control-height-sm)",
    label: "Toolbar control height",
  },
  // The glyph of the toolbar's icon controls (Filter, Sort, View settings,
  // the add-view +) — the toolbar re-states `--control-icon-sm` from it, as
  // it does the height — and the controls' ink at rest (unset: the band's
  // own text colour; they lift to the foreground on hover either way).
  toolbarControlIcon: {
    default: "var(--control-icon-sm)",
    label: "Toolbar control icon size",
  },
  toolbarControlInk: { default: "currentColor", label: "Toolbar control ink" },
  // How a toolbar control's trigger draws (Filter, Sort, a promoted setting:
  // "Group by"): its glyph alone, the name in its tooltip (`icon`), or a
  // labelled picker — the control's name in a label cell, then what it is set
  // to ("Group by │ Genre"), in one outlined box (`labelled`). One form at
  // every width: the compact fold draws its own rows either way. An action
  // control (Expand all) and an inline promoted setting keep their own form.
  toolbarControlForm: {
    default: "icon",
    label: "Toolbar control form",
    values: ["icon", "labelled"] as const,
  },
  // The labelled picker's box: its outline and corners, the label cell's fill
  // and ink, the value cell's fill and ink.
  toolbarPickerBorder: {
    default: "var(--border)",
    label: "Toolbar picker border",
  },
  toolbarPickerRadius: {
    default: "var(--radius)",
    label: "Toolbar picker radius",
  },
  toolbarPickerLabelFill: {
    default: "var(--muted)",
    label: "Toolbar picker label fill",
  },
  toolbarPickerLabelInk: {
    default: "var(--muted-foreground)",
    label: "Toolbar picker label ink",
  },
  toolbarPickerValueFill: {
    default: "transparent",
    label: "Toolbar picker value fill",
  },
  toolbarPickerValueInk: {
    default: "currentColor",
    label: "Toolbar picker value ink",
  },
  // The labelled picker's glyph and chevron: the control's own glyph before
  // its words (`shown`; `hidden` by default — the words alone), the chevron
  // after them (`shown` by default; `hidden`: a mock's chip that opens a menu
  // with no ▾), and its cells' inline padding (unset: `sm`, the value cell
  // `sm` / `xs`).
  toolbarPickerGlyph: {
    default: "hidden",
    label: "Toolbar picker glyph",
    values: ["hidden", "shown"] as const,
  },
  toolbarPickerChevron: {
    default: "shown",
    label: "Toolbar picker chevron",
    values: ["shown", "hidden"] as const,
  },
  toolbarPickerPadX: {
    default: "initial",
    label: "Toolbar picker padding",
  },
  // The widest the value cell grows ("Status is Done, Priority is High +2")
  // before it ellipsizes, so a long summary never widens the bar. Read as a
  // var.
  toolbarPickerValueMax: {
    default: "12rem",
    label: "Toolbar picker value max width",
  },
  // The tally a surface asks for (`DataViewProps.tally`: "3,515 songs · 17
  // groups"): its ink.
  tallyInk: { default: "var(--faint-foreground)", label: "Tally ink" },
  // A pill's padding (`p-2xs`) and the gap between its items (`gap-2xs`).
  pillPadX: { default: "var(--space-2xs)", label: "Pill inline padding" },
  pillPadY: { default: "var(--space-2xs)", label: "Pill block padding" },
  // On touch: wide enough that neighbouring items' 44px hit areas do not
  // overlap (`--hit-min` less the toolbar control's height), as ui-kit's
  // `gap-controls-*` — a narrower gap leaves each icon trigger ~38px wide.
  pillGap: {
    default: "var(--space-2xs)",
    touchMin:
      "max(var(--space-2xs), calc(var(--hit-min) - var(--toolbar-control-h)))",
    label: "Pill gap",
  },
  // The divider before Create (`h-5 px-2xs`).
  pillDividerH: { default: "1.25rem", label: "Pill divider height" },
  pillDividerPadX: {
    default: "var(--space-2xs)",
    label: "Pill divider padding",
  },
  // The search field's lane (`w-48`); on a narrow band, unset = today's.
  searchWidth: { default: "12rem", label: "Search width" },
  // A promoted setting drawn inline in the bar as a slider (masonry's
  // thumbnail size): its track's width (`w-24`).
  toolbarSliderWidth: { default: "6rem", label: "Toolbar slider width" },
  searchWidthNarrow: { default: "initial", label: "Search width (narrow)" },
  // Whether the search lane gives way first when the toolbar's row runs
  // short. `never` (the default): a fixed lane (`searchWidth`, and the narrow
  // stages' lanes), so the title and the views give way, as always. `first`:
  // the lane starts at `searchWidth` and shrinks, ahead of everything else
  // in the row, down to `searchWidthMin` — a mock's `.find { flex: 0 100
  // 240px; min-width: 110px }`. It follows the row's own width, so it holds
  // on a row capped to the reading column (`toolbarSpan: column`), whose
  // width the band's narrow stages do not read. In-flow rows only.
  searchYield: {
    default: "never",
    label: "Search yields first",
    values: ["never", "first"] as const,
  },
  searchWidthMin: { default: "8rem", label: "Search width (least)" },
  searchRadius: { default: "var(--radius)", label: "Search radius" },
  // The well's height; unset = the toolbar's control height
  // (`toolbarControlH`), as every other toolbar control.
  searchHeight: { default: "initial", label: "Search height" },
  searchIconSize: {
    default: "calc(var(--spacing) * 3.5)",
    label: "Search icon size",
  },
  searchTextStart: { default: "var(--space-xl)", label: "Search text start" },
  // A labelled Create button's inline padding; unset = the button's own.
  createPadStart: { default: "initial", label: "Create padding start" },
  createPadEnd: { default: "initial", label: "Create padding end" },
  createRadius: { default: "initial", label: "Create radius" },
  // Both sides on a narrow band whose theme drops the words
  // (`narrowCreateLabel: hide`); unset = `createPadStart`. On touch the
  // icon-only button is at least square at the toolbar's height (its 1px
  // border each side included): a theme's desktop padding, sized for a
  // shorter control, would leave it narrower than tall and its hit area over
  // its neighbour's.
  createPadNarrow: {
    default: "initial",
    touchMin:
      "calc((var(--toolbar-control-h) - var(--control-icon-sm)) / 2 - 1px)",
    label: "Create padding (narrow)",
  },

  // ── View chip policy ───────────────────────────────────────────────────
  viewChipIcon: {
    default: "always",
    label: "View chip icon",
    values: ["always", "never"] as const,
  },
  viewChipLabel: {
    default: "always",
    label: "View chip label",
    values: ["always", "active"] as const,
  },
  // The active chip's inline padding; unset = the chip's own.
  viewChipActivePadStart: {
    default: "initial",
    label: "Active view padding start",
  },
  viewChipActivePadEnd: {
    default: "initial",
    label: "Active view padding end",
  },
  // A chip's glyph (`icon-auto`: 1.15em of the chip's text) and the gap
  // between glyph and name (the `md` chip's `gap-control-sm`).
  viewChipIconSize: { default: "1.15em", label: "View chip icon size" },
  viewChipGap: { default: "var(--control-gap-sm)", label: "View chip gap" },
  // The `md` chip's corners (a soft 7px; the old look: `calc(infinity *
  // 1px)`, fully round) and the add-view button's (unset = the icon button's
  // own).
  viewChipRadius: { default: "0.4375rem", label: "View chip radius" },
  viewAddRadius: { default: "initial", label: "Add-view radius" },
  // The add-view button's hairline (the button's own 1px border: none by
  // default — transparent) and its style (`dashed`: an outlined "add" slot,
  // a strip of source pills), and its glyph's ink (faint, brightening on
  // hover).
  viewAddRing: { default: "transparent", label: "Add-view ring" },
  viewAddRingStyle: {
    default: "solid",
    label: "Add-view ring style",
    values: ["solid", "dashed"] as const,
  },
  viewAddInk: { default: "var(--faint-foreground)", label: "Add-view ink" },
  // The switcher's gaps: between two chips, and around the add-view rule and
  // button (`gap-xs` both).
  viewChipSpacing: { default: "var(--space-xs)", label: "View chip spacing" },
  viewSwitcherGap: { default: "var(--space-xs)", label: "View switcher gap" },
  // A separator between the view chips and the add-view button.
  viewAddSeparator: {
    default: "hide",
    label: "Add-view separator",
    values: ["show", "hide"] as const,
  },
  // Whether the add-view button shows at rest (`always`) or only while the
  // views lane — the chips and the free room after them, up to the tools —
  // is hovered, or the button holds focus or its menu (`hover`; it stays
  // tabbable).
  viewAddReveal: {
    default: "hover",
    label: "Add-view reveal",
    values: ["always", "hover"] as const,
  },
  // Whether the search well carries its trailing `/` key hint.
  searchShortcutHint: {
    default: "show",
    label: "Search shortcut hint",
    values: ["show", "hide"] as const,
  },
  // Whether a narrow band keeps the create button's label.
  narrowCreateLabel: {
    default: "show",
    label: "Create label (narrow)",
    values: ["show", "hide"] as const,
  },

  // ── An open record (a list row's `detail`, a gallery card opened in place) ──
  // The inset of the detail under the open row or card, each side apart, and
  // the open card's summary line's inline inset. Unset: each view's own (a
  // list row's detail `0 sm sm`, a card frame's and an open card's `md` all
  // round). A theme sets them to ramp steps (`var(--space-lg)`), never pixels.
  detailPadTop: { default: "initial", label: "Open detail padding top" },
  detailPadX: { default: "initial", label: "Open detail padding X" },
  detailPadBottom: { default: "initial", label: "Open detail padding bottom" },
  cardOpenSummaryPadX: {
    default: "initial",
    label: "Open card summary padding X",
  },

  // ── Gallery card (`CardMeta`, `DataCard`) ──────────────────────────────
  // Between the cover and the text (`gap-sm`).
  // A section's grid band's block padding (`py-sm`).
  galleryBodyPadY: {
    default: "var(--space-sm)",
    label: "Gallery band block padding",
  },
  cardMetaPadTop: { default: "var(--space-sm)", label: "Card text offset" },
  // The text's inline inset from the cover's edges (none: flush with it).
  cardMetaPadX: { default: "0px", label: "Card text side inset" },
  // Each line's box (one line of its own type) and the gaps between them.
  cardTitleLine: { default: "1lh", label: "Card title line box" },
  cardSubtitleLine: { default: "1lh", label: "Card subtitle line box" },
  cardTokensLine: { default: "1lh", label: "Card tokens line box" },
  cardSubtitleGap: { default: "0px", label: "Card subtitle gap" },
  cardTokensGap: { default: "0px", label: "Card tokens gap" },
  // How many lines the title may take. At 1 it is cut on one line; above, it
  // wraps and is clamped there, on its role's own line height, and its box is
  // as tall as the lines it takes (`cardTitleLine` is not read).
  // A title edited in place keeps its one line.
  cardTitleLines: { default: "1", label: "Card title lines" },
  // How many lines the subtitle may take (clamped, fixed height).
  cardSubtitleLines: { default: "1", label: "Card subtitle lines" },
  // Between two tokens (`gap-md`), and a token's icon (`size-3.5`, which
  // scales with the shape group's base `--spacing`, so the default does too).
  // How many lines a card's excerpt may take before it is cut (it wraps, and
  // takes only the lines it needs), and the room above it.
  cardExcerptLines: { default: "3", label: "Card excerpt lines" },
  cardExcerptGap: { default: "var(--space-xs)", label: "Card excerpt gap" },
  cardTokenGap: { default: "var(--space-md)", label: "Card token gap" },
  cardTokenIconSize: {
    default: "calc(var(--spacing) * 3.5)",
    label: "Card token icon size",
  },
  // Between a token's icon and its value (`gap-2xs`).
  cardTokenIconGap: {
    default: "var(--space-2xs)",
    label: "Card token icon gap",
  },

  // ── Cover (`CoverFrame`) ───────────────────────────────────────────────
  // Whether a card with no cover and no leading field draws a monogram tile
  // (`show`) or the blank frame (`hide`).
  coverMonogram: {
    default: "show",
    label: "Cover monogram",
    values: ["show", "hide"] as const,
  },
  // The gallery card's picture: its width over its height.
  coverAspect: { default: "16 / 10", label: "Cover aspect ratio" },
  // How far it rises on the card's hover (`-translate-y-0.5`, on the base
  // `--spacing` like the class it replaced), how much it
  // zooms and what filter it takes then.
  coverLift: {
    default: "calc(var(--spacing) * 0.5)",
    label: "Cover hover lift",
  },
  coverZoom: { default: "1", label: "Cover hover zoom" },
  // A poster card's scrim: the shade rising from the cover's foot that its
  // caption is written on.
  coverScrim: {
    default:
      "linear-gradient(to top, rgb(0 0 0 / 0.64), rgb(0 0 0 / 0.28) 55%, transparent)",
    label: "Cover caption scrim",
  },
  // The frame's own fill behind its picture (`bg-muted`), and its hairline
  // on the card's hover (default: the resting one).
  coverFill: { default: "var(--muted)", label: "Cover fill" },
  // The tile of a record without a picture (an `icon` cover): its fill, over
  // the frame's own, and its glyph. Unset (`initial`), the accent's tint and
  // ink, read at the tile.
  coverIconFill: { default: "initial", label: "Cover icon fill" },
  coverIconInk: { default: "initial", label: "Cover icon ink" },
  coverRingHover: { default: "var(--cover-ring)", label: "Cover ring (hover)" },
  coverHoverFilter: { default: "none", label: "Cover hover filter" },
  // The primary action over the cover: its size (unset = the action's own)
  // and its inset (`Pin offset="sm"`); the action chips' inset.
  coverPrimarySize: { default: "initial", label: "Cover primary size" },
  // Its button's fill, ink and shadow; unset = what the action draws itself.
  coverPrimaryFill: { default: "initial", label: "Cover primary fill" },
  coverPrimaryInk: { default: "initial", label: "Cover primary ink" },
  coverPrimaryShadow: { default: "initial", label: "Cover primary shadow" },
  coverPrimaryInset: {
    default: "var(--space-sm)",
    label: "Cover primary inset",
  },
  coverChipInset: { default: "var(--space-sm)", label: "Cover chip inset" },

  // ── Group headers (`DataViewGroupHeader`, `GroupedSections`) ───────────
  // How a group header draws: the label and count as a caption (`caption`),
  // followed by a hairline to the row's end (`rule`), or the label in a soft
  // pill (`pill`).
  groupHeaderStyle: {
    default: "caption",
    label: "Group header style",
    values: ["caption", "rule", "pill"] as const,
  },
  // Whether a group header shows how many rows its section holds beside its
  // label (`shown`) or the label alone (`hidden` — a mail list, where a tally
  // per day is noise).
  groupCount: {
    default: "shown",
    label: "Group count",
    values: ["shown", "hidden"] as const,
  },
  // The `pill` style's fill and inline padding.
  groupPillFill: {
    default: "color-mix(in oklab, var(--foreground) 7%, transparent)",
    label: "Group pill fill",
  },
  groupPillPadX: { default: "var(--space-sm)", label: "Group pill padding" },
  // The header row's gap (the row's `gap-row`, default the `sm` step) and block padding (`p-row`), the room
  // under it, the room between two groups, its chevron (`icon-auto`).
  groupHeaderGap: { default: "var(--space-sm)", label: "Group header gap" },
  groupHeaderPadY: {
    default: "var(--pad-row-y)",
    label: "Group header block padding",
  },
  // Its inline padding: the row's own (`p-row`), so the label lands on a
  // list row's text column; 0 puts it on the band's text edge, over a gallery's card edge.
  // Its top and bottom block padding apart (a mock's header with more room
  // above than under it); unset = `groupHeaderPadY` each.
  groupHeaderPadTop: { default: "initial", label: "Group header padding top" },
  groupHeaderPadBottom: {
    default: "initial",
    label: "Group header padding bottom",
  },
  groupHeaderPadX: {
    default: "var(--pad-row-x)",
    label: "Group header inline padding",
  },
  // The whole header row's fill and corners: none by default (the header is a
  // caption on the surface). A theme that sets them draws each group's header
  // as a heading BAND, the width of the row.
  groupHeaderFill: { default: "transparent", label: "Group header fill" },
  groupHeaderRadius: {
    default: "calc(var(--radius) * 0.8)",
    label: "Group header radius",
  },
  groupHeaderSpaceBelow: {
    default: "0px",
    label: "Space below group header",
  },
  groupGap: { default: "0px", label: "Group gap" },
  groupChevronSize: { default: "1.15em", label: "Group chevron size" },
  // Whether an open group's chevron shows at rest (`always`, faint, brightening
  // while its header is hovered or focused) or only while its header is
  // hovered or focused (`hover`; a shut group's always shows).
  groupChevronReveal: {
    default: "hover",
    label: "Group chevron reveal",
    values: ["always", "hover"] as const,
  },
  // The rule's own room on either side, beyond the header's gap (none).
  groupRuleStart: { default: "0px", label: "Group rule start margin" },
  groupRuleEnd: { default: "0px", label: "Group rule end margin" },
  // The identity chip before the label (drawn only for a section with an
  // icon — no surface has one today).
  groupChipSize: { default: "1.5rem", label: "Group chip size" },
  groupChipRadius: {
    default: "calc(var(--radius) * 0.8)",
    label: "Group chip radius",
  },
  groupChipFill: {
    default: "color-mix(in oklab, currentColor 14%, transparent)",
    label: "Group chip fill",
  },
  groupChipIconSize: { default: "0.875rem", label: "Group chip icon size" },

  // ── Soft table (the `soft` presentation) ──
  softRowH: { default: "3rem", label: "Soft row height" },
  softRowPad: { default: "var(--space-sm)", label: "Soft row padding" },
  // The row's end-side padding (default: the same as every other side).
  softRowPadEnd: {
    default: "var(--soft-row-pad)",
    label: "Soft row padding end",
  },
  softRowRadius: {
    default: "calc(var(--radius) * 0.8)",
    label: "Soft row radius",
  },
  // The room ahead of a row's first cell, in a table whose group headers sit
  // in the margin of their first row (an icon) instead of on a line.
  softGroupMargin: { default: "2rem", label: "Soft group margin" },
  softColGap: { default: "var(--space-md)", label: "Soft column gap" },
  softRowHoverFill: {
    default: "color-mix(in oklab, var(--accent) 50%, transparent)",
    label: "Soft row hover fill",
  },
  softRowSelectedFill: {
    default: "var(--accent)",
    label: "Soft row selected fill",
  },
  // The hairline between rows: its ink, opacity and where it starts.
  softRuleInk: { default: "var(--border)", label: "Soft rule ink" },
  softRuleOpacity: { default: "0.6", label: "Soft rule opacity" },
  softRuleStart: { default: "0px", label: "Soft rule start" },
  // How far short of the row's end edge the hairline stops.
  softRuleEnd: { default: "0px", label: "Soft rule end inset" },
  softHeaderH: { default: "1.75rem", label: "Soft header height" },
  softHeaderSpaceBelow: {
    default: "var(--space-xs)",
    label: "Space below soft header",
  },
  // An optional frame around the table (none by default).
  softFrameFill: { default: "transparent", label: "Soft frame fill" },
  softFrameBorder: { default: "transparent", label: "Soft frame border" },
  softFrameBorderWidth: { default: "1px", label: "Soft frame border width" },
  softFrameShadow: { default: "none", label: "Soft frame shadow" },
  softFrameRadius: { default: "0px", label: "Soft frame radius" },
  softFramePad: { default: "0px", label: "Soft frame padding" },
  // What the frame does to what shows through it (none: no filter).
  softFrameBackdrop: { default: "none", label: "Soft frame backdrop filter" },
  // Between a stacked title cell's title and its subtitle line.
  titleCellLineGap: { default: "0px", label: "Title cell line gap" },
  // The cover thumbnail column (default = the list's cover thumb).
  softThumbW: { default: "var(--cover-thumb-w)", label: "Soft thumb width" },
  softThumbH: { default: "var(--cover-thumb-h)", label: "Soft thumb height" },
  softThumbRadius: {
    default: "calc(var(--radius) * 0.8)",
    label: "Soft thumb radius",
  },
  softThumbNarrowW: { default: "initial", label: "Soft thumb width (narrow)" },
  // The column labels' case and tracking (sentence case, untracked; the old
  // look: `upper` / `0.05em`).
  columnHeaderCase: {
    default: "none",
    label: "Column header case",
    values: ["upper", "none"] as const,
  },
  columnHeaderTracking: {
    default: "0em",
    label: "Column header tracking",
  },
  // Whether an unsorted column shows its sort arrow: always, never
  // (`sorted`: only the sorted column's), or on the header's hover (`hover`).
  sortIcon: {
    default: "hover",
    label: "Sort icon",
    values: ["always", "sorted", "hover"] as const,
  },
  // ── List rows ──────────────────────────────────────────────────────────
  // A section's card (the list's `frame: "section"`, a raised card around
  // each group's rows): its hairline. Default = the raised card's own border;
  // a theme whose cards stand on their shadow alone sets `transparent`.
  sectionCardBorder: {
    default: "var(--border)",
    label: "Section card border",
  },
  // The gap between a list row's aligned trailing slots, and the ink of a
  // row's times — its `edge` and every instant (data-view's `wearsTimeInk`),
  // in a list row and a table column alike.
  // How an option value drawn as a TERM — a dot and its label: a row view's
  // tags and statuses (a list, the nested table's outline), and a tinted
  // option with no variant anywhere — presents: as that run (`dot`), or as
  // an outlined chip (`chip`) — its outline, corners, inline padding and ink
  // below, and whether it keeps the option's dot inside (`rowTermChipDot`).
  // A table's filled chip (an option with a variant) is not a term.
  rowTermForm: {
    default: "dot",
    label: "Row term form",
    values: ["dot", "chip"] as const,
  },
  // A term's words. The role unset (`initial`): the type of the line it sits
  // in, as it always was.
  rowTermRole: {
    default: "initial",
    label: "Row term type role",
    values: PICK_RUNGS,
  },
  rowTermEmphasis: {
    default: "role",
    label: "Row term emphasis",
    values: PICK_EMPHASES,
  },
  rowTermFamily: {
    default: "role",
    label: "Row term family",
    values: PICK_FAMILIES,
  },
  rowTermChipBorder: {
    default: "var(--border)",
    label: "Row term chip border",
  },
  rowTermChipRadius: {
    default: "var(--radius-control-xs)",
    label: "Row term chip radius",
  },
  rowTermChipPadX: {
    default: "var(--space-xsm)",
    label: "Row term chip padding",
  },
  rowTermChipInk: { default: "currentColor", label: "Row term chip ink" },
  rowTermChipDot: {
    default: "show",
    label: "Row term chip dot",
    values: ["show", "hide"] as const,
  },
  listSlotGap: { default: "var(--space-md)", label: "List slot gap" },
  // What sets a one-line row's subtitle run apart from the title before it:
  // a middot (`middot`: "li · marks the verb"), or space alone (`gap`: the
  // row's own gap plus `listSubtitleLeadGap`). Between the run's own terms
  // the middot stays (it is punctuation inside the run); a chip title is
  // always set apart by space.
  listSubtitleLead: {
    default: "middot",
    label: "List subtitle lead",
    values: ["middot", "gap"] as const,
  },
  listSubtitleLeadGap: {
    default: "0px",
    label: "List subtitle lead gap",
  },
  listTimeInk: {
    default: "var(--faint-foreground)",
    label: "List time ink",
  },
});

export type DataViewTokenValues = {
  [K in keyof typeof dataViewGroup.schema]: string;
};

/**
 * Each picked part's `RolePart` — the CSS vars of its three tokens and its
 * fallback rung — for `<Text pick={DATA_VIEW_PICKS.cardTitle}>` /
 * `rolePickClass` + `rolePickScope` (text web).
 */
export const DATA_VIEW_PICKS = Object.fromEntries(
  Object.entries(PICKED_PARTS).map(([part, fallback]) => [
    part,
    {
      role: tokenVarName(`${part}Role`),
      emphasis: tokenVarName(`${part}Emphasis`),
      family: tokenVarName(`${part}Family`),
      step: tokenVarName("pickStep"),
      fallback,
    } as RolePart,
  ]),
) as Record<DataViewPickedPart, RolePart>;

/**
 * The active view chip's pick: the chip's own (`DATA_VIEW_PICKS.viewChip`)
 * with its weight from `viewChipActiveEmphasis`, the chip's while unset.
 */
export const DATA_VIEW_ACTIVE_CHIP_PICK: RolePart = {
  ...DATA_VIEW_PICKS.viewChip,
  emphasis: tokenVarName("viewChipActiveEmphasis"),
  follows: DATA_VIEW_PICKS.viewChip,
};

/**
 * A row term's words (`QuietOption`): its own pick, or while `rowTermRole` is
 * unset the type of the line it sits in — a title's, a subtitle run's, a
 * trailing slot's.
 */
export const DATA_VIEW_ROW_TERM_PICK: RolePart = {
  role: tokenVarName("rowTermRole"),
  emphasis: tokenVarName("rowTermEmphasis"),
  family: tokenVarName("rowTermFamily"),
  step: tokenVarName("pickStep"),
  fallback: "none",
};

/**
 * A nested sub-group's label (a group header at depth 1 or more): its own
 * `subgroupLabel*` tokens — its rung and family following the group label's
 * while unset, so a theme sets the nesting apart (a smaller rung, another
 * family) or leaves it the top groups' type; its weight its own
 * (`subgroupLabelEmphasis`, default medium: a sub-group always stepped down
 * to medium, whatever the top groups' weight).
 */
export const DATA_VIEW_SUBGROUP_LABEL_PICK: RolePart = {
  role: tokenVarName("subgroupLabelRole"),
  emphasis: tokenVarName("subgroupLabelEmphasis"),
  family: tokenVarName("subgroupLabelFamily"),
  step: tokenVarName("pickStep"),
  fallback: PICKED_PARTS.groupLabel,
  follows: {
    role: DATA_VIEW_PICKS.groupLabel.role,
    family: DATA_VIEW_PICKS.groupLabel.family,
  },
};
