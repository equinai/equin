# masonry

The **masonry** view child of the `data-view` primitive. Contributes one
`DataViewSlots.View("masonry")`: tiles of their own aspect ratio packed into
equal columns, with a continuous zoom from a contact sheet to large tiles.
Generic: it knows rows, fields and a size, never what a row is (images,
covers, anything with an aspect).

## Layout (`core`, pure)

- `masonryGeometry(width, zoom)` — the column count fitting `zoom` px
  columns, stretched to fill the band (`columns`, `columnWidth`, `gap`,
  `stage`).
- From scratch (`layoutMasonry`, internal): shortest-column placement in
  row order, tops in row order. Tile heights are **whole px**, so every top
  is an exact sum. Aspects clamp to 3 (`MAX_ASPECT`).
- `placeMasonry(prev, keys, aspects, geometry, { reader, releasedAbove,
  releasing })` — the band once it shows tiles
  (`web/internal/use-masonry-layout.ts`): a change of its rows within one
  question **moves no tile the reader sees**, except a removed tile's own
  column under it when the reader's line crosses or is above the removed
  tile. A tile keeps its column while drawn; each column is a gapless stack
  of its tiles in row order; tops live in the placement's own coordinates
  (`at`) and the band is drawn from its highest tile (`origin`), so the band
  can grow upward.
  - **Rows at the head** stack UP from the columns' tops, newest first onto
    the column with the most room above — a gap at the top fills before a
    column grows.
  - **Rows at the tail** go to the shortest column (as from scratch).
  - **A removed row** closes on the side away from the reader's line (the
    scroller's top edge): entirely above it, its column's tiles above slide
    down; otherwise its column's tiles below slide up. A row new between held
    rows pushes up above the line (or before a tile the line crosses), down
    below it.
  - **A moved row** (its sort value changed) is taken out and put back: the
    held rows in their longest unchanged run stay. Fewer than half keeping
    their order (a new sort) lays out from scratch.
  - **A page released** above (`releasing`: the rows the placeholders above
    stand for grew; rows leaving before the first row held) moves nothing;
    its tiles are remembered (`released`, while `releasedAbove`) and land back
    where they were — exactly, unless edits in between moved the held tile
    they stack against (then they stack against it, gapless). A head row leaving without the placeholders
    growing was removed.
  - `moved`: how far the edits (not paging) moved the tiles under the
    reader — with the reader past the band's bottom (a later section), the
    band's whole change of height. The band scrolls nothing: it registers
    as its scroll owner's windowed region (`locate`, attr `data-row-key`,
    `at(key)` its tile's top in the band, `wrote()` redrawing its window in
    the owner's commit), and the owner keeps the reader's tile by its key
    (plan task 8; the band's own `keepInPlaceAfter` for an unowned
    scroller went at stage 3).
  - **The band's top on screen** (`reader` <= 0) and rows new at the head:
    the reader watches them arrive, so they show at the top, each into the
    shortest column, and every column closes up to the band's top — down by
    the rows it took, up into room left at its top — keeping the top flush
    (`moved` 0). Any other change with the top on screen moves no column
    but the changed one. Not while a page lands back or pages stand above.
  - **Room at the top while the reader is below**: a head row stacks onto
    one column and a row removed above the reader closes from above, so
    the other columns' tops (or that column's) are left with room — a
    ragged top, filled first by later head rows and closed when rows next
    arrive at the head with the top on screen. Until then a reader
    scrolling back up sees it: closing it earlier would move tiles they may
    be looking at. Removals can likewise leave one column short at the
    bottom until tail rows refill it.
  - A new geometry (zoom, width) or a new question (the view's search,
    filter, sort, grouping, fold: `query`) lays out from scratch when it
    changes the rows in its own render; one leaving the rows as they were
    moves nothing.
- The reader's line is read from the page (`readerLineOf`) only when the rows
  change, in that render — so the hook is `"use no memo"`.
- Tops are NOT in row order once the band was edited:
  `masonryWindow(layout, from, to)` cuts along `layout.byTop` (the indices by
  top) by two binary searches (`from - maxTileHeight`, `to`). A paged read
  sizes a released page from its rows' advances in row order, exact for a
  band laid out from scratch; once edits broke the order it is not (a
  negative advance counts at the pitch), and the scroll owner keeps the
  reader's tile by its key. A grouped view over a flat paged read: its bands
  see no placeholders, so a release reads as rows removed at the head and
  its tiles are not remembered for the landing.
- Not handled:
  - the reader's line is the scroller's top edge, not the bottom of the
    sticky chrome over it: a tile hidden under the toolbar counts as seen;
  - a NEW section (band) mounting above the reader (grouped, the first row
    of a new group) is not compensated — only changes inside a band are;
  - the line is read in the render that places the change; a deferred render
    committed after a scroll places against the line it read;
  - a page released in the same render as a row deleted from the released
    rows (the placeholders above not growing on balance) reads as rows
    removed at the head: sound, but not remembered for its landing;
  - a new question whose rows come in a later render (a read answering it
    later) is placed as an edit of the rows drawn — sound, columns kept,
    possibly uneven: the view is not told which question its rows answer.
- Pinned by `core/internal/layout.test.ts` (each change, and a 400-step
  fuzz of edits — not paging — checking soundness, columns kept and the
  reader kept for head rows and removals above it),
  `web/__tests__/use-masonry-layout.test.tsx` (releases and landings, a
  question answered late), `web/__tests__/live-changes.test.tsx` (drawn,
  whole and windowed) and the paged conformance suite; in a browser by `e2e/live-inserts.ts` over the
  `masonry/live` exhibit.

## Zoom

`instance.options.zoom` (px, `MASONRY_ZOOM_MIN`..`MAX`, 70–480, default 230)
is the column width asked; per view instance, like every view option.

| Zoom | Stage | Tiles |
|---|---|---|
| ≥ 150 | `full` | own aspect, rounded, caption + scrim on hover, badge, actions |
| 100–149 | `dense` | square crops, 3px gaps, badge and actions only |
| < 100 | `sheet` | square crops, 1px hairlines, no radius, nothing at rest — a contact sheet; every action (the primary too) in one cluster on hover / focus / long-press |

- **Set by** the Thumbnail size slider (`data-view.masonry-zoom`, a `view`
  Setting, promotable: `promotedSettings={["data-view.masonry-zoom"]}`),
  ⌘/Ctrl-wheel (and a trackpad pinch, which Chrome reports as ctrl-wheel)
  and a two-finger touch pinch on the band (`use-zoom-gestures.ts`).
- **A gesture never writes config per frame**: frames go to a module store
  keyed by the view's `keep` (`web/internal/zoom-store.ts`, read with
  `useLiveZoom`), saved once with `updateViewOptions({ zoom })` after 400 ms
  at rest (and on unmount).
- **The tile under the pointer stays put** (the top tile for the slider):
  the zoom `actOn`s that tile (`dom/auto-scroll`) and the scroll owner keeps
  it where it is on screen, placed through the band's `locate` if the new
  window does not draw it.
- Not handled: Safari's desktop `gesture*` events (its trackpad pinch).

## Options (`MasonryViewOptions`, `viewOptions.masonry`)

- `size: { width, height }` — field ids whose values give each row's aspect
  (an unknown id throws). Absent, or a row without both, is square.
- `renderTile(row, { zoom, stage, width, height })` — draw the picture
  yourself (an `<img>` with `object-cover`); absent, the tile draws the
  view's cover (`DataViewProps.cover`, the `FieldDef.cover` field, the first
  `media` field) through `CoverFrame size="fill"`.

## View obligations

- Each tile is `Placed` at its layout box, stamped `data-row-key`, under
  `LiveRowScope`; once the surface holds more than 60 tiles
  (`windowsSurface`), each band mounts only its window (one screen of
  overscan). Tiles are memoized (one context per view render, plain numbers
  per tile): a scroll renders only the tiles entering the window.
- **Arrow keys**: the view is a `FocusGroup` joining the DataView's; each
  activating tile's inner box is a stop (`MasonryTile` calls
  `useDataViewRowStop`, keyed by its row key — the `Placed` box carries
  `data-row-key`). Each band's activating tiles are one run in data order
  (`useDataViewSectionStops`) moving by the layout's own numbers
  (`movement: { kind: "grid", rect }` from `tileSpan` / `top` / `height`):
  ↑/↓ to the next tile of the column, ←/→ to the column beside (by
  geometry: data order is not the page's — the DOM is in order of top),
  Home / End to the ends, tiles the window has not drawn included. The
  band's own window registers the reveal (`useFocusReveal`: a key to a tile
  not drawn draws it, and its stop focuses and scrolls it in) and draws the
  group's tab stop wherever the reader scrolls (`useTabStopKey`). Pinned by
  `e2e/grid-arrow-keys.ts` (data-view) on `masonry/thousands`.
- `updateViewOptions` is bound to the view it was handed to, so the zoom's
  late save (debounce, unmount) after a view switch writes its own row.
- `useItemActionZones` with a persistent and a primary slot (gallery's
  float chips top-right, primary bottom-right).
- Group-by renders through `GroupedSections` / `SectionBody`, one band per
  section.
- `web/__tests__/paged-conformance.test.tsx` runs the shared suite under the
  harness's `placed` layout (the band marked `data-placed-region`).

Exhibits: `masonry/pictures` (160 pictures, every stage and by-day),
`masonry/live` (Generate / Remove newest / click to remove: live changes)
and `masonry/thousands` (3000, for scroll performance).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Masonry view child for the data-view primitive: every row a tile in shortest-column placement, its height from its picture's aspect ratio, with continuous zoom (the Thumbnail size setting, ⌘-scroll, pinch) from large tiles to a contact sheet; windowed for large sets.
- Web:
  - Contributes:
    - `DataViewSlots.View` "Masonry" → `MasonryView`
    - `DataViewSlots.Setting` "data-view.masonry-zoom" → `ZoomSetting`
  - Uses: 65 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/data-view` ×34
    - `primitives/dom/auto-scroll` ×4
    - `primitives/dom/focus-group` ×3
    - `primitives/dom/element-size` ×2
    - `primitives/dom/page-styles` ×2
    - `primitives/latest-ref` ×2
    - `primitives/row-actions` ×2
    - `network/live.LiveRowScope`
    - `primitives/css/badge.Badge`
    - `primitives/css/center.Center`
    - `primitives/css/clip.Clip`
    - `primitives/css/control-panel.ControlPanel`
    - `primitives/css/coords.Placed`
    - `primitives/css/fill.Fill`
    - `primitives/css/inline.Inline`
    - `primitives/css/layer.Layer`
    - `primitives/css/pin.Pin`
    - `primitives/css/slider.Slider`
    - `primitives/css/spacing.Stack`
    - `primitives/css/text.Text`
    - `primitives/css/ui-kit.cn`
    - `primitives/dom/after-layout.commitInPhase`
    - `ui/icons.Icon`
  - Exports (types):
    - `MasonryStage`
    - `MasonryTileContext`
    - `MasonryViewOptions`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --background`
    - `ui/tokens/color-palette --faint-foreground`
    - `ui/tokens/color-palette --muted-foreground`
    - `ui/tokens/color-palette --primary`
    - `ui/tokens/data-view --cover-fill`
    - `ui/tokens/data-view --cover-scrim`
    - `ui/tokens/data-view --gallery-body-pad-y`
    - `ui/tokens/data-view --toolbar-slider-width`
    - `ui/tokens/density --space-xl`
- Core:
  - Exports (types):
    - `MasonryGeometry`
    - `MasonryLayout`
    - `MasonryPlacement`
    - `MasonryStage`
    - `MasonryTileContext`
    - `MasonryViewOptions`
    - `PlacedTile`
    - `PlaceMasonryOptions`
  - Exports (values):
    - `clampAspect`
    - `clampZoom`
    - `DENSE_BELOW`
    - `gapOf`
    - `MASONRY_ZOOM_DEFAULT`
    - `MASONRY_ZOOM_MAX`
    - `MASONRY_ZOOM_MIN`
    - `masonryGeometry`
    - `masonryWindow`
    - `placeMasonry`
    - `radiusOf`
    - `sameGeometry`
    - `SHEET_BELOW`
    - `stageOf`
    - `tileSpan`

<!-- AUTOGENERATED:END -->
