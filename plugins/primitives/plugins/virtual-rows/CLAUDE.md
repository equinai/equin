# virtual-rows

- **`scrollMargin` follows the content above the region.** It is measured once
  the scroller is found, again in the commit that changes `items` (before
  paint), and whenever a box that decides it resizes or is replaced —
  `element-size`'s `useScrollerPlacement`: every ancestor below the scroller
  and every element laid out before the region at each of those levels, a
  `display: contents` one standing for its children; re-collected with the
  items. Content above the rows moves the region in its scroller — together
  with them (a paged DataView's far pages swapped for a height-keeping
  placeholder before the list, and back) or without them (another section's
  placeholders above this one) — and a window still reading an older offset
  would draw rows where they no longer are. Pinned by
  `web/__tests__/scroll-margin.test.tsx`.
  **Every window of one scroller shares one observer** over the union of
  their boxes (a grouped list has a window per group). One per window, the
  k-th group's window observed everything the k−1 groups above it draw — a
  grouped table every row of the grid once per group below it — and made a
  new observer re-observing them all on each items change:
  `exhibits/in-surface-parts` (8 grouped DataViews, ~160 groups) held ~24k
  live observations after 80k–205k `observe()` calls, and every after-layout
  commit snapshots each one (1.9–2.6 s of a load). Shared: 2.6k, ~9k calls,
  0.2 s.

- **A window re-renders only for what it draws** (`useDrawnVirtualizer`,
  in place of react-virtual's `useVirtualizer`): a virtual-core notify
  re-renders it only when its rows (index, key, place, size, lane) or its
  total size changed — never on an `isScrolling` flip, which every window of
  a scroller heard twice per wheel notch, the first synchronously. Jukebox's
  All songs (16 grouped windows): 17–20 → 5 React commits per notch, 37–43 →
  5–7 window renders (`e2e/wheel-cost.ts --renders 1`). A far region's
  near/far crossing is checked against what its last commit drew. Pinned by
  `web/__tests__/drawn-renders.test.tsx`.

- **A size learned against a stale margin scrolls nothing.** The commit that
  changes `items` draws the window against the margin measured for the old
  ones (it is re-measured in that commit's layout phase, after the rows'
  refs measured them). When content above changed with the items, that
  window is a page away from the rows' real place, and the virtualizer's
  default would "compensate" rows first measured there — from its cached
  offset, which a scroll not yet reported makes the pre-scroll one, undoing
  the reader's step. `shouldAdjustScrollPositionOnItemSizeChange` is off
  until the margin is measured for the items drawn.
- **A region with no box has no margin; its rows keep their sizes.** Under
  `display: none` (a collapsed section keeping its rows mounted) the margin
  is unknown — the adjustment gate holds — and a row measuring 0 keeps the
  size it had. Otherwise opening the section scrolled the list by every
  row's size (zero rect read as a margin, rows 0 → real). The box coming
  back resizes a watched ancestor, which measures the margin.
- **The estimate is a real row's size.** A number `estimateSize` is only a
  first guess: the hook hands the caller a `probe` ref for one invisible
  render of `items[0]` in the first commit (the window draws nothing yet),
  measured before paint; after that, unmeasured rows are estimated at the
  first measured row's size. A wrong estimate jolts the list by the error
  for every row first drawn above the reader. `VirtualRows` and
  `data-table`'s windowed body both render the probe.
- **A row is found by its key, never its position.** A measured row carries
  its item key (`virtualKeyProps(key)`, the `data-virtual-key` attribute),
  and `useVirtualRows` replaces virtual-core's `indexFromElement` (which
  parses a `data-index`) with a lookup of that key in the latest items. A
  row element is therefore the same element with the same props wherever
  the row sits — a memoized row (data-table's) is not re-rendered when rows
  above it come or go. A measured element without the attribute throws.
- **Disclosures fold (`openKeys`).** `VirtualRows` runs `row-fold`'s
  `useRowFold` over its items: given the open keys the items were flattened
  under, a toggle's revealed rows grow in, hidden ones stay drawn (folding out)
  until the tween ends, and the rows below slide — `transform` on the `Placed`
  wrappers, on top of their `top` inset. While a fold is in flight the
  window draws `drawPastEnd` extra rows so rows sliding through the viewport
  exist. See [`plugins/row-fold/CLAUDE.md`](plugins/row-fold/CLAUDE.md).

- **On a scroller the scroll owner owns, the window writes nothing itself**
  (auto-scroll's owner, "Windowed regions"; plan task 7). It hears the owner
  come and go (`watchScrollOwner`: an owner attaches in a layout effect that
  can run after the window found its scroller), then:
  - **No size adjustment.** `shouldAdjustScrollPositionOnItemSizeChange` is
    off and `scrollToFn` throws if one still arrives: the owner keeps the
    reader's row by its key, so a window compensating too would be two
    writers.
  - **Commands are navigations**: `scrollToIndex` (and each re-landing of it
    as rows above the target are measured) goes to `owner.revealOffset`;
    virtual-core's attach write (the offset it just read) is dropped.
  - **The owner finds its rows**: `owner.locate(region, { attr:
    "data-virtual-key", at, wrote })` — `at(key)` places a row the window
    does not draw (from virtual-core's measurements), and `wrote()` feeds
    the owner's write to virtual-core's offset callback inside the commit
    before paint, so the rows that offset shows are drawn in that frame
    (else a shift past the overscan painted a blank band).
  - **Rows re-placed from a measurement land in that frame.** A row
    measured by virtual-core's own `ResizeObserver` re-renders the window
    inside that delivery (`runAsAfterLayout` + `commitInPhase`), then tells
    the owner (`placed()`), which reconciles again — the rows below a grown
    one move in the same frame as their growth, and the owner sees them
    where they are drawn. Unowned, that re-render stays virtual-core's own
    (a later task).
  Pinned by `web/__tests__/owned-scroller.test.tsx` (jsdom) and the
  `window-*` cases of `auto-scroll/e2e/anchor-invariant.ts` on
  `exhibits/owned-window` (real browser, 1x and 2x). The room marker is the
  owned scroller's first child, the window's sizer a later one, so a sizer
  styled by `:first-child` or `space-y` would see it: none is.

- **A window in a focus group** (`dom/focus-group`) registers its reveal
  (`useFocusReveal`: a key moving to a row it does not draw scrolls it in —
  `scrollToIndex`, align auto — and the row's stop focuses itself on mount)
  and pins the group's tab stop row in its range, read when the range is
  computed (`useTabStopKey`, never subscribed): the row focus is on never
  unmounts mid-scroll. Its item keys are the rows' focus keys, unless an
  item draws several stops or none (a list entry: its row, then its open
  attached rows or fold members): `focusKeys(item, index)` names the stops
  it draws, and the reveal and the pin find the item by any of them. Pinned
  by `web/__tests__/focus-group.test.tsx`.

- **A row sits at its offset by `top`, never `translate`.** A sticky box
  inside a windowed row (an open fold row's header, an open detail's row) is
  pinned in the untranslated layout and then moved by the translation: with
  `translate: 0 206px` Mail's open bundle header stuck 206 px below the
  toolbar, among its own members. `transform` is only on a row while a fold
  slides it (a sticky inside is off by the slide for that tween).

- **Overscan is a distance, and a region away from the screen draws
  nothing.** A window draws its rows within `OVERSCAN_PX` (320 px) past the
  scroller's visible box: the default `overscan` is that distance in rows of
  the size the rows measured (a 36 px list row: 9; a 230 px gallery line: 2),
  never a fixed count — eight rows were 290 px of list but 1,840 px of
  gallery, which drew every short section of a grouped gallery whole. And a
  window whose whole region lies farther than that from the viewport draws
  no rows at all (its pinned `keepMounted` rows aside): virtual-core always
  draws its range's nearest row plus the overscan, so a section below the
  fold (or scrolled past) still drew 1 + overscan rows. Read in render from
  the virtualizer's own numbers (`scrollOffset`, `scrollRect`, the region's
  `scrollMargin` + total size), so a region on screen is never painted
  empty; one passive `scroll` listener on the scroller re-renders the window
  when its region crosses the distance (virtual-core does not: its range
  indexes stay at the region's edge while it is away). Measured on the
  Sonata library (four gallery sections, 65 cards): 65 cards mounted → ~29.

- **A window draws what shows, whatever its scroller does.** The viewport is
  the scroller's client box (`findScrollParent`) while that box is no taller
  than every ancestor that clips it (`overflow-y` not `visible`, or
  `contain: paint`) and the screen (`innerHeight`) — the common, BOUNDED case,
  unchanged and free: no ancestor is read on a scroll, no listener added. A
  scroller taller than that grows with its content (a fill chain broken by a
  block box, or an `overflow-x-auto` wrapper, which computes `overflow-y:
  auto` too); its box cannot all show, so the window draws the rows of the
  part that does — its client box clipped by every clipping ancestor and the
  screen — the layout viewport, never the visual one pinch-zoom and the
  keyboard shrink (`web/internal/visible-span.ts`, `readVisibleSpan`), ± `OVERSCAN_PX`
  — read at mount in the same layout read as the scroller (the first commit
  is already bounded), then after layout (`afterLayout`, never in the event)
  on a scroll of the scroller, a clipping ancestor or the window, a window
  resize, and a resize of the scroller or a clip; a scroll that keeps the
  same rows re-renders nothing. The clips are found once per scroller
  (shared by its windows). Measured: Debug → Traces with the fill-pane gap
  re-opened drew 200 of 200 rows; Places' phone sheet 449 of 449.
  - **Scrolling goes to the box that really scrolls.** `scrollToIndex` (the
    hook's result — never `virtualizer.scrollToIndex`, which writes to the
    scroller alone) is virtual-core's own command while bounded, else
    auto-scroll's `scrollChainBy`: the delta that puts the row at `align` in the visible
    span, taken by the scroller, then each clipping ancestor outward, then
    the document, each within its range — only boxes the user can scroll
    (`overflow-y` auto / scroll), never a `hidden` one the user could not
    scroll back. `revealKey` uses it.
  - **What an unbounded scroller still costs**: its list scrolls through a
    box above it, and a row first drawn above the reader jolts it by its
    estimate's error (no scroller compensates). What moves the scroller
    inside its clip with no scroll and no resize of the scroller or a clip
    (a transform, a banner above it growing) is seen at the next scroll; the
    overscan covers moves up to 320 px. The clips are read once per
    scroller: an ancestor whose overflow changes later is not re-read.
  - **It is still reported**, once per window, as the host's layout bug:
    `unboundedOverdraw` checks each commit from the virtualizer's numbers and
    `screen.height` (no layout read; blind to pinch-zoom and the keyboard) —
    scroller taller than the screen AND the rows its whole box spans more
    than two screens plus overscan — and emits into
    `unboundedWindowReportSink` (`reports/unbounded-window` files it, keyed
    by the list's pane and UI-context origin). Never `reportError`: an error
    event in a click's dispatch toasts the user, and every window would share
    one crash fingerprint. jsdom's `screen.height` is 0: the check is off in
    tests unless stubbed; jsdom's `innerHeight` is 768, so a test stubbing a
    taller scroller to draw every row stubs `innerHeight` as tall. Pinned by
    `web/__tests__/unbounded-scroller.test.tsx`.

- **`offscreenSkipClass` — the browser's windowing for what stays
  mounted.** `content-visibility: auto` (+ a 0.5rem `overflow-clip-margin`):
  off screen, the box's content is not styled, laid out or painted, but stays
  in the DOM. Only on a box sized from outside its content (a fixed height, an
  `aspect-ratio`) — a skipped box is sized as if empty — and whose content
  stays inside it (it contains paint). Gated on `@supports
  (overflow-clip-margin)`: WebKit lacks it, so there nothing is skipped
  rather than a pencil or focus ring clipped at a line's edge. Used by data-view's cover frame and
  card lines (data-view CLAUDE.md, "Row virtualization").

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Self-discovering windowed row renderer (@tanstack/react-virtual): renders only the rows intersecting the host's scroll viewport (+overscan) inside a full-height sizer, discovering the scroll container at runtime. Shared by data-view's list / gallery / icons views and data-table. A window whose scroller grows with its content draws only the part of it that shows (its box clipped by every clipping ancestor and the screen, followed through their scrolls; useVirtualRows' scrollToIndex scrolls the box that really scrolls), and the layout bug is reported through unboundedWindowReportSink. Plus offscreenSkipClass: content-visibility: auto for a mounted box sized from outside its content (a fixed-height line, an aspect-ratio cover), so the browser skips styling it while off screen.
- Web:
  - Uses: 21 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/dom/auto-scroll` ×5
    - `primitives/dom/after-layout` ×3
    - `primitives/css/ui-kit` ×2
    - `primitives/dom/element-size` ×2
    - `primitives/dom/focus-group` ×2
    - `primitives/css/coords.Placed`
    - `primitives/css/viewport-overlay.describeElement`
    - `primitives/dom/box-presence.generatesBox`
    - `primitives/dom/page-styles.usePageStylesApplied`
    - `primitives/latest-ref.useLatestRef`
    - `primitives/ui-context.lineageOrigin`
    - `primitives/virtual-rows/row-fold.useRowFold`
  - Exports (types):
    - `UnboundedWindowFault`
    - `UseVirtualRowsOptions`
    - `UseVirtualRowsResult`
    - `VirtualRowsProps`
  - Exports (values):
    - `offscreenSkipClass`
    - `unboundedWindowReportSink`
    - `useVirtualRows`
    - `VIRTUAL_ROWS_OVERSCAN_PX`
    - `virtualKeyProps`
    - `VirtualRows`
- Cross-plugin:
  - Imported by:
    - `apps/sonata/notation`
    - `primitives/data-table`
    - `primitives/data-view`
    - `primitives/data-view/gallery`
    - `primitives/data-view/icons`
    - `primitives/data-view/list`
    - `primitives/icon-picker`
    - `reports/unbounded-window`
- Exemptions:
  - Exempts itself from: `react-compiler:no-silent-skips` — `web/internal/virtual-rows.tsx`, `web/internal/use-drawn-virtualizer.ts` (sanctioned)
- Sub-plugins:
  - **`row-fold`** [exempt] — Disclosure motion for flat lists: useRowFold — given the rows and the open keys they were flattened under, rows a disclosure reveals grow in, rows it hides fold out (kept drawn until gone) and the…

<!-- AUTOGENERATED:END -->
