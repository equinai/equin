# data-view (token group)

How a DataView looks, part by part — the type each part picks, its inks, and
the metrics of the toolbar, view chips, gallery card and cover, group headers
and the `soft` table. **Every default is the look the part had before this
group existed**, so a theme that leaves it out changes nothing: every DataView
surface stays pixel-identical. An app theme that wants a different DataView
(Sonata, Prototypes) sets values in a `dataViewGroup.fragment(…)`.

A default of `initial` is UNSET: the var is the guaranteed-invalid value, so the
consumer's `var(--x, <today>)` fallback applies (`searchWidthNarrow`,
`coverPrimarySize`, `viewChipActivePadStart/End`, `softThumbNarrowW`).

## Type is picked, never sized

Each part has three enumerated tokens — `<part>Role` (a rung of the closed
ladder, or 2xs / 3xs: `PICK_RUNGS`), `<part>Emphasis` (`role` = the rung's own
weight, a shared weight, or `parent` = the weight of the control it sits in:
`PICK_EMPHASES`) and `<part>Family` (`role` / `sans` / `serif` / `mono`:
`PICK_FAMILIES`). The type-scale group still owns every metric, `--font-scale`
still scales them, and the type-scale check (rule 6b) holds each `values` list
to the vocabulary. A component reads a part through its `RolePart`:

```tsx
import { DATA_VIEW_PICKS } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
<Text pick={DATA_VIEW_PICKS.cardTitle}>{title}</Text>
// an element <Text> cannot be: rolePickScope(part) on its parent, rolePickClass(part.fallback) on it
```

The active view chip reads `DATA_VIEW_ACTIVE_CHIP_PICK`: the chip's pick with
its weight from `viewChipActiveEmphasis` (unset: the chip's; `RolePart.follows`).
A nested sub-group's label (depth 1 or more) reads
`DATA_VIEW_SUBGROUP_LABEL_PICK`: `subgroupLabelRole` / `subgroupLabelFamily`
(unset: the group label's) and `subgroupLabelEmphasis` (default medium, the
step down sub-groups always drew), its ink `subgroupLabelInk` (unset: the
group label's).

A segmented quick filter's picked chip wears `quickFilterActiveFill` / `Ink`
/ `Border` (unset: the solid chip's primary fill), published to its chips by
`quick-filter-chips` (see toggle-chip's CLAUDE.md).

Parts (default rung / emphasis): `viewChip` caption / parent · `search` caption ·
`create` control · `cardTitle` label · `cardSubtitle` caption · `cardToken`
caption · `cardTokenNumeric` code · `groupLabel` group · `groupCount` code ·
`columnHeader` 3xs / medium · `titleCell` caption · `titleCellSubtitle` caption
· `cell` caption · `listTitle` label (a list row's title, one-line or stacked)
· `listSubtitle` caption (its subtitle run, after the title or each stacked line)
(families all `role`). Inside a compact (`xs`) region a pick
steps to its rung's compact form like `<Text variant>` — a grid table cell's
consumer must account for that.

## Tokens and the utilities that read them

- **Inks** (colour bridges in ui-kit `app.css`, `text-*` / `bg-*` / `ring-*`):
  `cardSubtitleInk`, `cardTokenInk`, `cardTokenIconInk` (muted), `groupCountInk`
  (faint), `columnHeaderInk` / `columnHeaderSortedInk` (muted),
  `viewChipActiveFill` / `Ink` / `Ring` (accent / accent-foreground /
  transparent), `coverRing` (border 60%), `groupChipFill`, `groupHeaderFill`
  (`bg-group-header-fill`; transparent), `softRowHoverFill`,
  `softRowSelectedFill` (read as a var; `--accent`),
  `softRuleInk`, `softFrameFill`, `softFrameBorder`.
- **Toolbar**: `toolbarControlH` (the pills' `sm` height; on touch always the
  density's `sm`, whatever a theme set), `toolbarPadY` / `toolbarGap` (`py-toolbar`, `gap-toolbar`; sm),
  `toolbarSpaceBelow` (the fade tail's runway, read as a var), `pillPadX/Y`
  (`p-pill`; 2xs), `pillGap` (`gap-pill`; on touch at least `--hit-min` less
  `toolbarControlH`, so neighbouring hit areas do not overlap), `pillDividerH` / `PadX`
  (`h-pill-divider`, `px-pill-divider`; 1.25rem / 2xs), `searchWidth` /
  `searchWidthNarrow` (`w-search` 12rem, `w-search-narrow` unset = 8rem),
  `toolbarRuleBottom` / `toolbarRuleInk` (`border-b-toolbar-rule` on the in-flow
  pinned band — an overlay band draws none; 0px — no rule — / `--border`), `searchHeight`
  (`control-search`; unset = the toolbar's `sm` control height),
  `searchBorder` (`border-search-border`; transparent), `searchInk`
  (`text-search-ink`; unset = inherited) and `searchPlaceholderInk`
  (`placeholder:text-search-placeholder-ink`; faint).
- **Toolbar controls and tally**: `toolbarControlForm` icon|labelled (icon)
  — the labelled picker's box `toolbarPickerBorder` (`border-toolbar-picker-border`),
  `toolbarPickerRadius` (`rounded-toolbar-picker`), its label cell
  `toolbarPickerLabelFill` / `Ink` (muted / muted-foreground), its value
  cell `toolbarPickerValueFill` / `Ink` (transparent / currentColor) and its
  widest before it ellipsizes `toolbarPickerValueMax` (12rem, read as a var), its
  words the `toolbarPicker` pick (caption); the tally's `tallyInk` (faint)
  and `tally` pick (caption).
- **List subtitle lead**: `listSubtitleLead` middot|gap (middot) — what sets a
  one-line row's subtitle run apart from a text title: ` · `, or space alone
  (the row's own gap plus `listSubtitleLeadGap`, `w-list-subtitle-lead`;
  0px). The run's own terms keep their middots.
- **Row terms** (`QuietOption`, a row view's tags and statuses):
  `rowTermForm` dot|chip (dot), the words' pick `rowTermRole` / `Emphasis` /
  `Family` (`DATA_VIEW_ROW_TERM_PICK`; the role unset = the type of the line
  the term sits in), the chip's `rowTermChipBorder`,
  `rowTermChipRadius` (`rounded-row-term-chip`; `--radius-control-xs`),
  `rowTermChipPadX` (`px-row-term-chip`; xsm), `rowTermChipInk`
  (currentColor), `rowTermChipDot` show|hide (show).
- **View chip policy** (enumerated, read by style queries): `viewChipIcon`
  always|never, `viewChipLabel` always|active, `viewAddSeparator` show|hide
  (hide), `narrowCreateLabel` show|hide (show).
- **Card**: `cardMetaPadTop` (`pt-card-meta`; sm), `cardTitleLine` /
  `cardSubtitleLine` / `cardTokensLine` (`h-card-*-line`; 1lh),
  `cardMetaPadX` (`px-card-meta`; 0), `cardSubtitleGap` / `cardTokensGap` (`pt-card-subtitle` / `pt-card-tokens`;
  0), `cardTitleLines` (`line-clamp-card-title`; 1; above 1 the title wraps, its
  box as tall as the lines it takes; a title edited in place keeps one line), `cardSubtitleLines` (`line-clamp-card-subtitle`; 1), `cardTokenGap`
  (`gap-card-token`; md), `cardTokenIconSize` (`size-card-token-icon`;
  `--spacing` × 3.5 = 0.875rem), `cardTokenIconGap` (`gap-card-token-icon`;
  2xs).
- **An open record**: `detailPadTop` / `detailPadX` / `detailPadBottom`
  (`p-list-detail` on a list row's detail, unset `0 sm sm`; `p-card-detail`
  on a card frame's detail and an open gallery card's, unset `md`) and
  `cardOpenSummaryPadX` (`px-card-open-summary`, the open card's summary
  line; unset `md`). Set them to ramp steps, never pixels.
- **Cover**: `coverAspect` (`aspect-cover`, the gallery card's picture; 16 / 10),
  `coverIconFill` / `coverIconInk` (`bg-cover-icon-fill` / `text-cover-icon-ink`;
  the tile of a record without a picture; unset = the accent's tint and ink),
  `coverLift` (`translate-cover-lift`; `--spacing` × 0.5 = 0.125rem), `coverZoom`
  (`scale-cover-zoom`; 1), `coverHoverFilter` (`filter-cover-hover`; none),
  `coverPrimarySize` (`size-cover-primary`; unset), `coverPrimaryInset` /
  `coverChipInset` (sm, read as vars).
- **Groups**: `groupHeaderGap` (`gap-group-header`; sm), `groupHeaderPadY`
  (`py-group-header`; `--pad-row-y`; `groupHeaderPadTop` /
  `groupHeaderPadBottom` set each side apart, unset = `groupHeaderPadY`), `groupHeaderSpaceBelow`
  (`mb-group-header`; 0), `groupHeaderRadius` (`rounded-group-header`; the
  row radius) — with `groupHeaderFill`, square and `groupHeaderPadX` on the
  rows' text edge, each header is a heading band — `groupGap` (`gap-group`; 0; a
  soft table draws it above every group but the first), `groupRuleStart` /
  `groupRuleEnd` (`mx-group-rule`; 0, the rule's own margins), `groupChevronSize`
  (`size-group-chevron`; 1.15em = `icon-auto`), `groupChipSize` /
  `groupChipRadius` / `groupChipIconSize` (`size-group-chip`,
  `rounded-group-chip`, `size-group-chip-icon`).
- **Soft table** (the activity panel wears it, `conversations/conversation-view/op-status`): `softRowH`
  (`min-h-soft-row`), `softRowPad` / `softRowPadEnd` (`p-soft-row`; the end
  defaults to `softRowPad`), `softRowRadius`
  (`rounded-soft-row`), `softColGap` (`gap-x-soft`), `softRuleOpacity`
  (`opacity-soft-rule`), `softRuleStart` / `softRuleEnd` (`ms-soft-rule`,
  `me-soft-rule`; 0), `softHeaderH` /
  `softHeaderSpaceBelow` (`h-soft-header`, `mb-soft-header`), the frame
  (`rounded-soft-frame`, `p-soft-frame`, `shadow-soft-frame`,
  `backdrop-soft-frame`; `softFrameBackdrop` none), `titleCellLineGap`
  (`pt-title-cell-subtitle`; 0, title ↔ subtitle in a stacked title cell), the thumb
  (`size-soft-thumb`, `rounded-soft-thumb`, `softThumbNarrowW` unset),
  `columnHeaderCase` upper|none, `columnHeaderTracking`
  (`tracking-column-header`; 0.05em, the grid's `tracking-wider`), `sortIcon`
  always|sorted.

The pane's shared content inset is not here: it is density's `contentInset`
(`--pane-inset`, `part-at-text`'s floor).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: DataView token group (each part's type pick — rung, emphasis, family — plus the inks and metrics of the toolbar pills, view chips, gallery card and cover, group headers and the soft table; every default reproduces today's look). Its customizer section is the `customizer` child.
- Web:
  - Contributes: `ThemeEngine.TokenGroup` "DataView"
  - Uses: `ui/theme-engine.ThemeEngine`
- Core:
  - Uses:
    - `primitives/css/text.PICK_EMPHASES`
    - `primitives/css/text.PICK_FAMILIES`
    - `primitives/css/text.PICK_RUNGS`
    - `primitives/css/text.PICK_STEPS`
    - `primitives/css/text.PickRung`
    - `primitives/css/text.RolePart`
    - `ui/theme-engine.defineTokenGroup`
    - `ui/theme-engine/token-var-name.tokenVarName`
  - Exports (types):
    - `DataViewPickedPart`
    - `DataViewTokenValues`
  - Exports (values):
    - `DATA_VIEW_ACTIVE_CHIP_PICK`
    - `DATA_VIEW_PICKS`
    - `DATA_VIEW_ROW_TERM_PICK`
    - `DATA_VIEW_SUBGROUP_LABEL_PICK`
    - `dataViewGroup`
- Cross-plugin:
  - Uses tokens: 24 vars — full list in [REFERENCE.md](./REFERENCE.md)
    - `ui/tokens/density` ×14
    - `ui/tokens/color-palette` ×6
    - `ui/tokens/shape` ×3
    - `ui/tokens/shadow --shadow`
  - Tokens used by:
    - `apps/flashcards/cards`
    - `apps/jukebox/listen`
    - `conversations/before-after`
    - `conversations/conversation-view/op-status`
    - `primitives/css/row`
    - `primitives/css/ui-kit`
    - `primitives/data-table`
    - `primitives/data-view`
    - `primitives/data-view/gallery`
    - `primitives/data-view/list`
    - `primitives/data-view/masonry`
    - `primitives/data-view/table`
    - `primitives/data-view/view-core`
  - Imported by:
    - `apps/flashcards/shell`
    - `apps/image-studio/shell`
    - `apps/jukebox/inbox`
    - `apps/jukebox/shell`
    - `apps/mail/shell`
    - `apps/mail/threads`
    - `apps/prototypes/shell`
    - `apps/sonata/shell`
    - `conversations/conversation-view/op-status`
    - `primitives/data-table`
    - `primitives/data-view`
    - `primitives/data-view/gallery`
    - `primitives/data-view/list`
    - `primitives/data-view/masonry`
    - `primitives/data-view/table`
    - `primitives/data-view/view-core`
    - `ui/tokens/data-view/customizer`
- Sub-plugins:
  - **`customizer`** — Customizer section for the DataView token group.

<!-- AUTOGENERATED:END -->
