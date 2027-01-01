# collapsible

## `Collapsible` vs `CollapsibleProvider`

`Collapsible` is the provider **plus** a wrapper `<div data-slot="collapsible">`
— the box that gives the group an element to style, a `data-state` hook, and (for
a plain `<Sticky>` header inside it) its own sticky containing block. It is the
default; reach for it unless the wrapper is actively in the way.

`CollapsibleProvider` is the same state with **no DOM at all**, so the trigger and
the content land as **siblings in the parent's own layout**. Use it when a box of
the collapsible's making would break that layout:

- **a subgrid row** — a wrapper would displace the `col-span-full` children out of
  the grid, so the columns stop aligning;
- **a sticky stack** (`css/sticky/stack`) — a wrapper becomes each header's sticky
  containing block, so the header un-pins as soon as its own section scrolls away,
  which is precisely what the stack must not do. The DataView list view uses it
  for this reason: all its group headers must share the list as one containing
  block to stack.

Both take the same `UseCollapsibleOptions` (`open` / `defaultOpen` /
`onOpenChange`); only `Collapsible` takes `className`, since only it has an
element to put it on. `CollapsibleTrigger` / `CollapsibleContent` /
`CollapsibleChevron` read the context and work identically under either.

## Open state survives a reload: `keep`

Open / closed is view state (kept-state's view tier, keyed by the pane or
tab it renders in). Give an uncontrolled collapsible `keep="<id>"` — stable
across a reload, unique among the kept collapsibles of one place — and a
remount, tab switch or reload gives its state back. Without `keep` the state
lives as long as the component; a controlled one (`open`) is its owner's to
keep. `useExpandAll(ids, { keep })` requires it.

## The content is never `{open && …}`

A disclosure's content folds with motion — through `CollapsibleContent`, or
`FoldMotion`. A bare `{open && <Body/>}` mounts and unmounts it in one frame.
Three guards hold that line, each on what the others cannot see:

| Guard | When | Catches |
|---|---|---|
| `collapsible/no-adhoc-disclosure-trigger` (lint, syntactic) | before landing | a trigger not taken from a fold primitive: a raw `aria-expanded`, a native `<details>` (below) |
| `collapsible/no-unanimated-disclosure` (lint, data flow) | before landing | the common spelling: a JSX gate on the hooks' own state — `open` from `useCollapsible` / `useCollapsibleContext`, `expanded.has(…)` from `useExpandAll` |
| the fold check (run time) | first open | every other spelling: a trigger whose regions hold no open `FoldMotion` that saw the flip (`no-fold` / `mounted-open`, below) |

`no-unanimated-disclosure` is a guard, not the fix: the hooks hand out `open`,
which a trigger's chrome needs, so content can be gated on it. It moves the
common spelling (`x && <…>`, `x ? <A/> : <B/>`, `x && xs.map(…)`) from the fold
check's report to lint time; a gate it does not follow (another component, a
derived local, an early `if (!open) return`) is the fold check's. A
conditional INSIDE the trigger (a chevron or label swap on the element
spreading the trigger bag, or `CollapsibleTrigger`) is the trigger's own
chrome and passes. A summary/full swap is ONE `FoldSwap`
(`<FoldSwap {...contentProps} closed={summary}>{full}</FoldSwap>`, below),
never two folds; a one-way inline "+N more" in a wrapping chip row is not a
disclosure and stays a plain slice.

**The limit every guard shares**: a toggle on a plain boolean (`useState`)
that reports its state nowhere — no trigger bag, no `aria-expanded` — is
invisible to all three. Nothing in the code says it is a disclosure. Such a
toggle is an accessibility bug of its own; giving it `useCollapsible`'s trigger
bag brings it under the fold check.

## A trigger comes only from a fold primitive: no raw `aria-expanded`

`aria-expanded` makes an element a disclosure trigger; written by hand it
promises a fold nothing answers for (a trigger in a child and its gate in the
parent escapes the data-flow rule above). `collapsible/no-adhoc-disclosure-trigger`
is syntactic and rejects, anywhere but the files that own a trigger:

- `aria-expanded` as a JSX attribute, on a host tag or a component;
- `"aria-expanded"` as an object-literal key (a props bag built by hand);
- `setAttribute` / `toggleAttribute("aria-expanded", …)` and the reflected `ariaExpanded` (assigned or as a key);
- a native `<details>`.

Take the trigger from the primitive that folds the content instead:
`useCollapsible`'s `triggerProps` / `triggerControlProps` (block folds,
below), or `useRowFold().disclosure(key)` / `RowFoldColumn` (rows that come and
go in a flat list, `virtual-rows/row-fold`). A **popup** is not a fold and
passes: the same element (or object) carries `aria-haspopup` (not `false` / `undefined`;
a spread bag does not count) or `role="combobox"`. Never reported: Tailwind `aria-expanded:`
variants, `[aria-expanded]` selectors, `getAttribute`, type members,
destructuring and reads (`bag["aria-expanded"]`).

Known gaps of this rule (it reads one element or object at a time):

- an `aria-haspopup` whose value is an expression (`aria-haspopup={menu ? "menu" : undefined}`)
  counts as a popup, so a real fold trigger written beside it passes;
- a popup bag spread onto an element (`{...popupProps}` carrying `aria-haspopup`)
  is not recognised as a popup: spell `aria-haspopup` on the element itself;
- `data-view/plugins/list`'s `list-view.tsx` is exempted as a whole file
  (`sanctioned`), so a new hand-written trigger there passes.

The owners self-exempt per file as `sanctioned` in their own `exempt/index.ts`
(this plugin's hook and compound, `css/row`'s `SectionHeaderRow`, row-fold,
the data-view fold rows, the floating action's hover disclosure, the website
iceberg's imperative scene). A feature site not migrated yet is `debt`, naming
the task that moves it (`./equin exempt list`). No flaw: JSX takes any ARIA
attribute on any element and the DOM lets any code set one, so no API can
withhold `aria-expanded` — the primitives offer the right spelling and the
rule refuses the other.

`FoldMotion` and `CollapsibleContent` take no `id` / `role`: a region's id and
role come only from its fold token, so no box can hand-name the region a
trigger's `aria-controls` points at.

## `useCollapsible` hands out a trigger bag and a content bag

`useCollapsible()` is for building your **own** trigger and content.
`contentProps` (`open`, `warm`, `fold`) goes on a `<FoldMotion>`, so the
content folds and the trigger's `aria-controls` points at it:

```tsx
const { open, triggerProps, contentProps } = useCollapsible();
<button {...triggerProps}>…<CollapsibleChevron open={open} /></button>
<FoldMotion {...contentProps}><div className="pt-2">{body}</div></FoldMotion>
```

`open` is for the trigger's chrome. Which trigger bag you spread depends on one
question: **do you own the element?**

- **`triggerProps`** — you render a raw `<button>` (or `as="button"`). It adds
  `type="button"`, without which the trigger submits any surrounding form.
- **`triggerControlProps`** — the host owns its element (`Row`, `Button`). Same
  `aria-expanded` / `aria-controls` / `onClick`, no `type`: `Row` infers its
  element from its props and stamps `type` itself, so handing it one is a type
  error.

`triggerProps` is built by spreading `triggerControlProps`, so the two can never
disagree about what the trigger does. Before the split, the only bag carried
`type` and a host that owned its element had to hand-pick the three fields it
could accept — which is how `sidebar-pane-section` used to read them one by one.

### A trigger names only a fold the hook issued: the fold token

`contentProps.fold` is an opaque **fold token** (`FoldToken`,
`web/internal/fold-token.ts`), minted by the hook once per region. The
region's id is never handed out on its own (`contentId` is gone, from the
return and from the context): `FoldMotion` reads it off the token, so the box
carrying the id — the one the trigger's `aria-controls` names — is always a
`FoldMotion`, and it takes the `region` role with it. `FoldMotion` takes no
`id` / `role` prop, so no box can name the region by hand; spread the bag. A reader that
needs the trigger's attributes (a `Row`, a fact row) spreads the trigger bag
(`triggerControlProps`, `CollapsibleTriggerBag`). A fold whose content must
never mount before it opens (the health report mounts a row's detail only
once expanded) says `warm: false` (`useCollapsible`, `Collapsible`,
`CollapsibleProvider`): its content is never warmed (the trigger bags are
unchanged, so a reader still spreads them whole).

A mounted `FoldMotion` registers under its token (`registerFold`) for as
long as the component is mounted — closed and cold too, drawing nothing —
with the open state it renders and whether it saw a flip to open while
mounted (`opened`). The fold check reads it. A token the hook did not mint
throws.

### The fold check: a trigger that opens onto no fold is reported

`useCollapsible` hands out `open`, which legitimate readers need (a chevron,
a label, a socket enabled only while open), so content can still be gated on
it in any spelling — in another component, through a derived local, behind
an early return or a loading branch — and no type or lint follows every one.
So the hook checks at run time (`web/internal/fold-check.ts`): when `open`
flips false → true after mount, once the commit's layout effects have run
(a passive effect), every region's token must hold a mounted `FoldMotion`
that is open and saw that flip. Otherwise:

- **`no-fold`** — no `FoldMotion` holds the token: the content bag was never
  spread on one, or the one it was spread on is not rendered (the trigger
  drawn over a loading branch, `{open && <FoldMotion …>}`).
- **`mounted-open`** — one holds it, but it mounted already open in the
  flip's commit: it is gated on `open` somewhere above it.

Either is emitted into `unanimatedDisclosureSink` (drained into an
`unanimated-disclosure` report by `reports/unanimated-disclosure`, naming the
trigger — the element whose `aria-controls` lists the region) and, in dev, a
`console.error`. It never throws: the content still shows. Not checked: content
that starts open (no flip), a close, a reopen mid-fold or a warm mount (the
`FoldMotion` was there), a static render (no effects), and
`prefers-reduced-motion` (a fold lands in one frame anyway). With `parts`,
each region is checked.

The fix is always the same: render the `FoldMotion` whenever its trigger is
drawn, and put what gates the content (loading, an error, an empty state)
INSIDE it. The flashcards deck card draws its fold while its detail loads,
opening onto the loading state; the agent thread folds its turns and composer
as two `parts`. A hook used only as state, with no content of its own, is no
collapsible — hold the state yourself. Rows a trigger tucks away in a list
are its `parts`: Mail's sidebar "More" folds each tucked view
(data-view's `ViewList` `tucked.fold`). Rows that fold in a flat list are not a collapsible's either:
their header takes row-fold's trigger (`SectionHeaderRow`'s
`SectionHeaderRowFoldTrigger`, what `DataTable` hands a group header).

`Compensates for:` `useCollapsible` hands out `open`, so content can be gated
on it in any spelling (task-1797347932-nyb2mp). Jsdom cases:
`web/__tests__/fold-check.test.tsx`.

### One trigger over several regions: `parts`

`useCollapsible({ parts: ["nav", "pinned"] })` returns `partProps(key)`
instead of `contentProps`: one content bag per region, each its own
`<FoldMotion {...partProps("nav")}>`, while the trigger's `aria-controls`
names them all (space-separated). Keys are the regions' identity: a part's id
is minted once per key, so re-creating the `parts` array keeps it. A key not
declared throws. An empty `parts` is a trigger over no region at all (Mail's
More when every listed tucked view is the active one): an empty
`aria-controls`, and nothing for the fold check to find. Name the hook's return by its type (`UseCollapsibleReturn`,
`UseCollapsiblePartsReturn<K>`), never `ReturnType<typeof useCollapsible>`:
the hook is overloaded.

### The compound context carries the bags

`useCollapsibleContext()` (`CollapsibleCtx`) is `{ open, toggle,
triggerControlProps, contentProps }`: a piece under a `<Collapsible>` that is
the trigger spreads `triggerControlProps` (`SectionHeaderRow` does,
`CollapsibleTrigger` does), the content is `CollapsibleContent` (a `FoldMotion`
on `contentProps`). `open` is for chrome and for code that must know the state
(the Claude sign-in remedy opens its row before signing in).

## `CollapsibleContent` folds with motion

A flip of `open` after mount tweens the content's height and opacity (200 ms
for a short fold, the chevron's quarter turn on the same clock — `foldTiming`
from this plugin's `core`, the one fold timing flat-list folds
(`virtual-rows/row-fold`) read too). A long fold runs a little longer (capped
at 300 ms) and an opening starts gentler than a close, so a screenful of
rows arriving moves at a readable speed per frame instead of jumping ~150 px a
frame; a close keeps the content mounted
(and `inert`) until its fold-away has run, then unmounts it as before. It folds
away the children of its last open render, so content its owner drops in the
closing commit (a live DataView section releasing its rows) still folds. Content
that starts open just appears — a page of open sections never unfolds on load.
A flip mid-tween reverses from the in-flight frame. Under
`prefers-reduced-motion` the tween has no duration.

The tween runs on a wrapper the primitive owns (`data-slot="collapsible-content"`,
which carries the `id` / `role` (from the fold token) and `data-state`); the caller's `className` and
props go on the box inside it. So padding, a border or a rule tweens down with
the rest instead of the fold stopping at the padding and then jumping, and the
wrapper clips only while it moves — a sticky header or a spilling popover inside
settled-open content is never cut. Every collapsible therefore animates; there is
no per-site opt-in to forget.

`FoldMotion` is that tween on its own — `open` plus children, no collapsible
context, no `region` role — for a fold whose open state lives elsewhere: a
`useExpandAll` list each row's diff, an open fold row's members. Never in a
flat list (closing a node removes sibling rows — the tree, a section of
rows): those fold through `virtual-rows/row-fold` (`RowFoldColumn` /
`useRowFold`), which moves rows by transform and clip instead of tweening a
height that relays out every row below. Given a `fold` token (spread from
`contentProps` / `partProps`) it is a collapsible's region: its id and
`region` role come from the token. `CollapsibleContent` is `FoldMotion` on
the context's `contentProps`. Its props land on the moving box, so padding, borders and vertical
margins go on a box INSIDE it; a sideways bleed (a negative inline margin) may
sit on it. `onOpened` fires once an unfold has settled at full height — the
moment the content's final layout is on screen, e.g. to scroll an action inside
it into view (the website contact card brings its Send button up this way). `onClosed`
fires once a fold-away has run, as the box unmounts — for an owner keeping
content drawn only for its fold-away (a member leaving an open fold row in
the DataView list) to let it go.

The tween caps `max-height` and its far end is the box's own size measured with
the cap released, never `scrollHeight` — the same motion for a block, and the
only one that folds a box its parent sizes: the sidebar section is a `flex-1`
cell of its column, and as it folds its siblings take the room back.

An unfold follows its content. Content that sizes itself after the mount — a
fitted `InlineFrame` (its height arrives by message from inside the frame), an
image loading — would otherwise leave the tween settling at the stale size
measured on its first frame, then jump. While an unfold runs, a
`ResizeObserver` on the content's own boxes (never capped by the tween; seen
through `display: contents` wrappers such as a slot's item boxes, which have no
box to observe) restarts it from the in-flight frame towards the new natural
height. Once settled, the cap is gone and later growth is plain layout. The
Mail reader's messages unfold this way.

A restart is decided by the content's height (the span of its boxes, first
read with the far end) CHANGING from its last read — never by comparing it with the far end, the
box's height, which a parent may set apart from the content (a flex item its
column shrinks), so the two need never agree. The content is watched once per
unfold, not per restart, so a restart queues no read of its own.

An unfold survives a slow mount. Mounting a long list can hold the main thread
for hundreds of milliseconds, and the browser dates an animation from a frame
stamp taken before that work — so a tween started in the commit had already
elapsed by first paint and the content snapped open. The commit therefore only
pins the box at its first frame; the tween starts on the next animation frame,
measures the natural height there, and sets its `startTime` to
`performance.now()`. That clock is `startFold(box, { immediate }, start)`
(web), shared with `virtual-rows/row-fold`, so every fold starts the same way.

**A fold says only that layout is moving.** From the commit until its `end()`
the clock declares the box's motion (auto-scroll's `declareLayoutMotion`), so
the scroll owner of every owned scroller around it reconciles each frame of
the tween — an `el.animate()` fires no event. What stays still is the owner's
rule, **what the reader pressed does not move**, and the owner holds the
scroller's end so content folding away there leaves room instead of clamping.
A fold does not say whether it closes or what it hangs from: it cannot know.
The same fold is a shrink in one composition and part of a growth in another
— opening a Mail message closes its header's preview line (a `FoldMotion`)
while the thread grows; told it closed, the old hold took the shrink's
anchor and the body unfolded out of view (task-1797374169-4kx109).

A fold's motion lasts as long as its layout changes: an unfold's run ends when
it settles, a fold-away's in the commit that unmounts its box, which also
lays out what its owner drops with it (`onClosed`). A `PinnedFold` head
un-pins there, into the flow; ended a commit earlier (at the tween's finish),
the owner never saw that frame and the header dropped 8 px after a Mail
message was folded from its pinned header.

There is no hold of the fold's own: the fold clock's old `unownedHold` (a
`holdScrollRoom` for a scroller not owned yet) went at stage 3
(task-1797538775-gp8lt5), every vertical scroller being owned.

## A fold that peeks: `peek`

`<FoldMotion {...contentProps} peek="4.6lh">` keeps its content drawn and live
while closed, clamped to that CSS length and fading out at its foot; opening
and closing tween the clamp to the full height and back on the same element.
For a preview that must be the content itself — a clamped editor (the pasted
text block: folded, its first lines are still the textarea; no remount, so the
caret and undo history survive a toggle). Closed, the clamp's overflow is
`hidden`, not `clip`, so a caret moving below it scrolls the preview. Without
`peek`, closed content is folded away and unmounted; a summary/full swap of
two different contents is a `FoldSwap` (below). The fold check sees a peek like any
fold (mounted closed, it sees the flip).

Whether the content is taller than its peek is measured (its own boxes'
rendered height against the box as its clamp holds it, on mount — after
layout, before the first paint — and on every resize, in the observer's
delivery so grown content is never painted unclipped), never guessed from
characters or lines. Open, it is measured only while unknown (a peek mounted
open): the answer changes nothing drawn until the next close. Content that fits is drawn whole: no fade, no clip, and
`onPeekOverflow(false)` tells the caller to draw no trigger. `expandable`
(read-only content behind a Show more button) is this fold: a peek in px, its
button the hook's trigger.

`peekEdge="cut"` drops the fade: a plain edge, for a clamp at a line the
content marks as an end rather than a preview cut mid-way. A changed `peek`
moves the clamp at once while the fold rests closed (a fold in flight keeps
its own far end, and lands on the peek asked for by then): the clamp can be a
line measured inside the content, known only once it lays out.

**A summary/full swap where the summary is the start of the full content is
a peek, not two folds.** Mail's quoted history was two fitted frames, the
body cut before the history folding away as the whole body unfolded. The
whole frame is 0 px until its document reports its height (~100 ms after the
press: warmed under `display: none`, a frame lays nothing out), so the pair
shrank first and the "…" under it rose up to 110 px in a thread too short to
scroll — nothing for the scroll owner to scroll by
(report-1797546289-kp5nv1). Now one frame of the whole body, peeked at the
line its document reports the history starts at (`InlineFrame fit line`), so
"…" only unfolds what is already laid out.

## A swap of two contents: `FoldSwap`

`<FoldSwap {...contentProps} closed={summary}>{full}</FoldSwap>` shows one of
two DIFFERENT contents in one place — a summary row ↔ the code, a teaser
button ↔ the form it grows into, a preview line ↔ the addresses, a form →
"sent". **One box, one clock**: in the flipping commit the box is locked at
the outgoing content's height (min- and max-height, so a flex parent cannot
size it either), the outgoing side is laid over the incoming one (absolute,
from the box's top) and the incoming one starts transparent; the next frame
(`startFold`, as every fold) reads the incoming content's own height and
tweens the lock there, the two fades on the same timing; at the end the lock
goes and the outgoing side is unmounted. So the layout moves monotonically
from one height to the other and never gets shorter than both on the way.

It replaced two folds side by side (`<FoldMotion open={!open}>` +
`<FoldMotion {...contentProps}>`), which ran on two clocks: an unfold starts
gentler than a fold-away, so their sum dipped for a frame or two, and an
incoming content that sizes itself late (a fitted frame, 0 px until its
document reports) made it dip by the whole outgoing height. With the scroller
at 0 the scroll owner has nothing to scroll by, so what the reader pressed
below the pair moved (report-1797546289-kp5nv1; task-1797562584-w9plzd:
`anchor-invariant.ts`' `swap-*` cases on the `collapsible/fold-swaps`
exhibit, red at −0.7 to −5.4 px with two folds). `collapsible/no-fold-pair`
refuses two folds side by side on different open states (a guard: `Compensates
for:` `FoldMotion` takes any `open`, so a pair can still be written across
components), and `kind="state"` exists only on `FoldSwap`, so the usual mark
of a swapped-in state is a type error on a `FoldMotion`.

- **Not known yet is held, not read as 0.** Content that sizes itself late
  says so with `element-size`'s `SIZE_PENDING_ATTR` (a fitted `InlineFrame`
  carries it until its document reports): while the incoming side holds one,
  the box stays at the outgoing height with nothing fading, and the tween
  starts once the size is known — heard by the incoming side's size or by
  the mark going (a frame reporting 0 changes no size), under reduced motion
  too. Only a LAID-OUT pending box holds: one under a nested closed fold
  (`display: none`) reports nothing until shown (the fit reporter posts no
  height while its viewport has no width — that 0 was read as a size and the
  warmed swap shrank to nothing first). Late growth after the start restarts
  the tween and its fades from the frame they are at, as an unfold follows
  its content.
- **Its props** are `FoldMotion`'s bag (`open`, `warm`, `fold`: spread
  `contentProps`) plus `closed`, `kind`, `onOpened` / `onClosed`. The region's
  id and role go on the open content's box, so the trigger's `aria-controls`
  names the full content. The trigger may sit inside the closed side (the
  code block's summary row, the contact card's "Get in touch").
- **A `PinnedFold` takes `closed`** too: Mail's message body swaps with its
  folded files row under the pinned header.
- `closed={null}` is a plain unfold, for a site whose loading branch swaps
  and whose loaded branch must keep the same fold instance (the Flashcards
  deck card).
- At rest only the shown side is mounted (the open one also while `warm`);
  the leaving side draws what it last drew shown, so an owner may drop it in
  the swapping commit.

Sites: the code block (`page/code-block`), the website contact card (button
↔ form, form → sent), Mail's message (preview line ↔ addresses, body ↔ files
row) and the Flashcards deck card.

## A head pinned over its fold: `PinnedFold`

A header that pins while its body is open (a Mail message's header, an open
list row over its detail, an open fold row over its members) is
`<PinnedFold head open pin>{body}</PinnedFold>` — never a hand-written
`<Sticky active={open}>` beside a `<FoldMotion open={open}>`. Its job is
layout only: the head stays pinned until the fold-away has RUN (`onClosed`),
not only while `open` — a head un-pinned in the commit that starts the fold
jumps to its place in the flow (the top of its body, often far above the
viewport). It keeps nothing on screen itself: on an owned scroller the head a
reader pressed stays where it was pressed (the owner's rule; the head carries
`data-pin-head`, so a press on it partly above the scroller's top brings it
down once to where it pins). Head and body are siblings in the
caller's box (its sticky containing block); `pin` is the `Sticky`'s props,
without `active`.

An unfold does not wait for its mount when the pointer rested on the trigger
first (or focus is on it). The trigger bags (`triggerProps` /
`triggerControlProps`, `CollapsibleTrigger`, `SectionHeaderRow`) carry
`warmHandlers`: 100 ms of the pointer resting on the trigger (the hover intent
of `overlay/hover-popover`'s `createHoverIntent`), or focus, sets `warm`, and
`FoldMotion` (`warm`, carried by `contentProps` and `CollapsibleContent`)
mounts the content under `display: none` while closed — so the click only lays
it out. A pointer sweeping past a list of headers warms none of them, and
leaving (or blur) lets it go: a closed section's content is mounted only while
its trigger is under the pointer or focused, never left live in the
background.

## Closed content: unmounted live, in the markup statically

- **Live, by default, closed content is unmounted** (warm aside, above): a
  transcript of closed tool-call cards, a tree of closed nodes cost nothing while
  closed.
- **In a static render** (`dom/render-mode`: the website's crawlable snapshot,
  never hydrated, so nothing can open a fold) a closed fold's content is
  rendered, under the `hidden` attribute, so a robot reads its text. React 19
  writes `hidden` only as a boolean (`hidden=""`, never `until-found`); the
  snapshot is hidden whole anyway, so the text is what counts.
- **…unless a swap swaps states, not content** (`FoldSwap kind="state"`):
  a form and the confirmation that replaces it once sent, say. The state the
  flow is not in does not exist yet — "Message sent" before anything was — so
  a static render leaves it out, as a live page does. The default,
  `"disclosure"`, writes the hidden open content, hidden. A swap's closed side
  is never written while open.

The clock costs no frame — its callback runs before the very next paint — so a
fold that starts late is waiting on the commit's own work. Measure before
blaming the motion: `e2e/fold-latency.ts` (`--path /agents/c/<conv> --trigger
Expand`) clicks first opens and prints, per click, the handler time, click →
first motion, and the long tasks between; a Chrome trace of the same click
splits those into script / style / layout. The ~0.3 s first-open lag on
transcript cards was a full restyle of the pane (every element, ~37k), caused
by an unanchored `:has()` in `css/scroll` — not the fold, nor the mount (see
the scroll plugin's CLAUDE.md and the `css:no-unanchored-has` check).
`e2e/fold-motion.ts` samples the height per frame around a fold and an unfold
(`--path /agents --header Queue`).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Accessible collapsible primitive with controlled/uncontrolled support and a built-in chevron indicator. Compound components for standard layouts; useCollapsible hook for custom triggers.
- Web:
  - Uses:
    - `primitives/css/motion.prefersReducedMotion`
    - `primitives/css/sticky.Sticky`
    - `primitives/css/sticky.StickyProps`
    - `primitives/css/ui-kit.cn`
    - `primitives/css/ui-kit.SingleLineProvider`
    - `primitives/dom/after-layout.watchMutations`
    - `primitives/dom/auto-scroll.declareLayoutMotion`
    - `primitives/dom/auto-scroll.PIN_HEAD_ATTR`
    - `primitives/dom/box-presence.generatesBox`
    - `primitives/dom/element-size.pendingSizesIn`
    - `primitives/dom/element-size.SIZE_PENDING_ATTR`
    - `primitives/dom/element-size.useResizeObserver`
    - `primitives/dom/element-size.useResizeObserverSet`
    - `primitives/kept-state.defineKept`
    - `primitives/kept-state.useKept`
    - `primitives/latest-ref.useLatestRef`
    - `ui/icons.Icon`
  - Exports (types):
    - `CollapsibleChevronProps`
    - `CollapsibleContentBindProps`
    - `CollapsibleContentProps`
    - `CollapsibleCtx`
    - `CollapsibleProps`
    - `CollapsibleProviderProps`
    - `CollapsibleTriggerBag`
    - `CollapsibleTriggerControlProps`
    - `CollapsibleTriggerProps`
    - `CollapsibleWarmHandlers`
    - `ExpandAllButtonProps`
    - `FoldMotionProps`
    - `FoldSwapProps`
    - `FoldToken`
    - `PinnedFoldProps`
    - `UnanimatedDisclosureCause`
    - `UnanimatedDisclosureFault`
    - `UseCollapsibleOptions`
    - `UseCollapsiblePartsOptions`
    - `UseCollapsiblePartsReturn`
    - `UseCollapsibleReturn`
    - `UseExpandAllReturn`
  - Exports (values):
    - `Collapsible`
    - `CollapsibleChevron`
    - `CollapsibleContent`
    - `CollapsibleProvider`
    - `CollapsibleTrigger`
    - `ExpandAllButton`
    - `FoldMotion`
    - `FoldSwap`
    - `PinnedFold`
    - `startFold`
    - `unanimatedDisclosureSink`
    - `useCollapsible`
    - `useCollapsibleContext`
    - `useExpandAll`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --accent`
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --muted-foreground`
    - `ui/tokens/density --space-xs`
    - `ui/tokens/shape --radius`
    - `ui/tokens/shape --spacing`
    - `ui/tokens/type-scale --font-scale`
    - `ui/tokens/type-scale --font-size-caption`
    - `ui/tokens/type-scale --font-weight-normal`
    - `ui/tokens/type-scale --line-height-caption`
  - Imported by: 77 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `apps` ×16
    - `conversations` ×16
    - `ui` ×14
    - `primitives` ×12
    - `plugin-meta` ×4
    - `review` ×3
    - `auth` ×2
    - `tasks` ×2
    - `companions/panel`
    - `config_v2/settings`
    - `debug/read-set`
    - `infra/claude-cli/sign-in`
    - `page/code-block`
    - `reorder/node-types/header`
    - `reports/unanimated-disclosure`
    - `shell/health-report`
- Exemptions:
  - Exempts itself from:
    - `line/no-raw-single-line-provider` — `web/internal/collapsible.tsx` (sanctioned)
    - `collapsible/no-adhoc-disclosure-trigger` — `web/internal/use-collapsible.ts`, `web/internal/collapsible.tsx` (sanctioned)
  - Exempted by:
    - `apps/website/pages/foundations` (0 debt)
    - `primitives/collapsible` (0 debt)
    - `primitives/css/row` (0 debt)
    - `primitives/data-view` (0 debt)
    - `primitives/data-view/gallery` (0 debt)
    - `primitives/data-view/list` (0 debt)
    - `primitives/data-view/table` (0 debt)
    - `primitives/overlay/floating-action` (0 debt)
    - `primitives/tree` (0 debt)
    - `primitives/virtual-rows/row-fold` (0 debt)
- Core:
  - Exports (types): `FoldTiming`
  - Exports (values):
    - `FOLD_MS`
    - `foldTiming`

<!-- AUTOGENERATED:END -->
