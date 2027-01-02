# halo

The **halo** — a glow around something with no inside (a status dot, a
playhead knob, a thin divider, a round play button), painted in room the halo
owns.

```tsx
<Halo spread={3} ringClassName={cn("outline-info/18")}>
  <StatusDot tone="live" />
</Halo>
```

`<Halo>` wraps its child in a box whose **padding is the spread**: the glow is
laid out like content (the halo's box is the child plus `spread` on every
side), so a parent that clips it — a scroller, an `overflow: hidden` bar — or a
neighbour that covers it does so visibly, as it would cut the child, instead of
silently truncating a ring that overflowed into someone else's room. The ring
is drawn inside that box: an outline on a click-through layer filling it,
pulled back by the spread, so it runs from the child's edge to the halo's.
Nothing outside the halo's box is painted, so ui-kit's outside-ring lint and
checks, which admit no vouch, pass it.

Props:

- `spread` — how far the ring reaches past the child, in px: `1 | 2 | 3 | 4 |
  6 | 8 | 12 | 14` (`HaloSpread`; add a value, with its rule in `halo.css`, when a
  halo needs it — a 3.5px ring rounds to 4).
- `shape` — `round` (default: `rounded-full`, a dot, a disc, a pill button),
  `square` (a bar, a short line), or `vertical-line` / `horizontal-line` (a
  line that runs the length of its container — a divider, a separator: the
  room and the ring are on its two long sides only, so it still reaches both
  ends; the ring's end bands are masked off inside the halo's box).
- `ringClassName` — the ring's colour, a `ClassName` (`cn("…")`): `outline-<colour>` with its state
  variants and a transition or animation of the colour or opacity. Nothing
  else: the geometry is the primitive's.
- `ringColor` — a colour that is data, not a theme token (a track's colour
  the user picked): any CSS colour, set on the ring as is (`color-mix(in
  oklab, ${color} 20%, transparent)`). One of `ringClassName` / `ringColor`
  is required; given both, `ringColor` is the colour (no state variant can
  change it — pass the colour of the state the child is in) and the class may
  still carry its transition.
- `pulse` — the ring grows from the child's edge out to `spread` and fades,
  looping; at rest at its full spread under reduced motion.
- `childRadius` — the child's own radius step (`sm` … `4xl`), when it has
  corners: the halo's are that plus the spread. `{ px }` for a radius that is
  data, not a token (the hints stage rounds its halo like the target it is
  placed over, measured at run time).
- `className` — where the halo sits in its parent (margin, alignment,
  position). The halo's box is what the parent lays out.

## Using it

- **Reserving the room moves things.** The halo's box is `2 × spread` wider and
  taller than its child. A child that used to overflow its ring into a gap now
  takes that gap: drop a margin or padding that made room by hand (the media
  dial's needle moved 2px down for its ring — the halo does that itself).
- **Placing it.** The halo's box is what its parent lays out, so the halo
  takes the placement the child had — the same `<Pin>` / `<Placed>` /
  layout primitive around it, or the child's stylesheet class moved onto the
  halo — and the child sits in flow inside it. Where the child's centre was
  the anchor (a playhead at `left: x%` with a `-50%` translate) nothing else
  changes; where its edge was, shift by the spread. `halo.css` is in the base
  layer, so a utility or a stylesheet class on the halo beats its defaults
  (`inline-flex`, shrink-wrapped, `relative`, round): `flex w-full` makes it
  fill a cell (and the child fills the halo), a position class moves it.
- **Other corners.** `round` is `rounded-full`, `square` is none. A child
  with its own radius token (a `rounded-md` button, a `rounded-2xl` card)
  passes it as `childRadius="md"`: the halo's corners are then the child's
  radius PLUS the spread (from the theme's `--radius-<step>`), so the ring's
  inner edge meets the child's corner. A stylesheet child with a literal
  radius sets the halo's `border-radius` (radius + spread) on its own class.
- **Filling a grid cell.** A grid item stretches both ways by default, so a
  halo in a cell already fills it; the child fills the halo with
  `fillClasses("x")` (css/fill) — the gallery's app cards.
- **From a stylesheet** (a site whose ring was a `box-shadow` in its `.css`):
  pass the site's own class as `ringClassName` (`cn("my-button-halo")`) and set `outline-color` on it
  there, with whatever selectors the old ring used — the ring layer is the
  halo's LAST child, so a state of the child reaches it as a sibling
  (`.my-button:hover ~ .my-button-halo { outline-color: … }`), and a keyframe
  animates its `outline-color` or `opacity`. The geometry (`box-shadow: 0 0 0
  Npx …`) is deleted, not ported.
- **A blur glow** (`0 0 16px primary`, on top of the ring) is not reserved:
  light, not an edge, and not an outside ring to the lint. Keep it as the
  child's own shadow; where something cuts it, it fades out there.
- **A pulse** reserves its farthest reach: `spread` is where the pulse ends, so
  a pulse never leaves the room. A pulse of another shape (a colour fade, a
  breathing opacity) is an animation in `ringClassName` — without `pulse`,
  which would replace it.
- **A focus or hover ring** keyed by the child: the ring layer is the halo's
  last child, a sibling after the child, so `peer` on the child and
  `peer-focus-visible:outline-ring` (or `peer-hover:`) in `ringClassName`
  reach it; `group` on the halo works for a state of the whole.
- **Two rings** (a solid ring plus a pulse beyond it, a gap then a ring): nest
  two halos — the inner one's box is the outer one's child. A gap is a halo
  with a ring of the page background.
- **A halo around nothing** (a box placed over its target by coordinates,
  as the hints stage is): give the halo an empty child of the target's size
  and offset the placement by the spread (the hints stage places the outer
  halo `ring + pulse` further out on every side, sized `2 ×` that larger,
  and the halos and the empty child fill it).

- **A line the length of its container** (a swipe divider, a resize
  separator): `shape="vertical-line"` (or `horizontal-line`). The halo is then
  a block-level box filling its container's height (width) and the child
  stretches along it — give the child only its thickness (`w-0.5`). The
  container's length must be definite (a box placed with both edges, a
  stretched flex item); in an auto-height block the line has no length. The line's box grows
  by `2 × spread` across — a 1px separator becomes a 3px flex item with the
  line in its middle.
- **A child a library lays out** (a resizable panel's separator is the
  library's own element, a flex item of the group): put the halo INSIDE that
  element, so the element is the halo's box's parent and takes its size;
  a state of the element (focus) reaches the ring through `group` on it
  (`group-focus-visible/x:outline-ring`).

- **Built by a script** (a figure that draws its own DOM, with no React tree
  to render into): `haloElement(child, { spread, shape, ringClassName,
  pulse, className })` builds the same box around a DOM element and answers
  it; the script places it where the child went. To turn the child into
  something else later (a word into a button) without moving it, replace the
  halo's first child — the ring stays last. The story essay's friction chain
  does this.

## Which ring

A ring is one of three shapes ([`ui-kit` CLAUDE.md](../ui-kit/CLAUDE.md),
"Rings are drawn inside the box"); this plugin is the third:

1. **On its own box** — `state-ring(-thin)` + `outline-<colour>`.
2. **Over content** — the box holds what is marked: `<Ringed>`
   ([`css/ring`](../ring/CLAUDE.md)).
3. **Halo** — around something with no inside: `<Halo>`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The halo: <Halo spread> is a glow around something with no inside (a status dot, a knob, a thin line, a round button) that owns the room it is painted in — its spread is the wrapper's own padding, and the ring is drawn inside that wrapper, so a scroller or a neighbour cannot cut the glow without visibly cutting the thing it surrounds.
- Web:
  - Uses: `primitives/css/ui-kit.cn`
  - Exports (types):
    - `HaloChildRadius`
    - `HaloOptions`
    - `HaloProps`
    - `HaloRing`
    - `HaloShape`
    - `HaloSpread`
  - Exports (values):
    - `Halo`
    - `haloElement`
- Cross-plugin:
  - Imported by:
    - `apps/flashcards/round`
    - `apps/sonata/chord-chart`
    - `apps/sonata/progress/scrubber`
    - `apps/sonata/rich/rhythm-controls`
    - `apps/sonata/track-mixer`
    - `apps/website/landing/layers`
    - `apps/website/live-demo`
    - `apps/website/pages/apps`
    - `apps/website/pages/foundations`
    - `apps/website/pages/story/essay`
    - `companions/browser-extension/recorder`
    - `debug/queue`
    - `hints`
    - `map/google`
    - `media/play-button`
    - `media/player`
    - `primitives/css/color-picker`
    - `primitives/css/resizable`
    - `primitives/diff-view/swipe-compare`
    - `shell/health-report`

<!-- AUTOGENERATED:END -->
