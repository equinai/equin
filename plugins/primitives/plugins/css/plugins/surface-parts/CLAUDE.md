# surface-parts

The surfaces feature code builds a screen from
([`research/2026-11-27-global-surface-parts.md`](../../../../../../research/2026-11-27-global-surface-parts.md)).

## The rule, in three lines

- **A surface is a part.** A pane, a panel (popover, menu, sidebar, floating
  card) and a card own their bars and their body's inset. Feature code never
  states the edge of a surface.
- **Content inside a surface is written by the app.** It lands on the
  surface's text edge by doing nothing; its rhythm is `Stack gap`. This
  plugin has no content parts (its own were deleted on 2026-12-07:
  [`research/2026-12-05-global-edge-spacing-census.md`](../../../../../../research/2026-12-05-global-edge-spacing-census.md)),
  but shared components draw most content already: reach for them before
  writing your own (**Shared content first**, below).
- **Feature code writes no padding.** Every surface says where its edges are
  through the edge protocol (below), and the primitives stand on it through
  its placements; feature code states neither. A lint holds this (below).

## What is in it

One import:

```tsx
import { Part } from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
```

No part takes `className`, a padding prop, a gap prop or `style`.

| Surface | Slots (props) |
| --- | --- |
| `Part.Pane` | `toolbar` (0..n bars), `footer` (0..n bars), `overlay` (chrome floating over the body), `layout`: `flow` \| `page` \| `fill`. **A pane does not write it**: `<PaneChrome layout toolbar footer>` renders it, and the pane's children are its body; the pane header stays `PaneChrome`'s. Written directly only where there is no pane (an exhibit's stage) |
| `Part.Panel` | `header`, `toolbar` (0..n), `media`, `footer` (0..n), `skin`: `menu` \| `card` \| `popover`, `layout`: `flow` \| `fill`. Its body is an owned `<Scroll>` (auto-scroll's scroll owner), but on `popover`. Popover, menu, dialog, sheet, sidebar, floating card: the host floats and sizes it. **A popover does not write it**: `<InlinePopover layout header footer>` renders it (`skin="popover"`), and the popover's children are its body |
| `Part.Card` | the head (`title`, `icon`, `hint`, `actions`, `meta`, `collapsible`: `open` \| `closed` \| a held `{ open, onOpenChange }`), `toolbar`, `footer`, `layout`: `flow` \| `fill`, `wash`, `inset`: `compact` \| `default` \| `roomy`, `activation` (a `flow` card with no head and no bars), `ref`. No children: a one-line card. A card in a card is drawn as a well. What `section-card` and `detail-sections` draw |

| In a body | Sits on | What it is |
| --- | --- | --- |
| `Part.Full` | `edge` | A block that spans the surface edge to edge: a DataView, a table, media. Its content keeps its own gutter |
| `Part.State` | `text`, in every layout | Text standing in for content (empty, loading, failed) |
| `Part.StandIn` | nothing of its own: it makes the pane's body `fill` | A state in place of a pane's WHOLE body (`Loading`, a `Placeholder`, an error block) |

Everything else in a body (a paragraph, an `<Input>`, a `Stack` of your own
components) goes straight in and lands on `text` by doing nothing.

**A card's wash** (`wash`) tints its fill in a tone: a status tone (`live`,
`attention`, `success`, `failed`, `neutral`, `faint` — what the content means)
or `accent` (the app's own mark: yours, this one, a pick). A washed card keeps
its tone nested too. Each tone's colour is a theme token
(`--part-card-wash-<tone>`, with `--part-card-wash-image` laid over every
washed card, so a theme can make the washes gradients): a tinted note, tile or
hero is a washed card, never a `bg-primary/10` of your own.

**A card's inset** (`inset`) is its size, a closed ladder: `compact` \|
`default` \| `roomy`. A denser card beside full ones (a grid of small tiles)
says `compact`, the card a screen leads with (a hero over the panels) says
`roomy`; each draws its head, body and corners from the theme's distances for
that rung (`--part-card-compact-*` / `--part-card-roomy-*`: `pad-x`,
`head-pad-y`, `head-min-h`, `body-pad-top`, `body-pad-bottom`, `gap`,
`radius`), and the default card's tokens are untouched. Every roomy default
is the default card's token, so a roomy card draws as a default one until a
theme sets it. A card nested in another takes its own inset. Never a hand
padding on one card, nor a sub-theme around it to change `--part-card-pad-x`.

**A card that is one control** (`activation={{ label, to }}`: a tile that
opens something) is clickable whole: `to` is a link (⌘- and middle-click open
it in a browser tab) or an action, `label` its accessible name. Tab reaches it
and the card draws the focus ring; under the pointer it takes the theme's
hover look (`--part-card-hover-border`, `--part-card-hover-lift`; the lift is
off under reduced motion). Never a `<button>` around a card or around its
content. Only a `flow` card with no head and no bars takes one (a type error
otherwise). Its button lies behind the body, which lets clicks through but for
the controls in it: a button, a link, a field or its label in the body answers
on its own. The card is a hover group: every `hoverRevealTarget` inside it shows
while it is hovered, one meant for a nested group too. See
`surface-parts/recipe-card-tiles`.

**A card's head** is one line: a lead `icon`, the title, a muted `hint` and
`actions` at its end; then `meta`: lines under the title line, each child one
line (a description, a `<Cluster>` of chips).

**A bar** (`toolbar`, `footer`; one node, or an array for several stacked bars)
is a strip that does not scroll: its content on `text`, its hairline on `edge`.
Loose content sits on one line and wraps when the bar is too narrow. A block
part placed directly in a bar (a `Card`, a `State`) takes a whole line, so one
bar can be a card over a composer. A text field directly in a bar takes the
line's spare room. A bar whose content rendered no DOM at all is not drawn (a
slot-fed bar always is: it holds the slot's own boxes). In a `page` pane the
bars keep to the column.

Options a surface does **not** have (deleted with the content parts, 0 uses):
`Pane layout="reading"` / `"wide"` (a centred column is `page`), `Card
maxHeight` / `media`, `State tone` / `centred`.

## Rhythm

`--part-gap`, the step between the blocks of a body, is the surface's skin
(`parts.css`), never a prop: a pane `md`, a card `sm`, a panel 0. Inside your
own content the rhythm is yours: `Stack gap`.

## Which surface for which shape

| The screen has | Use |
| --- | --- |
| A pane of cards, a form, a detail | `<PaneChrome layout="flow">` |
| A pane that is a page: a heading over lists or cards, in one centred column on a wider inset than a pane of cards | `<PaneChrome layout="page">`: the column's max width and insets are the app theme's, the pane states no number |
| A pane that is one DataView, a canvas, an editor | `<PaneChrome layout="fill">` |
| A header strip under the pane header, or one that wraps | `PaneChrome toolbar`: a bar wraps |
| A footer holding cards and an editor | one `footer` bar: the cards, then the editor |
| A DataView, a table or media between other content of a `flow` / `page` body | `Part.Full` around it |
| A loading, failed or missing state in place of a pane's content (`Loading`, a `Placeholder`, an error block) | `Part.StandIn` around it, where the content would be |
| An empty or failed line of text in a `fill` pane | `Part.State`: it stands on `text` there too |
| A jump button, an outline rail, a find bar over the body | `<PaneChrome layout overlay>` (the part's overlay layer), each piece in a `<Pin>` |
| A titled, folding card | `SectionCard` / a `detail-sections` section (they draw a `Part.Card`), or `Part.Card` |
| A card holding a table, a DataView, code, a tree | `Part.Card layout="fill"` |
| A box inside a card | `Part.Card` again: it is drawn as a well |
| A card with a header and nothing else | `Part.Card` with no children |
| Cards whose open state a host remembers | `Part.Card collapsible={{ open, onOpenChange }}` |
| The body of a popover, a menu, a sidebar | `Part.Panel` (`layout="fill"` when it is one list) |
| A record's card floating over a canvas | `Part.Panel skin="card"`, its hero as `media` |
| Records as cards, a list, a sideways strip, hover actions, a round play button | a shared component (**Shared content first**, below) |
| A row, a note, a tile, a hero no shared component draws | the app's own component, declared a **local part** (below) |

### Shared content first

Before writing a component with an inset of its own, look for the one that
already draws it:

- **Records** (cards, tiles, rows) are a DataView: its `gallery` view (cover,
  title, `line2` subtitle, hover actions on the cover, a primary round action,
  laid out by `Grid minCellWidth`), its `list` and `masonry` views.
- **Layout**: `Grid minCellWidth` (a card grid), `Scroll axis="x"` (a sideways
  strip), `useHoverReveal` / `hoverRevealTarget` (controls shown on hover),
  `IconButton shape="pill"` (a round icon button).
- **A tinted box** (a washed note, tile or hero): `Part.Card wash`.
- **Where to find more**: the exhibits catalog
  ([`exhibits`](../../../../../plugin-meta/plugins/exhibits/CLAUDE.md)) and
  each plugin's CLAUDE.md reference, indexed by `docs/plugins-compact.md`.

A local part is the last resort: its reason says which shared components were
tried and why none fit. An existing `local-part` entry is no precedent.

## The edges, and how they are produced

A region (a surface's body) has three edges: `edge` (its box), `fill` (where a
row's hover fill would start), `text` (where content starts).

Mechanism (`web/internal/parts.css`): **pad and step out**. The region pads to
`text` and says how far out its other edges are; a `Full` steps out to `edge`
by that distance.

### The edge protocol

Seven inherited variables say, at any element, where its region's edges are.
Six are distances, one a keyword. The four step-out distances are registered
(syntax `*`, initial `0px`); what is owed is not: outside every surface it is
unset, and each reader falls back to the chrome pad
(`var(--part-owed-start, var(--chrome-pad-x))`; script reads it through
`PART_OWED_START` / `PART_OWED_END`).
A distance is inherited as the expression its region wrote, never resolved
on the region: one in container units (a `page` column, a `fill` pane's
`contentInset`) is resolved by each reader against its own nearest
container. Resolved on the region (registered `<length>`s), it changed with
every pixel of the pane's width, and every frame of a resize restyled the
whole pane: a 40 px width change of a Sonata window cost 20-50 ms of
forced layout, 12.7 ms since (report-1796597581-e8nnxm). The price: a
reader under a nested size container resolves them against that
container, as `--pane-inset` is.

| var | means |
| --- | --- |
| `--part-out-edge-start` / `-end` | how far OUT the region's `edge` is from my content edge. What a `Full` or a bleeding table cancels |
| `--part-out-fill-start` / `-end` | how far out the `fill` edge is (no reader today: the row of a menu or a list, later) |
| `--part-owed-start` / `-end` | how far IN the `text` edge is: the inset nobody applied yet. What a band that follows pays |
| `--part-end` | `closed` (content ends at a box edge) or `open` (a pane body that runs on); unset where no region says |

Start and end are separate because a control panel insets each side
differently. **Everything that opens a region publishes them**, and every
padding utility resets them on the sides it pads, so at any element they say
the truth about the box's surroundings:

| who | publishes |
| --- | --- |
| a part region (`flow`, `page`) | out-edge = its text distance, out-fill = its row pad, owed 0 |
| a `fill` body, a `Full`'s children | out 0, owed = the surface's text distance |
| a menu's body (`part-menu`, ui-kit's `app.css`: `OverlayPanel surface="menu"` behind `DropdownMenuContent`, its submenus and the context menus; `surface="listbox"` behind `SelectContent`, which adds `part-listbox`: text indent 0) | out-edge = its fill distance (`xs`), out-fill 0, owed 0, `--part-end: closed`. Beside the protocol: `--part-out-block-*` (its block padding: what its strips, fades and a search field reach across) and `--part-text-indent-*` (the row pad: how far in the rows' text is) |
| a popover's body on a stylesheet part (ui-kit's `app.css`, behind `PopoverContent`, `HoverPopover`, `FloatingSurface`, `InlinePopover` with no `layout` or `layout="rows"`, `FloatingAction`): `part-popover` (the `flow` layout: the theme's popover pad on every side), `part-bare` (the `fill` layout: no inset), `part-menu` (the `rows` layout; with `part-listbox`, text indent 0, the `snug` layout and adaptive-bar's overflow panel), `part-capsule` (the pill floating action bar: `2xs`) | out-edge = its pad, out-fill 0, owed 0, `--part-end: closed`, `--part-out-block-*` = its block pad, text indent 0 (the row pad in `part-menu`) |
| a dialog's body (`part-dialog`: `DialogContent`, `BottomSheet layout="dialog"`; `lg`), a card tooltip's (`part-tooltip-card`: `tooltipCardPad`, default `sm`), a picker popover's (`part-picker`, the `picker` layout: `popoverPickerPad`, default `sm`, text indent one row pad) | the same: out-edge = its pad, owed 0, closed, `--part-out-block-*` = its pad. Every floating panel is one of these rows |
| a region opener that is no floating panel (ui-kit's `app.css`; the plan's task 7): `part-column` (a region of `Column inset`: `sm` on every side, text indent one row pad; it does not say the block distance), `part-inspector` (the inspector section card's body: `lg`, inline only), `part-detail-stack` (the `detail-sections` stack: `lg` on every side), and `part-bare` again (a detail stack in a pane that already placed its content) | out-edge = its pad, out-fill 0, owed 0, `--part-end: closed`, text indent as said |
| every box that pads a region on the block axis: the panel bodies above, a part region, the region classes that pad both axes | `--part-out-block-start` / `-end`: **the block distance**, how far out the padded box's edge is on the block axis. Unregistered: unset where nobody padded |
| a box inside a surface that is a region at its own step (`part-inset-x-2xs`, `-x-xs`, `-x-sm`, `part-inset-md`, `part-inset-rows-sm`, `part-inset-document`; ui-kit's `app.css`). **Debt**, one class per site, written only by spacing-debt files and refused in feature code like `part-at-*`: each site wants a surface instead. Never vocabulary for a new box | out-edge = its pad, out-fill 0, owed 0, text indent 0 (one row pad in `part-inset-rows-sm`), `--part-end` closed (open in `part-inset-document`) |
| the app sidebar's region (`part-sidebar`, ui-kit's `app.css`, written by `app-shell`): the one owing region | out 0, owed = the sidebar's inset (`--sidebar-rail`), `--part-end: closed`, text indent 0. Its bands pay it through the `text` placement: a `SidebarMenu`, a DataView's bands and rows, an app's own strip (`SidebarStrip`, `app-shell`) |
| a grid table's grid (`data-table`) | out 0, owed = what its box cancelled plus what was owed |
| the control panel (`cp-panel`, an inline `cp-group`: the start side alone) | out-edge = its inset (`--cp-inset-start` / `-end`), each side its own, owed 0 |
| a padding utility (`p-*`, `px-*`, `pl-*`…: a padder that is no region) | out 0 and owed 0, on each side it pads |
| a pane root, `Part.Pane`'s box, an exhibit stage (`part-owed-floor`) | owed = `var(--pane-inset, var(--chrome-pad-x))`: the pane's inset, else the chrome pad |
| nobody, outside every surface | owed is unset: a reader pays the chrome pad of the theme scope it stands in. A theme scope root declares nothing, so inside a surface it inherits what that surface says (exhibit `surface-parts/floors`) |

**Who reads the protocol:**

| reader | reads |
| --- | --- |
| `Part.Full`, `Part.State` | out-edge, owed |
| the `text` placement, `part-at-text` (below): DataView's bands, a table's rows, `Loading`'s skeletons, the sidebar's menus, `PaneMessage` | owed |
| DataTable: its box steps out by out-edge and hands `out-edge + owed` to its rows; an outline pill's and a soft box's margin; a nested section's guides; the closing rule under the last row | out-edge, owed, `--part-end` |
| a box pinned beside a sideways-scrolling table (`scroll.css`) | out-edge |
| the `edge` placement with its pad, `part-at-edge-pad` (below): a menu's separator, the strips of the command palette and of a listbox, DataView's pinned toolbar band and its fade (the mask spans the surface; the follower inside pays what is owed) | out-edge |
| the control panel's cancellers: `cp-row`, `cp-rule`, `cp-setting` (they step out to `--cp-panel-pad` short of the edge and pad by their own number; their children reset the distances, a child rule), a band's rule (`cp-band`), a menu's search field (`menu-field`: its room at the sides) | out-edge |
| a menu's or a popover's header and footer strips, a sheet's top strip over one, and a `Band` (`part-at-edge-text`, ui-kit's `app.css`): out to the edge, back in by the step-out plus what is owed (a band in a `fill` body) plus the row host's text indent. Its children are a region on that padding (out-edge = the strip's pad, owed 0), so a child can step out to the panel's edge (the bell popover's sideways chip strips) | out-edge, owed, `--part-text-indent-*` |
| a panel's sticky strips (their pin and their bleed through the block padding), a scroller's edge fades, a search field's room above itself (`menu-field`) | `--part-out-block-*` |
| loose text in a row host (`part-at-row-text`: `Placeholder`, `Loading`'s text). Every region says the indent: a menu body and `Column inset` (`part-column`) one row pad, every other region 0 | `--part-text-indent-*` |

**The placements.** A primitive or a declared local part that must stand on an
edge writes a placement class; feature code never does (lint
`surface-parts/no-spacing-in-feature` refuses `part-at-*`).

- `part-at-text` (an `@utility` in ui-kit's `app.css`, in the `px` merge
  group): pays what is still owed (`padding-inline: --part-owed-*`), opens no
  region. In a region that paid it pays nothing. It clears the debt for
  everything inside it (a zero-specificity child rule sets `--part-owed-*` to
  0), so a follower inside a follower pays nothing. A box that hands a slot to feature code pays
  for it this way, so the slot takes bare content (DataView's toolbar band and
  `notice`).
- `part-at-edge` (`parts.css`): what `Part.Full` wears.
- `part-at-edge-pad` (an `@utility` in ui-kit's `app.css`, in the `px` merge
  group): steps out to the region's edge and pads back exactly what it
  stepped out by, as one class: a rule or a strip's hairline spans the region,
  its content stays on `text`. It says
  `inherit` for the distances: its content edge is the region's, so a field
  or a second bleed inside it reads the same numbers, and a reset worn by
  the same box (a `Scroll` that bleeds) is not what it reads. Where nothing was
  applied it does nothing: a `fill` body, a `Full`, an owing region (the
  sidebar), under a padder that is no region, inside a `part-at-text` box.
  Never pair it with a width utility.

### Padders reset the step-out distances

A box between the region and a `Full` whose content edge is not the region's
must reset the out distances to 0, or the `Full` overhangs it. What resets
today:

- every `@utility` in ui-kit's `app.css` that pads on the inline axis (the
  `surface-parts:padders-reset` check fails on one that does not, per side). A
  one-sided padder (`pl-*`) resets its own side; a zero padder (`p-none`)
  resets nothing. A control panel's row reads the distance on its own box, so
  its children reset it (the check asks for the child rule that names it);
- scrollers and clips: `Scroll`, `Clip`, `ScrollArea`,
  `OverlayPanel`'s scrolling body, the sidebar's content (`part-reset`);
- layout primitives whose cells do not span them: a row `Stack` (so `Cluster`
  and `Inline`), `Line`, `Grid`, `Center` (`part-reset`).

`part-reset` has zero specificity, so a region class written on the same
element (`part-column` on a `Column inset`'s `Scroll`) wins and the element is a region.

**A padder also says nothing is owed inside it** (`--part-owed-<side>: 0px` on
each side it pads; the plan's decision 3, 2026-12-10): it moved its content
in, so a follower inside it (a DataView's band, a table's rows, a `Loading`
skeleton, a sidebar menu) does not pay the surface's inset on top of the
box's padding. Only the padding utilities do: a scroller, a clip and a row
`Stack` (`part-reset`) leave what is owed alone, so a DataView in a `Scroll`
in a `fill` pane still pays. Three utilities whose padding is room beside
their content, not the inset, say `inherit` (what was owed still is):
`pr-` / `px-floating-bar-room`, `clip-room-for-hit-areas`,
`part-at-row-text`. A box padded by an ordinary utility whose padding is room
says the same with `part-owed-keep` on itself (`app.css`; it wins over the
padder on one element because Tailwind emits a utility that sets only custom
properties after every padder). One site, as debt: the companions' panel
(its divider stands on the sections' text edge). It states no number, and the
spacing lint refuses it in feature code. A sidebar section does not keep: its
rows share its heading's box (Deploy's prototype, proto-1793181461-uvir4e). The same check holds it, per side; it accepts `inherit`
from any padder (it cannot tell room from inset), so that word is read by a
reviewer. Known corner: a `Full`'s direct child that wears a padding utility
still owes (the `Full`'s own rule is unlayered and wins).

What does **not** reset, so a `Full` below it steps out of the wrong box:
padding written in raw CSS (a plugin's own `.css`, a `style` object, a
primitive's internal class), an inline margin, a `max-width` column, a side
border.

The two distances are the surface's skin: a panel is `space-xs` + `padRowX`
(density tokens); a pane and a card read the surface-parts token group (below).

**The protocol is the primitives' business; feature code does not touch it.** A
`flow` or `page` region says it paid (owed 0), and a `fill` body or a `Full` says
the surface's text distance is owed, so the primitives that follow (bands,
`Loading`, a table's rows) and those that bleed (strips, separators) stand on
the right edge by reading it. Feature code states a surface, and never a
placement or a padding class.

## The look comes from the app: the token group

`Part.Pane` and `Part.Card` take every distance, height, radius and fill from
[`ui/tokens/surface-parts`](../../../../../ui/plugins/tokens/plugins/surface-parts/CLAUDE.md)
(`--part-pane-*`, `--part-page-*`, `--part-card-*`), which an app's theme
overrides. Each default is what real screens drew before the parts (the
section card; Tasks' panes), so adopting a part changes no pixel, and an app
that looks different keeps its look through its theme, never through a prop or
a fork of the part. A difference a token cannot carry (a different anatomy,
not a different number) is not a skin: it stays its own component
(`section-card`'s `inspector` chrome).

Type is not in the group: the Card's title is the app's `SectionHeaderRow`
title (body, semibold), and the type-scale rule forbids a per-component type
token.

## Feature code writes no spacing: the lint

`surface-parts/no-spacing-in-feature` (`lint/`): outside `plugins/primitives`
and `plugins/ui` (which exempt themselves), a file states no inset: no padding
or margin class, no `space-x/y-*`, no `<Inset>`, no `insetClass()`, no
`padding*` / `margin*` key in a `style` object, no placement (`part-at-*`) and no
`part-inset-*`. `gap` stays. Its stylesheet half is the check
`surface-parts:no-spacing-in-feature-css`: a plugin's own `.css` declares no
padding or margin.

Three ways through, in this order:

1. **Put the content in a surface.** A pane is `<PaneChrome layout>`, a
   floating body a `Part.Panel`, a card a `Part.Card`: the surface pays the
   edge and the content needs no inset. Inside it, draw content with a shared
   component (**Shared content first**, above).
2. **Declare a local part, last.** A component no shared one draws that needs
   an inset of its own (a row, a note, a tile) is a file of its own, exempted in the plugin's
   `exempt/index.ts` with `kind: "local-part"`, `part: "<Name>"` and `tried`
   — the shared parts weighed, each with what it `lacks` or the task it
   `fits` (for both rule ids when it has a stylesheet; see
   [`exempt`](../../../../../framework/plugins/tooling/plugins/exempt/CLAUDE.md)).
   `./equin exempt list --local-parts` is the census.
3. **Debt, for an app not migrated yet.** `kind: "debt"` entries (generated
   2026-11-30, all naming task-1795999952-4462c1) cover what an app wrote
   before the lint; inside one nothing is linted. `surface-parts:debt-only-shrinks`
   refuses a `debt` or `sanctioned` entry for these rules that covers anything
   the merge base with `main` did not exempt: an entry may be narrowed, moved
   into a child plugin's manifest or deleted, never added or widened. A pane
   migration narrows its app's entry to the files that still state an inset
   and says what they are, or deletes it when none is left (nothing reports a
   leftover one for the lint rule: remove it by hand).

So a **new** app or top-level plugin has no debt entry and is linted from its
first file.

`surface-parts/no-part-pane-in-feature`: a hand-written `<Part.Pane>` is an
error (it is a second scroller inside the pane's own). Only `PaneChrome` and a
stage with no pane (an exhibit) write one, under a sanctioned exemption.

Not seen by the spacing rule (each a way an inset still gets written): a class
that pads without a padding name (`cp-*`, `menu-field`), a spacing prop of a
primitive (`<Card padding>`, `<PopoverContent padding>`), a `style` object not
written inline, a class built from a template. A per-site `eslint-disable` of
the rule is counted nowhere: do not use one (use a shared component, else declare a local part).

## Rules that are not obvious

- **A pane and a panel scroll their body, not themselves.** The bars are fixed
  around a `Scroll`; the region is a box inside it. So a `<Sticky>` child of a
  body pins directly under the bars. A panel's bars reserve the body's
  scrollbar gutter (`scrollbar-gutter: stable`): with a classic scrollbar, bars
  and body end on one edge. **A pane and a popover (`skin="popover"`) reserve
  none** (`auto`), as every pane body and popover before them: a classic scrollbar takes its width only while the body
  scrolls.
- **A Card's head is the app's section header row** (`SectionHeaderRow`,
  `variant="title"`): the whole head line is the fold trigger, with the row's
  hover fill, focus ring and lead chevron; a card that does not fold keeps the
  chevron's box when it has no body (a one-line card) so stacked titles line
  up. `hint` and `actions` sit at the end of that row at control size `sm`.
- **A Card's body is a column with the card's gap between its children.** A
  host that takes arbitrary content (`section-card`) wraps it in one box so the
  content's own rhythm is the only one.
- **A state that stands in for a pane's body is a `Part.StandIn`.** `Loading`,
  a `Placeholder`, an error block pay the pane edge themselves (they pay
  what is owed); in a `flow` pane's region they would be inset twice. A
  `<Part.StandIn>` written where the content would be gives the pane a `fill`
  body while it is there, whatever the pane's `layout` (the region's
  `:has(> .part-stand-in)` rule), so a pane states its content's layout once
  and switches nothing by hand. It is no box (`display: contents`) and must
  be the body's one DOM child (through components and fragments, not
  through an element, and with nothing beside it): anywhere else it throws,
  so a component that renders one can only be hosted by a pane on the part. A state inside the content (a
  loading card) is not a stand-in. Forgetting it around a state costs the
  state the region's block padding on top of its own; it does not break the
  pane.
- **A panel's `skin` is its surface kind, not a spacing knob.** `menu` (the
  default) keeps the panel pad around the body; `card` is a floating detail
  card (a record's card over a canvas: the Places place card) and keeps the
  card pad around the body and its footer, like a `Part.Card`. A panel's
  `media` is one block edge to edge at the top of the body, scrolling with it
  (a hero). Its header bar is the way back from the card: a thin line (the
  `2xs` step around one quiet button on both axes, so the button's label
  lands on the card's text edge), not a toolbar. Recipe:
  `surface-parts/recipe-floating-card`.
- **A popover on the part is `<InlinePopover layout>`, one spelling** (the
  popover pilot, 2026-12-07): `InlinePopover` renders the `Part.Panel`
  (`skin="popover"`) inside a popup that only floats, sizes and clamps it
  (`PopoverContent scroll="content"`), so a popover cannot be on the part
  without its clamp. `layout` excludes `padding` and `rows` (type errors).
  With no `layout`, or `layout="rows"` / `"snug"` (the menu part's inset),
  the popup stands on ui-kit's stylesheet part instead (no `Part.Panel`, so
  no click-focusable scroller): where the UI-context chip's popover stands
  until task-1796736900-5c9r5j lets it take `layout="flow"`.
  The skin: the theme's popover pad on every side (`partPopoverPad`, default
  the density group's `popoverPad`), bars padded as a popover's strips were
  (`partPopoverBarPadY`), no scrollbar gutter reserved, and the body paints
  the `scroll-edge-fade` every clamped floating panel has. `row-actions`
  writes its own popup pieces (ui-kit's `Popover`): the surface parts are
  built on it, so it cannot import a host that draws one.
- **A panel whose body is one list is `layout="fill"`**, as a card's: no
  inset on either axis, so a DataView starts on the header's hairline and
  ends on the footer's, and keeps the panel's gutter itself. A `Full` in a
  `flow` panel still has the panel pad above and under it.
- **A panel's body is kept across a reload under where the surface is
  written.** The build stamps `keep` on every `<Part.Panel>` (and on a
  hand-written `<Part.Pane>`, an exhibit's) (scroll's `vite/` stamp), as it
  does on a `<Scroll>`: two panels on one screen are two kept scrollers, not
  one shared site. A real pane's body is kept under the name every pane body
  has (below).
- **A pane on the part is `<PaneChrome layout>`, one spelling**: `PaneChrome`
  renders the `Part.Pane` itself and no `PaneScroll`, so a pane cannot be on
  the part without its scroller. The pane's kept scroll offset (under the
  name every pane body has, `pane`, so a pane moving onto the part keeps its
  reader's place), a DataView's pinned toolbar and windowed rows all hang on
  the part's own `Scroll`. Every pane states `layout` but the two header
  exceptions (`floatingHeader`, `header="card"`), which exclude it (type
  errors). A `<PaneScroll>` under a `layout` pane would claim the same kept
  name: do not nest one.
- **The body's scroller holds no focus, and the keyboard scrolls it.** A
  pane's scroller is the body's Ctrl+A scope, a mark that takes no focus
  (select-scope), and nothing around it is focusable: a click on plain content
  leaves the focus on the page, and the browser scrolls the scroller under the
  click by keyboard (PageDown, the arrows, Space) — a scroller the content
  brings inside it (a `Column`'s body in a `fill` pane), a sideways one and a
  raw one alike. A focusable box AROUND a scroller scrolls nothing: inside a
  popup (base-ui focuses it) a `Scroll` takes the focus on a press instead
  (the scroll primitive's rule). Checked on a build by
  `e2e/keyboard-scroll.ts --paths …`.
- **`PaneChrome`'s `overlay` is the part's overlay layer**: chrome that
  floats over the body, between the bars, and does not scroll (Pages' outline
  rail and find bar). The layer takes no pointer; a piece in it does, unless
  it opts out (`pointer-events-none`: decoration).
- **A `Full` is the pane-edge floor again.** Inside it nothing is stepped out
  (out-edge 0), what is owed is the distance it stepped out by, and
  `--pane-inset` is that distance, so a DataView or a
  `Loading` skeleton on `edge` keeps the surface's gutter, exactly as in a
  `fill` body.
- **`page` is the layout of a pane that is a page**, and it takes no
  number: the column's max width (its box, side inset included), its side
  inset and its block padding are `partPageMaxW`, `partPagePadX`,
  `partPagePadTop`, `partPagePadBottom` of the app's theme (defaults 1180px
  and 24px on every side). One layout, not a density scale and not a width
  prop: panes of one app that disagreed join the app's value. A DataView in it
  stands on the column's edge. A state in place of the body is a
  `Part.StandIn`, as in `flow`.
- **`page` makes the body's scroller and each group of bars an inline-size
  container** (a `fill` pane is one, as a whole, only when its app's theme
  sets `contentInsetContainer`): the containing block of a `position: fixed`
  descendant that is not portaled, and the nearest container of an unnamed
  `@container` query or `cq*` length inside.
- **A `fill` pane's floor is the app theme's `contentInset`** where it sets
  one (density group), else the pane edge: the inset a DataView's toolbar and
  rows stand on, for every `fill` pane of the app (Prototypes' gallery,
  Sonata's library). No prop states it.
- **A card's level is its nesting**, not a prop: wells and cards alternate,
  counted from the nearest pane or panel (a card in a popover opened from a
  card is a card, not a well).
- **A folding card needs a title** (the header is the trigger); without one
  `collapsible` does nothing.
- **A block in a bar takes a line only as the bar's direct child.** Inside a
  wrapper (a slot item's box, a `Stack`) it is one cell of the line like any
  other content.
- **A bar wraps.** Content that must stay on one line whatever the width goes
  in a `<Line>`.
- **A `fill` card clips** on its rounded corners (`overflow: clip`); any other
  card does not, so a focus ring inside it is never cut.
- **Wide content in a `Full`** overflows the Full; it does not widen it. A panel
  body then scrolls sideways; a pane body and a popover's body
  (`skin="popover"`) cut it (a wide table goes through
  `data-table`'s own sideways path).

## Exhibits

Measured by `./equin check layout-geometry`; look at one with
`./equin run plugins/plugin-meta/plugins/exhibits/e2e/exhibit-shot.ts --id surface-parts/<name>`.
Geometry assertions are mostly about x: check a screenshot too.

- Proofs (`exhibits/internal/proofs.tsx`): `traps`, `wrappers`,
  `nested-scroller`, `wide-full`, `classic-scrollbar`, `sticky-text`,
  `virtual-rows`, `virtual-rows-scrolled`, `placements-on-edge`, `floors`, the four `region-*`
  exhibits (the harness's own child kit in each body), `card-head`, `bars`,
  `card-body`, `rhythm`, `page` and `page-narrow`, `state-in-fill`, `stand-in`
  and `stand-in-page`, `overlay`.
- Recipes (`exhibits/internal/recipes.tsx`), to copy: `recipe-detail-cards`
  (a detail pane built from slot contributions: a stack of Cards),
  `recipe-canvas`, `recipe-floating-card`, `recipe-page`, `recipe-card-grid`,
  `recipe-chat`, `recipe-form`. The record-list recipe needs the live app:
  `exhibits/recipe-record-list` (in `plugin-meta/exhibits`).
- The real DataView and `Loading` in a region, on both placements:
  `exhibits/in-surface-parts`, measured on a build by
  `./equin run plugins/plugin-meta/plugins/exhibits/e2e/surface-parts-compat.ts`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The surfaces feature code builds a screen from, none of which can state an inset (research/2026-11-27-global-surface-parts.md). Part.Pane (a pane's body, rendered by PaneChrome's layout prop, never written by hand: toolbar, footer, overlay, layout flow | page | fill), Part.Panel (popover, menu, dialog, sidebar, floating card: header, toolbar, media, footer, skin menu | card | popover (the skin InlinePopover draws), layout flow | fill) and Part.Card (a head, toolbar, footer, layout flow | fill; a card in a card is a well; `activation` makes a head-less card one control with the theme's hover look) own their bars and their body's inset; their look is the ui/tokens/surface-parts token group, set per app theme. In a body: Part.Full (a block edge to edge: a DataView, a table, media), Part.State (text standing in for content, on the text edge in every layout) and Part.StandIn (a state in place of a pane's whole body). No part takes className or a padding prop. Content inside a surface is written by the app; this plugin has no content parts, but shared components draw most of it (a DataView's gallery / list / masonry views, Grid, Scroll axis x, hover reveal, IconButton): use one before declaring a local part. Feature code states no inset (lint surface-parts/no-spacing-in-feature).
- Web:
  - Uses:
    - `primitives/collapsible.FoldMotion`
    - `primitives/collapsible.useCollapsible`
    - `primitives/collapsible.UseCollapsibleOptions`
    - `primitives/css/row.SectionHeaderRow`
    - `primitives/css/script-var.defineScriptVar`
    - `primitives/css/scroll.Scroll`
    - `primitives/css/scroll.ScrollKeep`
    - `primitives/css/text.Text`
    - `primitives/css/ui-kit.cn`
    - `primitives/css/ui-kit.ControlSizeProvider`
    - `primitives/css/ui-kit.SidewaysScrollProvider`
    - `primitives/css/ui-kit.useScrollFade`
    - `primitives/hover-reveal.hoverRevealGroup`
    - `primitives/link-gesture.activationProps`
    - `primitives/select-scope.selectScopeProps`
  - Exports (types):
    - `CardActivation`
    - `CardInset`
    - `CardLayout`
    - `CardWash`
    - `PaneLayout`
    - `PanelLayout`
    - `PanelSkin`
    - `PartBars`
    - `PartCardProps`
    - `PartFoldState`
    - `PartFullProps`
    - `PartPanelProps`
    - `PartPaneProps`
    - `PartStandInProps`
    - `PartStateProps`
  - Exports (values):
    - `Part`
    - `PART_OWED_END`
    - `PART_OWED_START`
    - `partOutEdgeEndVar`
    - `partOutEdgeStartVar`
    - `partOwedEndVar`
    - `partOwedStartVar`
- Cross-plugin:
  - Uses tokens: 68 vars — full list in [REFERENCE.md](./REFERENCE.md)
    - `ui/tokens/surface-parts` ×51
    - `ui/tokens/density` ×10
    - `ui/tokens/color-palette` ×7
  - Imported by: 49 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `apps` ×17
    - `debug` ×11
    - `primitives` ×6
    - `tasks` ×5
    - `conversations` ×4
    - `auth` ×2
    - `backup`
    - `infra/background/catalog`
    - `shell/health-report`
    - `ui/theme-engine/theme-customizer`
- Exemptions:
  - Exempted by:
    - `active-data` (6 debt)
    - `apps-core` (1 debt)
    - `apps/agent-manager` (1 debt)
    - `apps/browser` (1 debt)
    - `apps/chord` (4 debt)
    - `apps/deploy` (22 debt)
    - `apps/desktop` (1 debt)
    - `apps/events` (2 debt)
    - `apps/file-explorer` (5 debt)
    - `apps/home` (1 debt)
    - `apps/isle` (1 debt)
    - `apps/mail` (1 debt)
    - `apps/pages` (13 debt)
    - `apps/places` (0 debt)
    - `apps/plugin-studio` (6 debt)
    - `apps/prototypes` (8 debt)
    - `apps/sonata` (34 debt)
    - `apps/website` (1 debt)
    - `auth` (3 debt)
    - `backup` (1 debt)
    - `build` (4 debt)
    - `code-explorer` (3 debt)
    - `companions/menu-bar` (1 debt)
    - `companions/panel` (1 debt)
    - `config_v2` (7 debt)
    - `conversations` (71 debt)
    - `debug` (47 debt)
    - `fields/date` (1 debt)
    - `fields/formatted-text` (1 debt)
    - `fields/json` (1 debt)
    - `fields/multiline-text` (1 debt)
    - `fields/reorder-tree` (1 debt)
    - `fields/secret` (1 debt)
    - `framework/browser-server` (1 debt)
    - `framework/web-core` (1 debt)
    - `hints` (1 debt)
    - `history` (1 debt)
    - `infra/attachments` (1 debt)
    - `infra/claude-cli` (1 debt)
    - `infra/events-test` (1 debt)
    - `integrations/youtube` (1 debt)
    - `layouts/miller` (1 debt)
    - `map` (1 debt)
    - `media/player` (1 debt)
    - `network/live` (1 debt)
    - `page` (1 debt)
    - `plugin-meta/exhibits` (3 debt)
    - `plugin-meta/facets` (1 debt)
    - `plugin-meta/plugin-view` (1 debt)
    - `primitives` (0 debt)
    - `reorder` (1 debt)
    - `reports` (1 debt)
    - `review` (6 debt)
    - `screenshot` (4 debt)
    - `search` (1 debt)
    - `shell` (6 debt)
    - `stats` (1 debt)
    - `tag-tree` (1 debt)
    - `tasks` (14 debt)
    - `ui` (0 debt)
    - `wish` (1 debt)

<!-- AUTOGENERATED:END -->
