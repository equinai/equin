# gallery

The **gallery** view child of the `data-view` primitive. Contributes one
`DataViewSlots.View("gallery")` entry: a responsive card grid rendered through
the shared `FieldDef` schema.

## What it renders

One card shape, everywhere — `DataCard`, built at ONE site in `GalleryView`:

- **The cover is the card.** A `<CoverFrame size="card">` (data-view: one fixed
  frame, the theme's `coverAspect` (16/10), `rounded-cover`, `shadow-cover`) with nothing padded around it.
  Its content is `resolveCover(visibleFields, DataViewProps.cover)` — the
  surface's accessor, else the `FieldDef.cover` field, else the first `media`
  field. A row with no cover of its own shows its `visual` lead (the avatar)
  centred in the frame, else a monogram of
  its title (an `Avatar` tile at the bottom-left, the title's first letter on
  its auto-colour; `coverMonogram: hide` drops it), else the blank tint — so
  every cover of a view is the same size. Hovering anywhere on the card lifts
  the cover (`coverHoverGroup` on the card root).
- **Its text is `<CardMeta>`**: `cardFieldsOf(placement)` (`GALLERY_SLOTS`;
  data-view CLAUDE.md, "Placement"), computed once per view — the title (+ its
  `afterTitle` marks), the `line2` subtitle joined with ·, the `excerpt` (a
  paragraph wrapped and clamped to `cardExcerptLines`, set apart by a rule
  down its start edge — its box reserved whenever the view places a field
  there), one line of up to three `trail` tokens (icon + value; a chip —
  `useIsChipField` — draws no type icon, it says what it is itself) ending in
  the `edge` field. Fixed line heights (but for a title a theme
  lets wrap, `cardTitleLines`); an empty value is omitted, never
  "Empty". The fields follow the
  view's Properties.
- **Actions sit on the cover** (`useItemActionZones(desc, { hasPersistentSlot:
  true, hasPrimarySlot: true })`):
  - top-right, ONE pin holding `[revealed][at rest]`, each arm its own float
    chip (`RowActions chrome="float"`): at rest only the resting actions show
    (a persistent one, or one whose `useActive` says it is on — pinned, done);
    hover adds the others to their LEFT, so a resting icon never moves;
  - bottom-right, the **primary** action (`zone: "primary"`): a plain `IconButton`
    the zone draws as the round filled button (`icon-button`'s
    `PrimaryActionLook`) — the action never draws that button itself: on hover, or
    at rest while active (playing).
- **Badge**: a lead that is no visual (a state's glyph), then an aggregate
  representative's `×N`, pinned top-left of the cover.
- **Row hover**: a card reports pointer enter/leave to `rowHover`
  (`DataCard onHoverChange`), and the card it holds (read per card,
  `useIsHovered`) keeps the card's own hover paint (`DataCard hovered`) while another surface hovers it (its
  map pin).
- **Selected** is a ring around the cover; **row tone** `"muted"` tones the
  title (`rowToneClass`) and veils the cover at rest (`DataCard dimmed`).
- **Grid**: `<Grid minCellWidth="var(--gallery-card-min)">` (`density:
  "compact"` → `var(--gallery-card-min-compact)`), gaps `gap-x-gallery` /
  `gap-y-gallery` — every size is a theme token, never an option.

- **Sizes are the theme's** (`ui/tokens/data-view`; every default is the look
  above, so a theme that says nothing changes nothing): the room between cover
  and text (`cardMetaPadTop`, `pt-card-meta` on the text's box — the card is a
  `gap="none"` stack); each line's type (`DATA_VIEW_PICKS.cardTitle` /
  `cardSubtitle` / `cardToken` / `cardTokenNumeric` — the line box wears the
  pick too, so its `1lh` is the picked rung's), its box (`cardTitleLine`, …),
  the gaps above the subtitle / tokens, the token gap, the token icon's size and
  every ink; the title clamps to `cardTitleLines` (default 1; above 1 its box is
  as tall as the lines it takes, so cards of one view differ in height); the
  subtitle clamps to `cardSubtitleLines` (default 1 = today's
  single-line truncation; above 1 its box is that many lines tall and the
  words wrap and clamp — a style query on the token, so the default path is
  untouched). On the cover: the hover lift (`coverLift`), the picture's zoom
  and filter (`coverZoom`, `coverHoverFilter`; zoom and lift are motion-safe
  only), the hairline (`coverRing`), the chips' and badge's inset
  (`coverChipInset`), the primary's inset (`coverPrimaryInset`) and size
  (`coverPrimarySize`, applied to the action's button only when a theme sets
  it). Token values draw in the `token` context (`FieldDef.token` first).
- **The cover's lift and line have their room by construction.** A cover
  lifts on hover, and what stands above a band (a sticky group header, the
  toolbar) is opaque, so a lifted cover with no room slides under it. The
  grid's band is `py-gallery-grid-body` (its top is
  `max(galleryBodyPadY, coverLift)`) and a strip pays `pt-cover-lift` inside
  its scroller — both read the `coverLift` token, so a theme cannot set a lift
  that has nowhere to go. The hairline is `coverRing` / `coverRingHover`, an
  inset ring over the picture; the shadow group refuses a ring layer in
  `shadow-cover*` (a line outside the box has no such room).
- **Parts** (`dataPart`): `dv.card`, `dv.card-open` (+ `-summary`, `-detail`:
  an opened card, below), `dv.cover` (the card-sized frame only),
  `dv.cover-actions` (the top-right pin), `dv.cover-primary`, `dv.card-meta`,
  `dv.card-title`, `dv.card-subtitle`, `dv.card-tokens`, `dv.card-token`,
  `dv.card-token-icon`.

A surface changes what a card shows through its
schema (fields and their types, `FieldDef.cover` / `icon`), its placement
(`recipe` / `place`), the cover accessor, its item actions and the theme's tokens — never by replacing
the card or its body, so a card can never drop an affordance the surface
declared.

The one gallery option (`GalleryViewOptions`, `viewOptions.gallery`) picks the
card's SHAPE from a closed set, not its body:

- `card: "cover"` (default) — everything above.
- `card: "panel"` — for records with no picture (the Deploy sites index): a
  raised `Surface` (`PanelCard`) whose head is the `lead` slot drawn as its
  cell (the mark) beside `<CardMeta omitTokens>` (title + `afterTitle` marks,
  then the `line2` subtitle), and whose footer is the tokens line
  (`<CardTokens>`: `trail`, then `edge` at its far end) under a hairline. Same
  activation, selection, hover, tone and item-action cluster (pinned
  top-right); no primary slot and no cover — the schema's cover field is not
  drawn. Its grid minimum is the theme's card minimum but at least 20rem
  (`PANEL_MIN`), so the head's one line fits.

- `card: "tile"` — for records a person knows by a short mark (a
  flashcard's glyph, an emoji, a ticker): the same raised `PanelCard`, drawn
  `form="tile"` — the `lead` slot's cell large and centred on top
  (`dv.card-mark`, its type the theme's `cardMark` pick, default `display`,
  so a text mark inherits it; one line, a mark too wide cut at its end),
  then `<CardMeta omitTokens align="center">` (the title centred, its
  `afterTitle` marks after it; the subtitle centred; an excerpt keeps its
  start-edge rule and alignment), then the tokens line
  (`<CardTokens align="center">`) at the tile's foot — the text takes the
  tile's slack, so every tile's tokens sit on its bottom edge. Lines are centred
  as text is (the token run as inline content of its clip), so an
  overflowing one still starts at its start edge and truncates or fades at
  its end. The tile lifts on hover (`coverLift`, motion-safe — the grid
  band reserves that room) instead of tinting its border: the hover group,
  the focus stop and `data-row-key` sit on a box that never moves and the
  panel lifts inside it, as a cover lifts inside its card, so a pointer at
  the tile's foot never flickers it. Activation,
  selection, hover, tone and the item-action cluster are the panel's; the
  grid minimum is the theme's card minimum. Exhibit: `gallery/tile`; pinned
  by `web/__tests__/tile-card.test.tsx`.

A picture-less card (`panel`, `tile`) has no cover to hold the **primary**
action: the view tells `useItemActionZones` it has no primary slot, so the
primary joins the cluster and rests there — never dropped (pinned in
`data-card-actions.test.tsx`).

- `card: "poster"` — the picture first, its words on it (Places' side panel):
  the same `DataCard` and cover, with `<CardMeta part="caption">` (title +
  `afterTitle` marks + `line2` subtitle, in the on-cover inks
  `cardOnCoverInk` / `cardOnCoverSubtleInk`) pinned at the cover's foot over a
  scrim (`coverScrim`, `dv.cover-scrim`), and `<CardMeta part="body">` under
  it: the `excerpt` ONLY when the row has one, then the tokens. So poster
  cards differ in height — the one shape that drops the same-height rule: a
  note is its point, and three blank lines under every note-less card is what
  it avoids. Windowing still holds (`VirtualRows` measures each line). The
  monogram is not drawn (the caption sits there); actions, badge, primary,
  selection, hover and tone are the cover card's.

A second option, `layout`, picks how the cards are LAID OUT (closed set too):

- `layout: "grid"` (default) — the responsive grid above.
- `layout: "strip"` — one row of small fixed-width cards scrolling sideways
  (`GalleryStrip`: `w-gallery-strip-card` each, `gap-x-gallery-strip` between;
  density `galleryStripCard` / `galleryStripGap`, default 112px and `smd`):
  a filmstrip under a viewer that picks the record it shows — the Before /
  after pane's (`conversations/before-after`), with a hosted frame drawing no
  band. The same `DataCard` (selection ring, activation, actions). Never
  windowed and draws no paging phase: it is for a short set. Pinned by
  `web/__tests__/strip-layout.test.tsx`.

The last options open a card in place — `detail` and its companions, shared
with the list (below).

## Opening a card in place (`detail`)

The list's `detail` and the gallery's are ONE option set — data-view core's
`RowDetailOptions<TRow>` (`detail(row, controls)`, `detailOnActivate`,
`detailExclusive`, `openRowId`), which `ListViewOptions` and
`GalleryViewOptions` both extend — so a surface showing the same records as
rows and as cards hands the same object to `viewOptions.list` and
`viewOptions.gallery`, and each view opens a record where it draws it:

```tsx
const opening: RowDetailOptions<Card> = {
  detailOnActivate: true,
  detailExclusive: true,
  detail: (card, controls) => <CardDetail card={card} onNext={controls.openNext} />,
};
<DataView viewOptions={{ list: opening, gallery: opening }} … />
```

- **The open card is ONE tile across the grid's full width, in its place in
  the flow** (`OpenCard`, parts `dv.card-open` / `dv.card-open-summary` /
  `dv.card-open-detail`): a raised `Surface` spanning every column
  (`gridFullRowClass`, grid primitive). The cards before it keep their row,
  it takes the next row whole, the cards after it restart at column 0 —
  the plain grid's row auto-flow. On top, a one-line **summary** of the
  record — the lead's cell (else the cover as a thumbnail; never on a panel
  card), the card's title + marks + subtitle (`<CardMeta omitTokens>`), its
  tokens line, every item-action arm in one cluster (the primary included:
  an open tile has no cover to hold it), the selected ring and the row tone;
  under a hairline, the surface's `detail(row, controls)`, outside the cards'
  focus walk (`OutsideFocusGroup`). The surface supplies only the detail —
  the record is drawn from the card's own fields, actions and selection, so
  opening keeps the gallery rule: a surface never replaces the card.
- **Activation**: a card has no glyph place for a disclosure, so `detail`
  needs `detailOnActivate` (thrown otherwise): activating a card (click,
  Enter, Space) opens it — the card carries `aria-expanded="false"` — and the
  summary is the same focus stop, `aria-expanded="true"`, closing it. Beside
  a surface's own row activation it throws (one click, one answer), as the
  list does.
- **Open state is the list's**: under `detailExclusive` ONE open card,
  kept view state of the place under the view's `keep` (owner
  `data-view.gallery.opened`: a reload or remount gives it back, a fresh
  visit opens with every card closed) — opening another closes it; else each
  card's entry of the view's expand map (`expanded` / `setExpanded`).
- **`controls.openNext(rank?)`** closes this card and opens the next one as
  drawn (a collapsed section's cards skipped; with `rank`, the list's
  tiered pick — data-view core's `nextDetailEntry`, shared), revealing it;
  **`openRowId`** opens and reveals a card once drawn, once per id.
- **Grouped**: each section's grid opens its own card in place.
- **Windowed** (above 60 cards): the section's lines come from
  `useGridPhase().lines(cells, columns, breaks)` with the open card as a
  break — it is a line of its own (`GridLine.full`, keyed `full:<i>`), the
  cards after it restart at column 0 in lines keyed `after:<i>:<n>@<cols>`,
  the lines before it keep their keys. The reveal goes through
  `VirtualRows.revealKey` (the full line names its card in `focusKeys`).
  Paged: the band's start phase still holds; the cards after an open card
  are laid out from column 0 (a reflow, as in the plain grid).
- **The grid layout only**: a strip has no full width to open into (throws).

Pinned by `web/__tests__/open-in-place.test.tsx` (the tile in place, close
by the summary and by another card, `openNext`, kept on remount, the expand
map, the refusals) and data-view's `grid-phase.test.ts` (the break lines).
Exhibit: `gallery/open-in-place` (120 cards, windowed; grouped; the same
options on the rows view).

## Grouping + windowing

Under group-by the grouped branch renders through the shared **`<GroupedSections>`**
chrome, which owns the `part-at-text` header inset (the grid body uses the
same `part-at-text` with a `py-sm` vertical rhythm), so its
group headers pin and stack exactly like the list's — the header is the same
navigational aid whether a group holds rows or cards. The policy lives in the
data-view parent, not here; see its CLAUDE.md ("Grouped sections: one pipeline, one
chrome").

Windowing is decided for the whole surface (data-view's `windowsSurface`):
above **60 cards** across every section, each section swaps its
auto-fill `<Grid>` for a lane-aware `<VirtualRows>` (each windowed row is one
measured row of `columns` cards, the count read off an `aria-hidden h-0` probe
grid's resolved `grid-template-columns` tracks, so a themed card minimum or gap
is measured, never re-derived). A windowed line is its own one-row grid, its row
gap the line's `pb-gallery` padding.
`VirtualRows` self-discovers the pane's scroll parent and folds the sticky chrome
into its measured `scrollMargin`, so the two compose with no wiring.

Each section's grid is its own component (`GalleryGrid`), so it measures its own
column count and records its own layout.

## Arrow keys

The view is a `FocusGroup` (a measured grid) joining the DataView's; each
card that activates is a stop (`DataCard` / `PanelCard` call
`useDataViewRowStop` — `rowKey` is required: it is the card's focus key) and
each section's activating cards are one run (`useDataViewSectionStops`, in
`GalleryGrid` and `GalleryStrip`). One Tab stop (the selected card, else the
one focused last, else the first); ←/→ step along the cards, ↑/↓ go to the
card above / below read from the laid-out boxes (any column count, across
sections); Home / End to the ends. A windowed line names its cards
(`VirtualRows.focusKeys`), so a key reaches a card in a line not mounted
(the window scrolls it in) and the focused card's line stays mounted while
scrolled away. Pinned by `e2e/grid-arrow-keys.ts` (data-view) on the
`gallery/many` exhibit (240 cards, plain and grouped).

## Paged: a release never moves a card to another column

A paged read releases far pages into placeholders above the grid
(`DataViewRenderProps.placeholders` for the flat read, `section.paging` for a
declared section). A page boundary rarely falls on a line boundary, so without
help the first surviving card would restart in column 0 and every card below it
would reflow. The band keeps its phase instead (data-view's `useGridPhase`): it
records the absolute cell index each card was drawn at, and while pages stand
above it starts with `index mod columns` empty spacer cells
(`aria-hidden data-grid-pad`, no `data-row-key` — the viewport, anchoring and
selection never see them). The placeholder is as tall as the lines the page
took, so every card stays exactly where it was. With nothing released above,
the band starts at column 0 (in memory, a client search narrowing the cards
never pads). A paged band mounts the probe in both branches, so the column count
is known in the render a release happens in.

Windowed lines are keyed by ABSOLUTE line, `line:<n>@<columns>`, so a release or
a landing keeps every mounted line's DOM; a live insert at the read's head still
reflows the cards after it (a true reflow). Pinned by
`web/__tests__/paged-phase.test.tsx` (the view alone) and
`web/__tests__/paged-conformance.test.tsx` (through the real body: data-view's
`describePagedConformance`, plain and windowed); deployed, by `data-view/e2e/live-pages-scroll.ts
--view gallery` (no row changes its x).

## No lint rule guards the card — the structure does

One `DataCard` construction site and no body hatch makes "a card without its
declared affordances" unrepresentable, so there is nothing left to detect. What a
rule would NOT have caught, recorded so nobody re-derives it: a shape rule
("no `render<Container>` option") is defeated by renaming the key; "`Pin` + a
hover-reveal class is a row cluster" flags ~12 legitimate media overlays
(rejected in `research/2026-08-06-global-row-action-cluster-convergence.md`); and
`row-actions/no-raw-actions-slot` is name-based on props, so a bespoke card
taking `{song, onOpen}` never trips it.

## Exports

- `DataCard` — the card: `{ rowKey?, onActivate?, selected?, dimmed?, cover:
  CoverContent | null, badge?, actions?: DataCardActions, children }`, where
  `DataCardActions` is `{ atRest?, revealed?, primaryAtRest?, primaryRevealed? }`
  (the zone arms already applied to the row) and `children` is the text under
  the cover (`CardMeta`). Every reveal goes through `primitives/row-actions`; the
  card owns placement only. `data-row-key` rides the card root.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Gallery view child for the data-view primitive: a responsive grid of cover cards — the cover is the card, its fields three fixed lines under it, its actions on the cover.
- Web:
  - Contributes: `DataViewSlots.View` "Gallery" → `GalleryView`
  - Uses: 66 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/data-view` ×34
    - `primitives/css/text` ×3
    - `primitives/css/grid` ×2
    - `primitives/css/spacing` ×2
    - `primitives/css/ui-kit` ×2
    - `primitives/dom/focus-group` ×2
    - `primitives/kept-state` ×2
    - `primitives/row-actions` ×2
    - `network/live.LiveRowScope`
    - `primitives/avatar.Avatar`
    - `primitives/css/badge.Badge`
    - `primitives/css/center.Center`
    - `primitives/css/clip.Clip`
    - `primitives/css/fill.Fill`
    - `primitives/css/inline.Inline`
    - `primitives/css/layer.Layer`
    - `primitives/css/pin.Pin`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/scroll.Scroll`
    - `primitives/css/surface.Surface`
    - `primitives/dom/element-size.useResizeObserver`
    - `primitives/dom/scroll-reveal.revealElement`
    - `primitives/icon-button.PrimaryActionLook`
    - `primitives/latest-ref.useEventCallback`
    - `primitives/virtual-rows.VirtualRows`
  - Exports (types):
    - `DataCardActions`
    - `DataCardProps`
    - `GalleryViewOptions`
  - Exports (values): `DataCard`
- Cross-plugin:
  - Uses tokens: 27 vars — full list in [REFERENCE.md](./REFERENCE.md)
    - `ui/tokens/data-view` ×13
    - `ui/tokens/density` ×9
    - `ui/tokens/color-palette` ×4
    - `ui/tokens/shape --radius-cover`
- Exemptions:
  - Exempts itself from: `collapsible/no-adhoc-disclosure-trigger` — `web/components/data-card.tsx`, `web/components/panel-card.tsx`, `web/components/open-card.tsx` (sanctioned)

<!-- AUTOGENERATED:END -->
