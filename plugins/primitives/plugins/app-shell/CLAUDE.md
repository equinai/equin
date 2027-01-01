# app-shell

## Sidebar nav entries: `opens` (data) xor `onClick`

A nav entry (`AppShellSidebarNav`) says what a click does in one of two arms:

- **`opens: opensPane(pane, params)`** — a pane, as data. The shell opens it as
  the route root AND marks the row active (`SidebarMenuButton isActive`) while
  the route's root pane is that pane with those params (entries opening one
  pane with different params are each lit only on their own), so the current section is highlighted
  with nothing to keep in sync. Prefer it whenever the entry opens a pane.
  An entry opening the app's index pane (`appIndex`) is active at the bare
  root, and only while nothing but companion panes follows the index — it
  heads the chain of every pane parented on it, which would otherwise keep
  the landing entry lit beside the one actually open.
- **`onClick`** — anything else. Never highlighted: a callback cannot say where
  it goes.

The row's geometry (height, padding, icon size, icon gap, label weight) and the
panel width are the `ui/tokens/sidebar-metrics` theme tokens; the icon wears
`--sidebar-icon` at rest and the row's text colour on hover / when active.

**A row's count is data, never a node.** A nav entry takes `useCount` (a
`CountSource`: a hook answering a `ResourceResult<Counts>`), a pane section
(`SidebarPaneSection`) takes the read itself, `count`, and a tree row
(`TreeRowChrome`, the tag tree's rows) takes `count` (a `Counts`). There is
no `trail` slot: the row draws the count itself, through
[`nav-count`](plugins/nav-count/CLAUDE.md), so a theme's count settings reach
every sidebar count and none can be an app's own component. `Counts` is a
number, a `{ n, tone?, label? }`, or a list of them (an empty list draws
nothing); a `tone` is `plain`, `attention` (the one count to look at — an
inbox's) or `live` (a running count, led by the live dot). Loading draws
nothing, a failed read a destructive `!` with the error as its title.

The theme owns the look — sidebar-metrics: the type pick
(`sidebarCountRole` / `Emphasis` / `Family`), box (`sidebarCountHeight` /
`sidebarCountPad`) and, for an `attention` count, `sidebarCountAttentionRole` / `Emphasis` / `Height` / `Pad` / `Radius`; sidebar-palette: `sidebarCount` /
`sidebarCountForeground` and `sidebarCountAttention` /
`sidebarCountAttentionForeground`. Unset, every count is the bare number in
faint compact type (`<Text variant="count" tone="faint">`), and an attention
count is the same; a mock's amber Inbox pill beside plain numbers sets the
attention fill, box and emphasis only.

## The icon rail: every sidebar has a narrow form

On a desktop surface narrower than 800px (`SIDEBAR_RAIL_BELOW_PX`, ui-kit
`components/sidebar-rail.ts`) the sidebar is an **icon rail**: one glyph wide
(`--sidebar-width-icon`, 48px), and the full sidebar **peeks open over the
content** — the gap stays a rail wide, so the content never moves. A phone
keeps its drawer.

- **Chosen by the sidebar's own surface width**, never the viewport: a
  desktop-mode window or a split view is narrow on a wide screen. The resting
  geometry is CSS — a container query on `SidebarProvider`'s box
  (`@max-[800px]/sidebar-surface:`), so a narrow surface paints the rail from
  its first frame; the provider's measured width (`sidebarFormFor`) only drives
  the behaviour (the peek, the toggle). The two spellings of 800 are pinned
  together by `sidebar-rail.test.ts`. Before this, a hand-narrowed desktop window got neither the
  panel (hidden below `md` by viewport) nor the drawer (phones only): no sidebar.
- **What opens the peek** (`useRailPeek`): hover (after 120ms; released 280ms
  after leaving), keyboard focus inside, the toggle (and mod+b) — pinned until
  toggled again, Escape, a press outside or a link followed in it. It **stays
  open while a popup opened from inside is open or focused**: React's pointer
  and focus events bubble through portals, so moving onto a row's menu is no
  leave, and `PopupOpenScope` holds it too. A click's leftover focus does not
  hold it (pointer modality).
- **One tree, restyled, never remounted.** The sidebar's inner box is the
  `nav-rail` container (`data-nav-rail`) the `rail:` variant queries
  (`app.css`): narrower than 5rem — the rail at rest — it draws its rail
  cells (below); peeking, the box is the full width and everything
  draws in full. The sidebar root carries `data-rail="rest" | "peek"`; the
  peek widens the container (`group-data-[rail=peek]:`), never the gap.
- **Every form shows from the same row.** A region's list is the same rows in
  the same order in every form, and its scroller keeps the row at its top edge
  across a form change (the sidebar's scrollers are owned: the scroll
  owner keeps the row on screen through the width change): the forms lay out what lies above
  that row differently (a heading is a hairline in the rail), so an offset kept
  in pixels showed another part of the list collapsed than expanded. Nothing
  for a region to do: its rows are rail cells already.
- **The rail owns its geometry: rail cells** (ui-kit
  `components/sidebar-rail-cell.tsx`, rules in `app.css` "THE ICON RAIL'S
  GEOMETRY"). At rest, every glyph is a rail cell (`data-rail-cell`): one
  square of `--sidebar-rail-cell` (sidebar-metrics, default the row height)
  centred in its line (auto margins), its content centred in it (a grid),
  its corners and so its pill (the hover / active fill) that square. No box
  in the rail has an inline padding, margin or border (one rule over the
  whole rail, `!important` in `base`), so no class, wrapper or region padding
  can move a cell off the axis or change a pill's size.
- **Only cells are drawn (opt-in).** At rest, a box that is no rail cell,
  lies in none and holds none is not drawn (`display: none`): a heading's
  words, a count, an empty state, an address next to an avatar, a "New"
  button are absent there without saying so — nothing to remember. Every box
  that holds a cell spans its line and stacks what it holds whatever its own
  layout (a flex row becomes a stretched column), and each cell centres
  itself by its auto margins: a wrapper shrunk to a cell at a row's start, or
  two cells side by side, cannot move it. A holder keeps its
  own `display`, so one hidden on purpose (a full-form piece beside its
  `hidden rail:contents` rail look, a folded section kept mounted) stays
  hidden. The sidebar sorts its boxes on the DOM (ui-kit `useIconRail`, at mount and then once per frame through
  `watchMutations`, before paint: `data-rail-holds` / `data-rail-off`), because CSS could only ask
  "holds a cell" with an unanchored `:has()`, which `css:no-unanchored-has`
  refuses for its restyle cost. A box laid out but never drawn spreads
  `railSpaceProps`: its height kept, nothing in it painted, an observer on it
  answered (a windowed list's spacer in data-table and `VirtualRows`, a
  DataView's page placeholders, the paging sentinel). A region with no cell
  yet but a sentinel is therefore still laid out, so its first page is
  read in the rail as in the full sidebar.
- **Not known yet and failed are drawn**, by the primitives every region
  draws them with: every list-shaped `Loading` variant is, in the rail, one
  spinner cell, and every failure drawn by `Placeholder tone="error"` /
  `ResourceErrorInline` (`block`, `inline`) is the error mark — never draw a
  second rail-only copy of it beside. A region
  that draws its loading or failure some other way (a hand-written spinner,
  a `Placeholder` saying "Loading…") is not drawn at rest — and, in a
  region declared `rail: "cells"` with nothing else to draw, is filed as a
  `no-cell` fault (below).
- **What is still expressible**, `useIconRail` measures on every layout
  and content change of a resting rail and files as a `rail-cell-fault`
  report (`reports/rail-cell-fault`): a cell or a holder placed by its own
  positioning or grid template (absolute offsets, a transform, a second grid
  column — kept, as windowed rows and tables place themselves that way), and
  text written straight into a holder (a text node is no element, so CSS
  cannot hide it), and a region declared `rail: "cells"` that draws
  something but holds no cell, rule, space or known-empty list (`no-cell`,
  below). Sort and guard are one pass, sort first: the guard only measures
  a rail whose marks are written (a box mounted under a resting rail is laid
  out unsorted for one read, which never paints).
  - Cells come from the primitives: `SidebarMenuButton`, `Row size="nav"`,
    `TreeRowChrome` (tree, list and tag-picker rows), data-table outline rows,
    the app launcher. `rail="none"` (Row, TreeRowChrome) makes a full-sidebar
    action that is not a place to go ("More", "+ New view", "New tag") no
    cell, so it is not drawn there. Inside a cell, the primitive says how its
    own content reads (`rail:sr-only` names, `rail:hidden` chevrons and
    actions); `SidebarMenuButton` takes every child after its first glyph out
    of the layout.
  - A custom glyph: spread `railCellProps` on the element that is its pill (a
    button: Mail's Compose), or wrap a pill-less glyph (an avatar, a meter, a
    loading or error mark) in `SidebarRailCell`. Draw only the glyph inside
    it: what a cell holds is drawn.
  - A heading or group break: `SidebarRailRule`, a cell-wide hairline in the
    rail, nothing in the full sidebar.
  - Never write `rail:` padding, width, justify or radius on a region or a
    row, nor `rail:hidden` outside a cell: the rail decides them, by design.
- **Every framing** (`ui/sidebar-framing` flush / floating / inset) gets it:
  it lives in ui-kit's `Sidebar`.
- **The brand** is its `header` form throughout; in the rail the launcher
  alone (a rail cell; the name, no cell, is not drawn).

### One rail path: a region is its own rail form

Nav entries (`AppShellSidebarNav`) collapse to their icon by themselves. A
custom region (`AppShellSidebarComponent`) is drawn as **its own tree in both
forms**. There is no field to give a second component for the rail, so a
region's rail can never be a copy of its list with its own read, order or
grouping that drifts from the full sidebar.

A region **says what it draws in the rail**: `rail` is required (a type
error to forget), and only says which, never how:

- `rail: "cells"` — its tree, of which the rail draws the cells (below).
  Every region today is one.
- `rail: "none"` — nothing at rest, cells included (ui-kit `useIconRail`
  takes the whole region off); the peek draws it in full. For a region with
  no place to go or state to show in one glyph.

A region declared `"cells"` that, in a resting rail, draws something but
holds no rail cell, rule, space (`railSpaceProps`) or known-empty list
(`railEmptyProps`) is filed as a `rail-cell-fault` report, cause `no-cell`
(`useIconRail`, the element being the region's first, its title in the
report). "Settled" is no timer: each state a region shows is in the same
commit as the region, drawn by a primitive in the rail — not known yet is
`Loading`'s spinner cell, a failure the error mark, rows not read yet a
space, a list read and empty the DataView's `railEmptyProps` mark (a
`hideWhenEmpty` section hidden while loading draws `RailLoadingMark`, hidden
empty the same mark) — so
every frame the rail lays out is checked as it is. A region that draws no
element at all (not mounted, a lazy body, nothing to show) draws nothing in
either form and is not checked. The shell renders each region inside
ui-kit's `SidebarRailRegion` (a `contents` box carrying the declaration). Places' and Conversations' rails
did until 2026-12-04: research/2026-12-04-primitives-sidebar-rail-one-path.md.
Its glyphs are rail cells, its headings `SidebarRailRule`; nothing else is
drawn there (the rail-cell model above).

The primitives a region is built from carry its rail form:

- **Rows.** A `Row` drawn in a sidebar panel is a rail cell — `size="nav"`,
  or any size in a DataView list there. Its body is `sr-only` (it still names
  the row) and its actions are hidden. `rail="none"` makes it no cell, so it is not drawn in the rail.
- **Lists are DataViews**, and a DataView in a sidebar is its own rail form:
  - a section head is a `SidebarRailRule` (`ViewSection`);
  - a list row is its lead glyph;
  - an outline table is one column of its first cell's glyph (data-table;
    its header is not drawn);
  - the fold line, the empty states and the paging notice are not drawn;
  - a failure (the body's error state, a page that could not refresh, a
    page that could not load) is the error mark: one rail cell, its words
    for a screen reader, its Retry the mark itself. Every error drawn by
    placeholder's `Placeholder tone="error"` or `ResourceErrorInline`
    (`block` and `inline`) is; a Placeholder's remedy is its `action`, never
    a `Button` beside it (the guard still files one that is).
  - a loading state (the body's skeleton, the paging footer's "Loading…",
    the not-known-rows tail's "Checking N rows…") is one rail cell, the
    spinner: loading's `Loading` draws it for every list-shaped variant.

  The user's order, sections, filters and folds are the list's, by
  construction. Rows need a lead glyph (a `lead` field, an `icon`,
  `renderLeading`); without one they would be empty pills.
- **Sections.** `SidebarPaneSection` draws its heading as a `SidebarRailRule`
  in the rail (its words and "+" are the peek's).
- **The fold is the list's in both forms.** A section folded in the full
  sidebar is its rule alone in the rail (`ViewSection`, `SidebarPaneSection`).
  So the rail is never longer than the list it draws: whatever brings a row
  up in the full sidebar brings it up in the rail (folding the sections above
  it, filing it, a view or a filter).
- **A record with a status** leads with a mark that changes form under
  `rail:`. In the full sidebar it is the dot. In the rail it is a glyph that
  says WHICH record, wearing that dot, because a bare dot would not:
  - `SidebarStatusMark`: a Deploy site or server, as its monogram;
  - the Conversations list's `SidebarConversationDot`: the conversation's
    avatar.
- **Non-list content** says how it reads in the rail with `rail:` on its own
  pieces, in one component. Words need nothing: no cell, not drawn. A rail look is drawn
  beside the full one under `hidden rail:contents`, from the same read, in a
  `SidebarRailCell`. Examples:
  - File explorer's storage meter: its bar, and a `RingMeter` in the rail;
  - the Claude account foot: its avatar alone, its week as a ring above it.

Rows stay in the tab order. Keyboard focus inside peeks the rail, and the
focused row is the same element in both forms, so the focus stays on it as
the sidebar widens.

**Declared once, then checked.** A region that draws a label of its own and
does not adapt it needs nothing: the label is no cell, so the rail does not
draw it. Its one declaration is `rail`; what is still expressible (text
straight in a box that holds a cell, a box that positions a cell off the
axis, a `cells` region with no cell) `useIconRail` (above) files as a
`rail-cell-fault` report, whatever spelling the region used.

Examples:
- Mail's sidebar: nav Rows and the tag picker.
- Deploy's Sites and Servers: `SidebarPaneSection` + `SidebarStatusMark`.
- Pages: its Search field and New page / Trash rows are `Row size="nav"`, so
  a click in the rail still acts; its page tree is a DataView in sections.
- File explorer's Places: a DataView list.
- The agent manager's Conversations: the DataView switcher. Queue and History
  rows lead with the conversation's avatar in the rail; the view-switcher
  header is not drawn (no cell).

## A strip of your own in the sidebar: `SidebarStrip`

The sidebar's region (`part-sidebar`) pads nothing and says its inset is owed,
so rows' hover fills run wider than the text. A `SidebarMenu` and a DataView
pay it themselves. Content an app writes straight into `sidebar` (a search
field, a switcher, one loose row) goes in `<SidebarStrip>`: it pays the
sidebar's inset and states no number. `lead` is the room above it: `none`
(default), `item` (it follows a row) or `group` (it follows a group). Feature
code writes no placement or padding class for this.

## The brand: one `AppShell.Brand`, never a `header` prop

`AppShellLayout` takes no header. The top-left brand is the single
`AppShell.Brand` contribution (`{ component: ComponentType<{ form }> }`,
today `apps-core/app-launcher`), so every app shows the same one by
construction and the shell stays ignorant of what it is. The shell decides
where it goes:

- **with a sidebar** — `form="header"` heads the sidebar (the framing's
  `header`);
- **without a sidebar** — `form="icon"` is the leading edge of the top chrome:
  `SurfaceChromeContext.leadingControl` (the first pane header, where the
  sidebar toggle would sit), or the chrome toolbar's first item when one
  renders.

No contribution → nothing is drawn and no empty header is reserved. An app
whose chrome bar is its own rather than `AppShellLayout`'s renders
`<AppShellBrand form="icon"/>` at that bar's leading edge.

Its look is the theme's, never app code: the header's mark sits in a tile —
sidebar-metrics `sidebarBrandTileSize` / `sidebarBrandTileRadius` (defaults
the control button's box), `sidebarBrandMarkSize` (the glyph), sidebar-palette
`sidebarBrandTile` / `sidebarBrandTileForeground` (defaults `transparent` /
`currentColor`: no tile) — and the name is the `sidebarBrandName*` pick
(default the bold label). A mock's 28px amber tile with a dark glyph is
`sidebarBrandTileSize: "28px"`, a radius, and the two colours. The mark itself
is the app's (`Apps.App({ mark })`, else its icon).

Every mounted `AppShellBrand` is recorded against its surface (the tab id from
`surface-id`); `useBrandDrawnOn(surfaceId)` answers whether a surface shows the
brand, so global chrome that stands in for it (the solo-mode floating launcher)
reads what is on screen rather than a per-app flag.

## A bar for the whole app: `bottomBarSlot`

A row that belongs to the whole app rather than one pane (Jukebox's player
bar, which keeps playing across views) is the app's **bottom bar**: the app
hands `AppShellLayout` a `bottomBarSlot` (`RenderSlot<AppShellBottomBarItem>`,
`{ component }`) and the shell places it. No app lays one out itself.

- It spans the app's full width, under the sidebar and the panes, so it does
  not move when the sidebar collapses to the rail or peeks.
- Every sidebar framing gets it the same way: the shell lays the framing and
  the bar out as one column, the framing above. The sidebar is placed in its
  provider's box (ui-kit `Sidebar`: `absolute`, the provider `relative`), so
  flush, floating and inset sidebars, the rail and its peek all end above the
  bar. On a phone the drawer (a sheet) covers it like the rest of the page.
- "Full width" is the app's own box: embedded in a pane or in a window, the
  bar spans that box.
- With no contribution (or no slot) nothing is drawn and the frame is exactly
  as without it.
- **Its look is the theme's** (`bottom-bar-region bg-bottom-bar`, ui-kit `app.css`): the
  row's fill is color-palette `bottomBar`, and the sub-pane strips in it
  (`Bar tier="subpane"`) take density `bottomBarPadX` / `bottomBarPadY` as
  their padding in place of `subpanePadX` / `subpanePadY`, and density
  `bottomBarRuleTop` / `bottomBarRuleBottom` as their hairlines. A mock's
  filled, padded player band ruled off the panes above is five theme values
  (the rules `1px` / `0px`); no other strip moves. Defaults: transparent,
  the sub-pane strip's own pads and its bottom hairline, so an app whose
  theme says nothing draws what it always did.

## A search at the top: `searchSlot`

An app whose one way in is a search over everything it holds (Jukebox's
songs, artists and tags) hands `AppShellLayout` a `searchSlot`
(`RenderSlot<AppShellSearchItem>`, `{ component }`) and contributes a
component drawing [`top-search`](plugins/top-search/CLAUDE.md)'s
`<TopSearch>`. The shell draws the **top strip**:

- A row over the content (top-search `topStripH`), the search centred on the
  content, never the window, so opening or closing the sidebar does not move
  it. It reserves the floating action bar's room on both sides.
- In an app with a sidebar, on a surface under 800px (where the sidebar is the icon rail, or a phone's
  drawer) centring gives way to width: the field takes all between the toggle
  and the bar's room. Under 40rem of strip, the results panel spans the strip.
- The content area is its own stacking context, so the results panel never
  covers the sidebar peeking open.
- It stands in for the header row of the pane leading the surface when that
  row would carry only the title (`SurfaceChrome.topStrip`, read by
  `PaneChrome`): nothing to go back to and no header item but the title. The
  page under the strip draws its own title. A child pane (Back, ×) and a
  pane with header actions keep their row.
- The sidebar toggle is in the sidebar's brand row while the full panel is
  shown or the rail peeks (the peek covers the strip's own), and at the
  strip's start otherwise (closed, the rail at rest, a phone).
- No fill and no rule at rest; its hairline fades in as the page scrolls,
  read off the pane's own scroll (a scroll timeline the pane declares).
- Drawn from the first frame whatever the search's load state, so the page
  under it never moves.

Mail's top search is not this strip: it is its threads list's own DataView
toolbar (it filters that one list), while the strip searches the whole app
and answers in a panel.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Universal app shell: opt-in sidebar + opt-in toolbar chrome wrapping an app-supplied main-area layout renderer (children). With neither slot it collapses to a transparent full-surface host.
- Web:
  - Slots:
    - `AppShell.Framing`
    - `AppShell.Brand`
  - Slot contributors:
    - `AppShell.Framing` ← `ui.sidebar-framing`
    - `AppShell.Brand` ← `apps-core.app-launcher`
  - Uses: 55 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/css/ui-kit` ×19
    - `primitives/pane` ×5
    - `primitives/collapsible` ×3
    - `primitives/app-shell/nav-count` ×2
    - `primitives/css/fill` ×2
    - `primitives/css/spacing` ×2
    - `primitives/css/status-dot` ×2
    - `primitives/css/text` ×2
    - `primitives/slot-render` ×2
    - `ui/icons` ×2
    - `primitives/avatar.Avatar`
    - `primitives/bar.Bar`
    - `primitives/css/center.Center`
    - `primitives/css/clip.Clip`
    - `primitives/css/column.Column`
    - `primitives/css/line.Line`
    - `primitives/css/pin.Pin`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/script-var.defineScriptVar`
    - `primitives/css/scroll.Scroll`
    - `primitives/css/yield.yieldClass`
    - `primitives/dom/auto-scroll.KeptScrollContent`
    - `primitives/dom/scroll-reveal.focusElement`
    - `primitives/scope/surface-id.useSurfaceTabId`
  - Exports (types):
    - `AppShellBottomBarItem`
    - `AppShellBrandForm`
    - `AppShellSearchItem`
    - `AppShellSidebarComponent`
    - `AppShellSidebarItem`
    - `AppShellSidebarNav`
    - `AppShellToolbarAction`
    - `AppShellToolbarComponent`
    - `AppShellToolbarItem`
    - `BrandContribution`
    - `FramingContribution`
    - `SidebarFramingProps`
    - `SidebarNavTarget`
  - Exports (values):
    - `AppShell`
    - `AppShellBrand`
    - `AppShellLayout`
    - `opensPane`
    - `SidebarItem`
    - `SidebarPaneSection`
    - `SidebarStatusMark`
    - `SidebarStrip`
    - `useBrandDrawnOn`
    - `useRecordBrandDrawn`
    - `useSidebarDrawnOn`
- Cross-plugin:
  - Uses tokens: 23 vars — full list in [REFERENCE.md](./REFERENCE.md)
    - `ui/tokens/density` ×7
    - `ui/tokens/sidebar-metrics` ×5
    - `ui/tokens/top-search` ×5
    - `ui/tokens/sidebar-palette` ×4
    - `ui/tokens/color-palette --bottom-bar`
    - `ui/tokens/shape --spacing`
  - Imported by: 44 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `apps` ×33
    - `tasks` ×4
    - `conversations` ×3
    - `apps-core` ×2
    - `stats`
    - `ui/sidebar-framing`
- Core:
  - Exports (types): `SidebarFramingProps`
- Sub-plugins:
  - **`nav-count`** [exempt] — The one count a row draws at its end ("Inbox 12"), from data: NavCount draws Counts (a number, a Count — n, tone plain | attention | live, label — or a list), LiveNavCount a read of them (nothing…
  - **`top-search`** — An app's one search for the app shell's top strip (AppShellLayout searchSlot): TopSearch — the pill field (`/` to focus, ↑↓ ↵ Esc) and the results panel under it (sections with a heading and count…

<!-- AUTOGENERATED:END -->
