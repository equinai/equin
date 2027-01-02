# list

The **list** view child of the `data-view` primitive. Contributes one
`DataViewSlots.View("list")` entry: a compact, single-row-per-item dense list
rendered through the shared `FieldDef` schema. Suited to narrow master columns
where the chunky gallery cards and the wide multi-column table don't fit.

## What it renders

Each item is one `Row` (the `row` primitive), so the active-row affordance,
hover-revealed trailing actions, and leading icon slot all come for free:

- **leading slot** — the field placed in `lead` (data-view CLAUDE.md,
  "Placement"), drawn as a glyph → `Row`'s `icon` slot (a state's option
  glyph, an avatar, a log's time). None → the row's **cover thumbnail**
  (below).
- **selection** — `selected = rowKey(row) === selectedRowId` → `Row` maps it to
  `bg-accent` (the same highlight a tree row uses). Baked in from the start.
- **click** — `onRowActivate`.
- **hover** — pointer enter/leave reports the row to `rowHover`, and the row
  it holds (read per row, `useIsHovered` in `ListEntry`, so a hover
  re-renders two rows, never the list) keeps `Row`'s own hover paint
  (`bg-hover-fill`) while another surface hovers it (its map pin). The default row chrome only.
- **item actions** — `useItemActionZones(itemActions, { hasPersistentSlot:
  false, hasPrimarySlot: <has thumbnail> })`: every cluster action (persistent
  zone included) in `Row`'s hover-revealed `actions` slot — list actions are
  **hover-only**, a reserved trailing region would take width from the title in
  the narrowest surfaces. The primary action sits over the thumbnail (below);
  without one it joins the hover cluster.

### Checkbox multi-select (`selection`)

With `DataViewRenderProps.selection` (data-view CLAUDE.md, "Checkbox
multi-select") the list mounts the `multi-select` provider over its rows as
painted (`paintedKeys`: each section's entries, attached rows after their
parent) and draws:

- **a box per row** (`SelectionBox`, in `Row`'s `lead` — outside the row's
  control, so no nested button; its press never activates or drags the row;
  shift-click adds the range). Over a `renderLeading` glyph (an avatar) the box
  shares the glyph's box and swaps with it; otherwise it takes a slot of its
  own ahead of the glyph or the disclosure, its width always reserved. Hidden
  at rest, shown while the row is hovered or holds focus (the row box's
  `group/row-actions`), and on every row while anything is selected.
- **the checked tint** (`CheckedTint`: `bg-primary/8` behind the row, under
  its own hover and selected fills). Box and tint subscribe themselves, so a
  check re-renders them, never the memoized row.
- **the `SelectionBar`** — before the rows (`bar: "top"`) or after them
  (`"bottom"`, the floating pill), with the surface's `bulkActions`.
- **Escape clears** (`useClearOnEscape`, a surface shortcut of the list's
  region, registered only while something is selected; it yields to text
  fields).

Without `selection` nothing of this is drawn (no box, no slot, no provider).
Pinned by `web/__tests__/multi-select.test.tsx`.

### Cover thumbnail

When the surface is covered (`resolveCover(visibleFields, props.cover)`: the
`DataViewProps.cover` accessor → `FieldDef.cover` → the first `media` field)
and **no explicit leading visual** claims the slot, each row's leading slot is
`<CoverFrame size="thumb">` of its cover — a coverless row a blank frame, so
every row keeps one height (`--cover-thumb-h` + the row padding; the row grows
past a plain text row). The cover field is then the picture, never also a body
term. The precedence is per surface, decided once (`resolveListLeading`):

1. a field placed in `lead` — it always wins, and the cover field stays an
   ordinary body term;
2. else the cover thumbnail;
3. the tree chrome (`rowChrome: "tree"`) never draws one — its icon box is a
   tree row's glyph.

**The primary action** (zone `"primary"`, e.g. Play) is centred over the
thumbnail, revealed by the row's hover and painted at rest while active
(`primary.atRest` / `primary.revealed`). It cannot live inside the thumbnail:
the icon slot is inside an activating row's own `<button>`. So
`PrimaryOverThumbnail` (data-view web, shared with the soft table's
`PrimaryActionSlot`) draws it as the row's SIBLING, on a click-through ghost
of the row's line (`Layer as={Line}` with the row's `p-row`, one
`size-cover-thumb` cell first) — the cell lands on the thumbnail by
construction, not by measured offsets. The wrapper is the `row-actions` hover
group; `RowActions` keeps a press on the action from activating or dragging
the row. A row without a primary action gets no wrapper (markup unchanged).

### Tree row chrome (`rowChrome: "tree"`)

`ListViewOptions.rowChrome: "tree"` draws every row through the tree
primitive's `TreeRowChrome` at depth 0 instead of `Row` — its height
(`treeRowH`), indent, icon box, hover, selected tier and action cluster. It is
for a flat list shown beside a tree of the same records (Pages' Favorites over
its page tree), so the two rows match by construction rather than by two
hand-tuned looks. A row in this chrome is one label line: the title — its
read rendering, never the click-to-edit cell, since the label is the row's
navigation target and the editor's affordance is taller than a tree row —
truncates and every other body field is a rigid inline cell after it (as a nested
table's outline row draws its secondary fields); `lines` does not apply. Manual order, windowing
and item actions work as in the default chrome. `labelClassName` (both
chromes) is the per-row title class, the nested table's option of the same name.

### No row chrome (`rowChrome: "none"`)

For rows that are their own surface (Flashcards' deck cards, each a raised
card that opens in place): the row is `renderRow`'s body alone, in a box
carrying `data-row-key` under its `LiveRowScope` — no `Row` padding, hover,
selection tier or action cluster. The body spaces itself. Everything only the
chrome draws is refused (thrown): a missing `renderRow`, `detail`, `frame`,
item actions, checkbox `selection`.

### Placement-driven body

The row draws the view's placement (`usePlacement(…, LIST_SLOTS)`; data-view
CLAUDE.md, "Placement"):

- **`title`** → the title (`Text variant="label"`, truncating), then the
  **`afterTitle`** marks as rigid cells right after it.
- **`line2`** → the muted subtitle run (the `listSubtitle` pick, caption unless
  the theme picks another; truncating), joined with `·` — but see "Chips are
  not middot-ed" below. On one line, what sets it apart from the title is the
  theme's `listSubtitleLead` (` · ` by default, or space alone). A term whose value
  is empty (`isFieldValueEmpty`) is **left out of the run**, separator and all.
  The row is two lines when `line2` holds anything (`lines`, below).
- **`trail`** then **`edge`** → an always-visible trailing region, right of the
  title/subtitle and **before** the hover actions. Each field sits in an
  **aligned slot** (`use-slot-widths.ts`: the widest that slot has been on any
  row, as a CSS variable on the list root, grow-only, reset when the trailing
  field set changes), spaced by `listSlotGap`; the edge field is last, in
  `listTimeInk`. The trailing cell never shrinks, so its fields **give way
  whole** instead: measured on a row (the room from the title's start to the
  line's end, the same whatever shows), they drop in the table's column drop
  order (`dropOrderOf` → data-table's `fitAlignedColumns`, `stacked` for a
  two-line row's column) until the title keeps 6rem. A dropped field's width
  stays measured, so it comes back once the row is wide enough again.
  The measures (one per slot and per row's line) only READ and record what
  they owe; one flush per list per after-layout pass reads the budget once
  and then writes the variables (`afterLayout`'s write). A measure that wrote
  its variable — a restyle of the whole list — before the next row's read
  forced one style recalc per row (~1 s on four grouped lists).
- **quiet terms, elided common values** — the body is wrapped in data-view's
  `FieldPresentationProvider` over the subtitle + trailing fields: chip-typed
  values draw `● label`, and a value ≥ 60% of the rows hold is left out (a
  subtitle term dropped with its separator, a slot left empty at its width).
  See the data-view CLAUDE.md ("Quiet rows and common-value elision").
- **row tone** — `DataViewRenderProps.rowTone` tones the **title** in both row
  shapes, through the shared `rowToneClass`.

### Chips are not middot-ed

` · ` is punctuation between two pieces of text; two chips already carry their
own boundary. So the run draws ` · ` **only between two adjacent non-chip
terms**, and separates a chip from its neighbour by spacing alone. The title
seam follows the same rule, since on one line the title is just the run's first
term.

The run is data-view's shared `SubtitleRun` (+ `drawnSubtitleTerms`), which
the soft table's stacked title cell draws too; `subtitle-extraction.test.tsx`
pins the list's markup against the pre-extraction code.

Which terms are chips comes from `useIsChipField()` — the same Cell registry
`resolveCell` consults, asked once per render (the schema is per-view, not
per-row). **This view names no field type**; `enum` and `tags` declare
`chip: true` on their own cell contributions. See the data-view CLAUDE.md
("An option carries its own presentation").

The spacing is a literal space **in the inline flow**, not a flex `gap`. The
whole run is inline content inside one truncating `<Text>` leaf — that is what
lets the subtitle ellipsize as a single leaf of the row's line — and a flex
container here would make each chip its own leaf and take the truncation with it.

### One or two lines (`options.lines`)

A row is **2 lines exactly when the placement puts a field on `line2`**, else
1. A surface may flatten it (`lines: 1`); there is no `lines: 2` — a second
line with nothing placed on it has no spelling.

`lines: 1` puts the title, its marks and any `line2` run on the row's own line
(`Row` composes `Line`: each `<Text>` ellipsizes on its own, an empty `<Fill>`
absorbs the slack, the trailing cell is a rigid leaf). `lines: 2` stacks the
`line2` run under the title inside a `Stack` (each `<Text>` asks for its own
`truncate`), the trailing cell beside it (below).

**A two-line row's trailing fields** (`options.stackedTrailing`):

- `"column"` (default) — one right-aligned column beside the stacked cell, a
  field per line. A row with more trailing fields than lines grows to the
  column's height: a tag chip over a date is ~50px of text beside a 34px
  thumbnail.
- `"slots"` — the one-line row's aligned slots (`TrailingSlots`, a chip
  starting its slot, each slot as wide as its widest row), on one line,
  centred beside the stacked cell after a `<Fill>`. The row keeps its lead's
  height: the **dense media row** of a mock (thumbnail · title over artist ·
  tags column · date column). The column captions caption its slots.

A dense media row is then all settings, no hand CSS: `place` the subtitle on
`line2` (`{ artist: "line2" }`), `stackedTrailing: "slots"`, and the theme's
density tokens — `coverThumbW` / `coverThumbH` (the thumbnail), `padRowY` /
`padRowX` (the row's padding), `rowGap` (thumbnail ↔ text) — with
data-view's `listSlotGap` between the trailing slots. The text ↔ trailing
room is the slack (at least 2 × `rowGap`, either side of the `<Fill>`): the
trailing cell is flush right, its slots aligned down the list. The density
tokens reach every `md` `Row` of the theme's scope; when only this list is
dense, set them in a sub-theme around it (`<Theme name={subThemeScope(…)}>`,
as the exhibit does). Exhibit:
`data-view/list-dense-media` (the mock's 72 × 40.5 thumbnail, 5 / 8px padding
and 14px gaps: a 50.5px row).

**Which fields appear (and their order)** follows the view's per-instance
`properties` — the placement hides what the list hides, and the user's order
is the drawing order inside each slot; filter and sort still use the full
schema. See the data-view CLAUDE.md "Per-view visible fields (Properties)".

When `options.renderRow` is set it owns the whole body instead, but is still
wrapped in the selectable/clickable `Row`.

## Keys

The list is a focus group of its rows (joining the DataView's): one Tab stop,
↑ / ↓ / Home / End along the rows as drawn — section after section, open
attached rows and open fold members in place, a collapsed section skipped,
windowed rows reached and the focused one kept mounted
(`VirtualRows.focusKeys`) — Enter / Space activate. Each row's stop comes from
data-view's `useDataViewRowStop` (fold rows too: their toggle is the
activation); a row that does not activate is no stop. A row's open detail
renders under `OutsideFocusGroup`. j / k (`stepKeys`) still step the
selection.

## Attached rows

Over a source with `attach` (data-view CLAUDE.md, "Attached rows") the list
declares `nestsAttach`: each entry's `children` are drawn indented under it
(`Inset l="lg"`, folding with `FoldMotion`), as siblings OUTSIDE the parent's
`ManualOrderRow` — a child has no rank, no drop row, and is never a drag
source. The parent's disclosure writes `attachExpandKey(key)`; open state comes
from `attachedChildrenOpen`.

**The disclosure is the tree's, in the glyph's place — never in the action
cluster.** A list holding attached rows (else one with `detail`) draws every
row's leading glyph
through the tree primitive's `TreeLeading` in `Row`'s `lead` slot, so the
theme's `Tree.Disclosure` variant decides the look (merged: the chevron
replaces the glyph on hover; column: a faint chevron box ahead of it), and the
row carries `TREE_ROW_GROUP`, the named hover group the variants read.
`ListViewOptions.disclosureVariant` pins the look for one list (the Queue pins
`"merged"`) without changing the app's other trees: it reaches the region host
as `TreeDisclosureProps.variant` (variant-region's `VariantRegionPin`), which
wins over the configured variant and throws on an id no variant matches. The
`lead` is outside the row's own `<button>` (no nested control) and
click-through (a press on the glyph at rest opens the row). The action cluster
keeps its hover reveal: it used to hold the disclosure and was therefore
painted at rest on every parent row, pin and `⋯` included. Under
`rowChrome: "tree"` the attached rows fold through `TreeRowChrome`'s own
disclosure.

## Fold rows

The list declares `foldsBy`: an entry carrying `foldGroup` (a fold by a
field, data-view CLAUDE.md "Fold by a field") is drawn by `FoldRow`
(`web/components/fold-row.tsx`) — an ordinary `Row`, its glyph where the
rows draw theirs (`Row`'s `lead` when their glyph shares it with a selection
box, else its `icon`; `foldBy.renderLeading`, else the value's
`DataViewIdentityGlyph`), then its quieter label, its count (`n+` while the
read can grow), the surface's `foldBy.renderSummary`, the first member's
trailing fields (the list's aligned slots) and a chevron — or, for a surface
drawing its rows itself, `foldBy.renderRow(group, { open })`, its body in the
rows' own layout, so the fold row lines up with them. A press opens or
closes it: the list holds ONE open fold row (its `foldGroupExpandKey(…)`) —
a single value, so two open fold rows have no spelling — kept as view state
of its place under the view's `keep` (owner `data-view.list.opened`, with
the one open `detailExclusive` detail): a reload or a remount gives it back,
a fresh visit (the place closed) opens with every fold row closed. Opening
one replaces the open one (and folds one held open by the selection, through
the selection's reveal); and a click away
closes it — on another row of the list, or on empty space of the list's
scroller, anywhere but inside the open group; a control outside the list
(the toolbar) and anything outside the scroller (a reader pane) leave it
open (`use-fold-dismiss.ts`, the group's box marked `data-fold-group`); open, its members are drawn
beneath it, indented, a hairline above each, folding with `FoldMotion` (no
rank, no drag), ending in "Open <value> as a view" when `foldBy.openAsView`
is given and the count is a lower bound — through `EntryMembers`
(`entry-members.tsx`), the one members path a row's `members` draws through
too (below). `foldBy.renderOpen` may put a body above them (`{ body,
members: true }`) or open onto the body alone (`members: false`). A member that LEAVES an open
group while the fold row stays (one marked done, a Done all leaving a
pinned member) folds away in place (`fold-members.ts`, `useFoldMembers`):
the section's `useRowFold` sees no row leave — the fold row survived — so
each member is its own `FoldMotion`, and one that left stays drawn closing
until its fold-away runs (`FoldMotion.onClosed`), the card and the list
under it following its height. Read as `useRowFold` reads a departure
(`detectDeparture`, only while the list's `query` holds; a member now drawn
as a row of the list is not leaving). A fold row whose members ALL leave
leaves the section and folds out there. **An open fold row is anchored**
(`FoldAnchor`, list-view): a fold row sits at its value's first row in the
read, so marking that row done (Mail: the bundle's newest mail) would move it
down to the next member's place, under the pointer. When a fold row opens,
the list keeps a copy of the row it stands at (its anchor) and hands it to
`useDataViewSections` (`foldAnchor`): laid out among the rows by the view's
order (its sort, its manual rank, else the live read's `readOrder`), it is
where the value's fold row goes while open — its rows leaving or arriving
(above it too) never move it, and it is the same fold row throughout, so a
member leaving folds away inside it. Set and dropped while rendering (the
moved frame never paints); closed, the row takes its read place. With no
order to lay it out by (in memory, unsorted) nothing is anchored. It leaves
once its value has no rows: a gathered fold's loaded rows (`foldByValue`), a
headed fold's own read (`useMembersRead`, held by the list for the open
value — `MembersReader` — and handed to the row), since Mail draws a Done
at once and the next head comes with the server's answer, a moment the
list's read holds no row of the value: the anchor stands for it then. `foldBy.renderActions(group, drawn)`
is its hover cluster, `drawn` the members it draws — none closed (`Row`'s `actions`; a press on one never toggles the row). A
fold row is no row to select, step to (j / k), rank or drop on. **An open
fold row stays pinned** while its members scroll under it — at the same
`OPEN_ROW_TOP` as an open detail's row (under its section's header, else the
toolbar) — until the group scrolls past (the group's box is its containing
block). Open, it keeps its members' pages live wherever the list is
scrolled (`reportFoldedRows`, data-view CLAUDE.md "Fold by a field"), so it
is never re-placed or shrunk by a page released under it. Its card (the group's own, or the section frame's piece) clips with
`Clip`'s `stickyThrough` (`overflow: clip`, no scroll container), so the pin
reaches the list's scroller.

**Open, the group lifts** (the bundles of prototype proto-1790119804-gjtv,
`web/components/fold-lift.ts`): it stands out of the list as a card of its
own — a step wider on each side, a step of room above and below, rounded all
round, `shadow-md` — margin, corners and shadow moving together over 180 ms
(`ease`; none under reduced motion). Under `frame: "section"` the section's
card is painted piece by piece (each entry its own `Surface`: the first
rounds the top, the last the bottom, a hairline between two), so the open
group leaves the card and the pieces either side round the corners it
leaves; elsewhere the group is its own card, ghosted while closed.

## Row members (`members`)

`options.members = listMembers({ read, rowKey, renderRow, fields?,
renderLeading?, leadAlign?, bodyControls?, itemActions?, rowActivation?,
body?, selectedOwner? })` — each
row opens in place onto rows of ANOTHER collection (a parcel's mails), read
live while it is open: `read(row)` is a `DataViewMembersRead` (data-view
core's `membersRead(collection, { where, orderBy })`, checked against the
collection's columns), read by `useMembersRead` in `MembersReader` — mounted
by the list for the one open row and held there (`HeldMembersRead`), as the
headed fold's read is. `listMembers` erases the member type once it is
checked (`ListMembersOf`).

- **Drawn** through the fold row's members path (`EntryMembers`): under the
  row, `body(row)` (part `dv.members-body`), then each member a real entry
  (`ListEntry` with the members' own config: `renderRow`, `renderLeading`,
  `itemActions` in the hover cluster, `rowActivation`; never the view's
  fields — a member is not a row of the DataView — but the members' own
  `fields`, which `renderRow`'s `cell` draws: a `rowRead` one is read for
  every member of the open row (`RowReadsFor`, data-view web, around them —
  Mail's thread Files), with the cells `withRowReadCells` gives),
  indented, a hairline above each, folding away one by one when it leaves;
  a loading line while the read has not answered (`dv.members-loading`,
  never an empty list), its failure with Retry (`dv.members-error`), "Show
  more" while it can grow (`dv.members-more`). Closed, the last members
  read stays drawn while the row folds.
- **Opening is a detail's**: `detailOnActivate`, `openRowId`, `openTint`,
  the disclosure in the lead; ONE open row at a time (as `detailExclusive`,
  the list holds one members read). The open row pins like a detail's.
  Beside `detail` it throws (a row opens onto one thing); it needs the
  default row chrome and no `card` / `fold` frame.
- **Selection**: a row with members is no row to select (no box); while one
  is open its members are the list's selectable rows (`paintedKeys`: the
  members in the row's place), so the box, the bar's bulk actions and
  shift-ranges act on member keys, and `selectedRowId` may name a member.
  An open fold row is the same (`entryMembersOf`, one path for both): a
  headed fold's members are its value's own read once it answered (not
  only the head the list's read gathered), selectable and stepped through.
- **The selected member's row** (`selectedOwner`): the list cannot tell
  which closed row holds `selectedRowId` (its members are unread), so the
  surface says (a thread's parcel, from the parcel's mails); that row opens
  and is revealed once per selection, and stays closed if the user closes
  it under that selection — as a fold row holding the selected row.
- **j / k** (`stepKeys`) step through the open row's members in place
  (`stepOrder`'s `membersOf`, each run through the members' `rowActivation`
  — required then), never onto a row; `stepOff` stays inside the open row
  first, as inside an open fold row.

Pinned by `web/__tests__/members.test.tsx`.

## Grouping

Under group-by the grouped branch renders through the shared **`<GroupedSections>`**
chrome, which owns the `part-at-text` header inset and the
pinned group header (only the current one; siblings swap) for every flat view. The policy lives in the data-view
parent, not here; see its CLAUDE.md ("Grouped sections: one pipeline, one chrome").

## Paged

A paged read's placeholders are the body's (`data-view/CLAUDE.md`, "Paging"):
stacked rows need nothing of the view but `data-row-key` on each row. Pinned by
`web/__tests__/paged-conformance.test.tsx` (data-view's
`describePagedConformance`: one placeholder exactly as tall as the released
rows, no scroll written on a release nor a landing — the scroll owner keeps
the reader).

## Windowing + manual order

`estimateSize` tracks both dimensions of the row's height — its `size` and its
`lines` — because a single-line row is roughly a caption-line shorter than the
stacked one; `VirtualRows` measures every mounted row anyway, so the estimate
only has to keep the sizer (and therefore the scrollbar) honest.

A section windows through `VirtualRows` once its entry count exceeds 100; below
that it renders as a plain `.map`. Both sit in the same `SectionBody` band with
the same vertical padding: a band whose padding followed the threshold made
every row on screen jump by it the moment a paged read grew past 100 rows
(`e2e/live-pages-scroll.ts` caught it as an 8 px move). That single
threshold is the *only* windowing decision — manual order does not bypass it.

When the host hands down a `manualOrder`, both branches wrap each row in
`ManualOrderRow` (a `useRankSortableItem` sortable row: the row itself follows the pointer and its section's rows slide), and the whole view
is hosted by one `RankReorderProvider` spanning every section. The provider is
mounted with `measuringAlways` whenever **any** section windows, and its
render-prop `activeId` is threaded into each section's `VirtualRows` as
`keepMounted` (and as `raisedKey`, lifting the dragged row's wrapper to the `drag` layer) — so the drag source survives scrolling out of its own window.
`VirtualRows` positions rows absolutely at their measured offsets, so a pinned
off-screen source is invisible and harmless.

Across sections (`onReseat`) the provider runs with `slideAcrossGroups`: its
render-prop `preview` is applied to the sections (`applySectionMove`) before
they are drawn, so a row dragged into another section is laid out there and
that section's rows slide. The section the dragged row is laid out in is
handed to `GroupedSections` as `draggedSection`, so its body is lifted over
the pinned headers for the drag; the `onReseatNew` card floats on `float`,
under the dragged row. Held cross-section drops (`heldReseats`) are applied
the same way. An empty section draws an "Empty" band (its drop target), the
`onReseatNew` card floats at the end of the list root, and `groupEdit` makes
the provider sort whole sections (`groups`) — see the data-view CLAUDE.md,
"Manual order" and "Editable headers". The provider mounts for `groupEdit`
alone too (no manual order: no row drags).

A row whose `getRank` is `null` is non-orderable and renders plain, so
`useRankSortableItem` is never mounted for it — an element-type choice, not a
conditional hook.

## Options

`options` (= `viewOptions.list`) is a `ListViewOptions<TRow>`:

- `renderRow?(row)` — full row-body override (escape hatch); still wrapped in
  the selectable `Row`.
- `renderLeading?(row)` — the leading glyph of a `renderRow` row, drawn by the
  list ahead of the body: the glyph the row's disclosure wraps (a merged
  disclosure swaps it for the chevron on hover). A glyph drawn inside
  `renderRow` sits in the row's own button, where no disclosure can reach it
  (the Queue: the status dot is `renderLeading`, the item drawn `dot={false}`).
- `disclosureVariant?` — the disclosure look this list pins (see "Attached
  rows").
- `detail?(row, controls)` — the row's detail, drawn under it while open (the view's
  expand map); every row then leads with the tree's disclosure. `detail`,
  `detailOnActivate`, `detailExclusive` and `openRowId` are data-view core's
  shared `RowDetailOptions` (the gallery takes the same object and opens a
  card as a full-width tile — gallery CLAUDE.md, "Opening a card in place");
  `ListDetailControls` is its `RowDetailControls`.
  `controls.openNext()` (`ListDetailControls`) closes it and opens the next
  drawn row's detail (exclusive: every other one closed in the same write),
  revealing it; it returns the key opened, `null` when there is none.
  `openNext(rank)` skips the rows `rank` returns `null` for and opens the
  lowest tier's first row after this one, wrapping round: the decisions
  panel moves on, once a decision is answered, to the next one that still
  needs the user. **An open
  row stays pinned** while its detail scrolls under it — below its section's
  sticky header (the section body's `--dv-section-offset`,
  `DATA_VIEW_SECTION_OFFSET_VAR`, published by `GroupedSections`), else below
  the toolbar (`--dv-header-offset`) — until the detail scrolls past: the
  entry's own box (row + detail) is the row's containing block, so a closed
  row pins nothing and a windowed (`VirtualRows`) entry pins within its own
  placed box. `Sticky active={open}`, so opening never remounts the row.
  Default-on (the consumers in 2026-11 — automations' History, the sidequest
  launch list — have short details, where it is invisible). Not under
  `frame`: the card clips its content, which bounds a sticky row.
- `detailOnActivate?` — the whole row is its detail's disclosure: a click
  toggles it, the row carries `aria-expanded`, no disclosure glyph is drawn.
  Needs `detail`; beside a surface's own row activation it throws (one click,
  one answer). Opens `members` the same way. The Sessions tab: a visit
  opens onto its timeline.
- `members?` — each row opens onto rows of another collection, drawn as
  entries of the list (see "Row members"); opened like a detail.
- `openTint?` — an open entry (row and detail) wears the accent's tint, one
  block. Needs `detail` (or `members`); the bare or `"section"` frame only (a card or fold
  frame marks an open entry by its border; throws otherwise). Mail's
  Deliveries.
- `stepKeys?` — j / k run the row activation of the next / previous row as
  drawn (a collapsed section's rows, and those under it, skipped; attached
  rows not stepped to; a fold row is not a row to step to, but an open one's
  members are stepped through in place — the same `foldOpen` its drawing
  reads) and reveal it in the list's nearest scroller
  (`use-step-keys.ts`). Needs a row activation (throws otherwise); none
  selected, j takes the first row. The keys belong to the list's root (a
  shortcuts region, pointer included): with two stepping lists on one
  surface the one holding focus — else under the pointer — steps, and
  neither steps when the key lands in neither; a list alone on its surface
  steps wherever the key lands. A windowed section reveals the row stepped
  to through `VirtualRows.revealKey` (mounted or not); j past a declared
  section's loaded rows grows its read instead of skipping to the next
  section, and past a flat paged read's the revealed tail row pages it. The
  Decisions inbox.
- `frame?: "card"` — each entry (the row and its open detail) is one raised
  card, primary-tinted border while open, the detail on the page ground under
  a hairline, cards a `sm` step apart (padding inside the entry, so windowed
  rows space the same). `CardFrame` in `list-view.tsx`. Default row chrome only.
  `frame?: "fold"` — the same card ghosted at rest: a closed entry is a bare
  row (no fill, border, shadow or spacing), opening raises the row and its
  detail into one card — the row is the detail's heading. The decisions panel.
  `frame?: "section"` — each SECTION reads as one raised card (a group's
  rows, or the whole list ungrouped), its rows flush inside it with a
  hairline between two — painted on each entry's own box (a piece of the
  card), so a windowed section draws the same and an open fold row can lift
  out of it (see "Fold rows"). Mail's day groups.
- `lines?` — rows per item, `1 | 2` (default: 2 when `line2` holds a field — see above).
- `stackedTrailing?` — a two-line row's trailing fields, `"column"` (default)
  or `"slots"` (aligned slots on one line, the row keeping its lead's
  height) — see "One or two lines".
- `columnCaptions?` — a caption row over the list (title label, each trailing
  label over its slot). Default off; also the view type's `configSchema`
  option (a switch in the view's settings).
- `actionsAtRest?` — the row's action cluster stays painted at rest, not
  only on hover: a short list whose item action is the point of each row
  (Places' page overlay: Save on a place not saved yet). An action with
  nothing to offer for a row draws nothing. Default off.
- `size?` — row density, `"sm" | "md"`. Default follows the SURFACE's
  `DataViewProps.density`: `"sm"` when it declared itself compact, `"md"`
  otherwise. Setting it here pins a density whatever the surface asked for.

## Exports

- `ListViewOptions` — the typed options interface. Consumers pass a plain
  `viewOptions={{ list: { … } }}` literal (never import this view child),
  mirroring the gallery / table view children, which likewise ship only their
  options type.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: List view child for the data-view primitive: a compact single-row-per-item list (Row primitive) with field-driven label/subtitle/trailing, active-row highlight, and hover item actions. j / k step the rows (`stepKeys`); with a stepper (`defineListStepper`) the step is published to the rest of the surface (`useListStepper`) — a reader pane's Done opening the next item. A row may open in place onto its members (`members`, `listMembers`): rows of another collection read live while it is open, drawn as entries of the list with their own fields (a rowRead one read for the open row's members) — selectable, stepped through, the row holding the selected member opened (`selectedOwner`) — as an open fold row draws its own, a headed fold's members (its value's own read) selectable and stepped through the same way.
- Web:
  - Contributes: `DataViewSlots.View` "List" → `ListView`
  - Uses: 127 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/data-view` ×64
    - `primitives/rank-reorder` ×9
    - `primitives/multi-select` ×7
    - `primitives/dom/focus-group` ×5
    - `primitives/shortcuts` ×5
    - `primitives/tree` ×3
    - `primitives/collapsible` ×2
    - `primitives/css/spacing` ×2
    - `primitives/kept-state` ×2
    - `primitives/latest-ref` ×2
    - `network/live.LiveRowScope`
    - `primitives/css/badge.Badge`
    - `primitives/css/center.Center`
    - `primitives/css/clip.clipClasses`
    - `primitives/css/fill.Fill`
    - `primitives/css/inline.Inline`
    - `primitives/css/layer.layerClasses`
    - `primitives/css/line.Line`
    - `primitives/css/pin.Pin`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/ring.Ringed`
    - `primitives/css/row.Row`
    - `primitives/css/script-var.defineScriptVarFamily`
    - `primitives/css/sticky.Sticky`
    - `primitives/css/surface.Surface`
    - `primitives/css/text.Text`
    - `primitives/css/ui-kit.cn`
    - `primitives/dom/after-layout.afterLayout`
    - `primitives/dom/auto-scroll.findScrollParent`
    - `primitives/dom/element-size.useResizeObserverSet`
    - `primitives/dom/scroll-reveal.revealElement`
    - `primitives/icon-button.IconButton`
    - `primitives/loading.Loading`
    - `primitives/virtual-rows/row-fold.RowFoldColumn`
    - `primitives/virtual-rows.VirtualRows`
    - `ui/icons.Icon`
  - Exports (types):
    - `ListDetailControls`
    - `ListMembers`
    - `ListMembersOf`
    - `ListRowState`
    - `ListStep`
    - `ListStepper`
    - `ListStepResult`
    - `ListViewOptions`
  - Exports (values):
    - `defineListStepper`
    - `listMembers`
    - `useListStepper`
- Cross-plugin:
  - Uses tokens: 25 vars — full list in [REFERENCE.md](./REFERENCE.md)
    - `ui/tokens/color-palette` ×9
    - `ui/tokens/data-view` ×6
    - `ui/tokens/density` ×6
    - `ui/tokens/shape` ×2
    - `ui/tokens/shadow --shadow-md`
    - `ui/tokens/type-scale --font-weight-medium`
  - Imported by:
    - `apps/mail/deliveries`
    - `apps/mail/threads`
    - `apps/mail/trips`
    - `tasks/decisions/inbox`
- Exemptions:
  - Exempts itself from:
    - `hover-reveal-safety/no-hover-only-reveal` — `web/components/list-view.tsx` (sanctioned)
    - `react-compiler:no-silent-skips` — `web/components/use-slot-widths.ts` (debt)
    - `collapsible/no-adhoc-disclosure-trigger` — `web/components/fold-row.tsx`, `web/components/list-view.tsx` (sanctioned)
- Core:
  - Exports (types):
    - `ListDetailControls`
    - `ListMembers`
    - `ListMembersOf`
    - `ListRowState`
    - `ListStep`
    - `ListStepper`
    - `ListStepResult`
    - `ListViewOptions`
  - Exports (values): `listMembers`

<!-- AUTOGENERATED:END -->
