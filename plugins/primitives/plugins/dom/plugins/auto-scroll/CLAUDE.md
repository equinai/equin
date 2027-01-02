# auto-scroll

The **scroll-owning** primitive: the one sanctioned home for driving a scroll
container. `no-adhoc-scroll-write` (see
[`scroll-safety`](../../../../../framework/plugins/tooling/plugins/lint/plugins/scroll-safety/CLAUDE.md))
bans `scrollTop =` / `scrollTo()` / `scrollBy()` repo-wide except in this
plugin's scroll funnels (each file named in its `exempt/index.ts`), so a new
scroll behavior belongs *here*, not in the consumer that wants it. Every
vertical scroller has ONE writer, the scroll owner (below); everything else
here is a navigation it hears (`announceNavigation`), a hand-off to it, or a
write it cannot see (a clone, the horizontal axis). The roles:

- **stick-to-bottom streaming** — `useStickyScroll` + `JumpToBottomButton` (child
  plugin [`jump-button`](plugins/jump-button/CLAUDE.md): it draws ui-kit's
  `Button`, and auto-scroll imports nothing of ui-kit, so ui-kit's own
  scrollers can call `useScrollOwner`), and `announceNavigation` (every navigating scroll writer calls it)
- **a glide in step with a transition** — `glideScroll(scroller, { left }, { duration, easing })`
  writes the offset frame by frame on a CSS `cubic-bezier` curve, so a scroll
  and a width transition beside it (miller's row) move as one motion; pass
  `follow: <that transition>` and the glide reads its elapsed time off the
  transition's own clock, so a long task that delays or eats the transition's
  start cannot pull the two apart
- **container-scoped positioning** — `scrollToBottom`, `scrollChildIntoView`
  (scroll only THIS container; never an ancestor, unlike `scrollIntoView`; it
  honours the child's CSS `scroll-margin` as `scrollIntoView` does, so a
  section under a pinned header declares the bar's height once)
- **gesture edge auto-scroll** — `useEdgeAutoScroll`
- **an element handed to the owner to keep where it is** — `actOn(el)`: a
  toggle the reader pressed that re-lays the content around it (a side
  note opening, a decision card's answer), a tile a zoom gesture is centred
  on. The owner of its scroll parent keeps it (an unowned parent: nothing) on screen through the re-layout; nothing is
  written here
- **a region whose rows the owner keeps** — `<OwnerAnchored>`: the box a
  windowed or paged list draws its rows in, out of the browser's scroll
  anchoring (`overflow-anchor: none`), so the owner's anchor (a row by its
  key) is the only one there (data-view's rows and paging footer)
- **the horizontal offset put back across a swap** — `restoreScrollLeft`
  (miller's row after a column change, the story figure's tabs). There is no
  vertical twin: a vertical offset is the owner's
- **an inner scroller's offset kept across a page reload and a return to its pane** — `useScrollAcrossReload`,
  by name: `<Scroll keep="name">` (run by the scroller's `OwnedScrollRoom`), view state of the
  ambient `KeepScope` (kept-state) under `KeptScrollContent` (every pane
  names what its instance shows)
- **scroll carried to a clone** — `cloneWithScroll` (a stand-in drawn while
  React removes the original, e.g. a miller column fading out)
- **scroll-container discovery** — `findScrollParent`. It throws
  `ScrollParentUnknownError` while the page's stylesheet has not applied
  (`dom/page-styles`): no ancestor scrolls yet and the answer would be the
  document. A caller that may run then (mount, layout effect, snapshot) waits
  with `usePageStylesApplied()` in its deps or `whenPageStylesApplied`.
- **the browser's fragment hold released when the reader acts** — `BrowserHoldRelease`
  (mounted once at `Core.Root`; see below)

## The invariant, in a real layout (`e2e/anchor-invariant.ts`)

**What the reader pressed does not move, within the content's edges.** The
script scrolls a pane with the wheel, presses a fold trigger with the real
mouse, and samples the pressed element's on-screen top every frame for 500 ms:
it must stay within one device pixel — but at the scroller's end, where the
content no longer reaches, it slides down with the content, never back up,
and at offset 0, where content shrinking above takes it up
(`core`'s `avoidableMoves`, the rule `PressedWatch` judges by too; a
`scrollTo: "top"` case excuses no move up) —
and the scroller is never scrolled past its content's end (no room under it). A Done row leaving is replaced by the row before it; a header pressed
while partly above the pane may come down once to its pinned place. Opening a
message must leave the start of its body under its header. It runs at
`deviceScaleFactor` 2 and 1 on exhibits, no account, no writes, among them `mail/thread`
(apps/mail/reader), `row-fold/scroller-folds` (a section at the end of a
scroller, Show fewer below its rows, a row leaving through row-fold),
`image-viewer/grid` (a gesture that is no press: Control + wheel over a tile
resizes the grid's tiles, and that tile must not move — `actOn`) and
`virtual-rows/owned-window` (windowed rows in owned scrollers: a group folded
mid-list and at the end, every row above the pressed one growing, two folded
groups opening above the reader) and `ui-kit/popover-scroller` (a popover's own
panel as the scroller: Show fewer at its end drops the rows above it, while
the panel's size motion tweens its width and re-wraps a row). Windowed cases also check every painted
frame for a blank band (viewport inside the rows' region no row covers), and
`window-wheel-up` wheels up through rows never drawn: the first row on screen
must move by exactly each wheel step.
`mail-quoted-open` (`mail/thread-quoted`) presses a message's "…" in a
thread too short to scroll (`scrollTo: "top"`: the case requires offset 0,
where the owner has nothing to scroll by, so nothing above the pressed
element may shrink first), after resting the pointer on it (`dwellMs`: a
fold trigger warms its content after 100 ms of hover);
`mail-quoted-open-cold` without the rest, `mail-quoted-text-open-cold` on
a plain-text reply's `>` history (`mail/thread-quoted-text`), and
`mail-quoted-scrolled` / `-scrolled-cold` with the pane scrolled (report-1797546289-kp5nv1: −35 px on the user's Chrome,
−90 to −105 px here before the history became one peeked frame).
Every wheel the script sends waits for its DOM event and the scroller's
scroll event (`wheelAndWait`), never a fixed time: one that does not come
within `WHEEL_BOUND_MS` (a bound on delivery) fails as its own check, the
wheels and scrolls the page saw printed.
`mail-reload` scrolls the thread (in a 500 px tall window, so it scrolls
folded), reloads, and requires every painted frame for 1 s after the thread
shows to be at the saved offset, then the reader's wheel to move it.

```bash
./equin run plugins/primitives/plugins/dom/plugins/auto-scroll/e2e/anchor-invariant.ts \
  [--dpr 2] [--only mail-open-first] [--out "$EQUIN_SCRATCH/anchor"]
```

Each frame is read **as painted**, through after-layout's painted-frame watch
(`installPaintedFramesOnPage`, then `__equinPaintedFrames.watch` in the page):
measured inside its rendering step after the step's last `ResizeObserver`
callback, handed over after the paint. The baseline is the last frame painted
before the press. **Never sample in `requestAnimationFrame`**: that read sees
the frame before a correction made later in the same frame —
the owner's (after layout) or the old `holdScrollRoom`'s (a later animation
callback) — states never painted. Measured on Show fewer with the owner off
(the old hold), one run: read in rAF −254 px at 2x and −327 px at 1x, painted
within 0.5 px; owned, −370 px read in rAF. So Show fewer, red for weeks, never
had a painted bug. Nor in a task posted from the frame (the read before
2026-12-16): a React commit or a timer can run first, and the read lays out
what is never painted (task-1797414826-1vu7pb). The painted read stays red where a bug is painted:
opening the first message with the owner off, 40 px and the body 1050 px out
of view (task-1797374169-4kx109). Green on all cases at 1x and 2x since Mail's
thread is owned. A failure prints the displacement and `scrollTop` per frame.
Declared `manual` (frame timing in a real browser), so it gates nothing by
itself.

## The follower, in a real layout (`e2e/follower.ts`)

On css/scroll's follower exhibits (rows streaming in at the end, the last
one growing — in bursts, `scroll/follower`, a step every 80 ms, and on every
animation frame, `scroll/follower-frames`), every check read on painted
frames at 2x and 1x:
following while it streams (every frame at the end), a press on a row
changing nothing (following or parked), the wheel up parking it (offset and
first row still for 1 s of streaming, the jump button shown), jump to
bottom following again, a parked reader reloaded reopening parked at the
saved offset (held as the stream re-grows the content), a following one
reopening following. Declared `manual`, like the anchor invariant. The
press step failed 2–3 runs in 4 at 2x (frames 12–37 px short, the browser's
clamp read as the reader leaving) until a scroll landing at the end stopped
starting a drive ("Modes") and a click on content stopped counting as
scrolling input ("Reader input"; task-1797403812-hux9fg). Frames are read
through after-layout's painted-frame watch, as above: a read in a task after
the paint once laid out content a React commit or the stream's timer had
changed since — single frames 25 px "short", never painted
(task-1797414826-1vu7pb).

```bash
./equin run plugins/primitives/plugins/dom/plugins/auto-scroll/e2e/follower.ts [--dpr 2]
```

## What the owner costs (`e2e/owner-cost.ts`, `e2e/owner-profile.ts`)

css/scroll's `scroll/owner-cost` (owned) and `scroll/owner-cost-unowned`:
one `<Scroll>` of 2000 drawn rows, the first 60 changing their child list
every frame while the script churns. Both run on the exhibit stage, which
is owned since stage 2d: its owner reconciles on the churn inside either
one (a nested scroller is one box to it, but its mutations still queue a
look), so owned and unowned both carry it and the difference between them
is still the inner scroller's owner. Its windowed twin is virtual-rows'
`e2e/owned-scroll-cost.ts`. `owner-cost.ts` reads CDP's
`Performance.getMetrics` (script, layout, style, task) over mount, 5 s of
churn above a reader parked below the churning rows (checked) — per frame
the churn painted — and 60 wheel notches — per notch — owned and unowned
alternating; prints each run and the medians. **Totals over a fixed time
are not a cost**: how many frames 5 s paints varies with the host's load
(76–120 here), and so does a frame (one stage's churn frames 6.9–10.2 ms in
one run of 7). The "+3 ms a frame" first reported (2026-12-17, stage 1) was
that: per frame, churn is owned ≈ unowned within that spread.

`owner-profile.ts` says where: a CPU profile split by script artifact
(each artifact's inclusive time — its code and the native reads it makes),
or (`--trace 1`) the renderer's own events, and layout by where it ran
(forced inside a script call, or the rendering step). `--stage transcript`
runs `scroll/owner-cost-transcript`: a follower with 1500 rows of history
in one column, a step streamed every frame. 2026-12-17, 2x, a loaded host:

- **Wheel** (60 notches, 2000 direct children): the browser's own
  `NotifyResizeObservers` ~0.6 ms a notch (~0.2 ms per rendering update:
  every live observation is checked at each one, one per direct child);
  script +0.35 → +0.08 ms a notch since the placement tracker stopped
  walking and observing every row above the anchor at each settle; task
  +1.1 → +0.5 ms a notch.
- **Transcript, following**: two layouts per frame (0.33 ms forced in the
  owner's scroll listener, reading the offset of its own write, + 0.43 ms
  in the rendering step) → one (0.70 ms, ~0.07 ms left in other script).
  The owner's own code is under 0.2 ms a frame; the page's React work is
  ~5.5 ms.

```bash
./equin run plugins/primitives/plugins/dom/plugins/auto-scroll/e2e/owner-cost.ts [--runs 7] [--dpr 2]
./equin run plugins/primitives/plugins/dom/plugins/auto-scroll/e2e/owner-profile.ts \
  [--stage cost|transcript] [--unowned 1] [--wheel 1] [--trace 1]
```

## The scroll owner — one writer per scroller

`scroll-owner.tsx`, on the pure machine `internal/scroll-owner-machine.ts`
([`research/2026-12-15-global-single-scroll-owner.md`](../../../../../../research/2026-12-15-global-single-scroll-owner.md)).
It replaced every compensator (`holdScrollRoom`, `KeepAnchorAcross`,
`keepInPlace`, the vertical `restoreScrollOffset`, `useAnchorAcrossResize`, the
unowned reload restore and the fold clock's hold), deleted at stage 3
(task-1797538775-gp8lt5). **The default since stage 2d**: every
vertical `<Scroll>` is owned (css/scroll renders `OwnedScrollRoom` as the
scroller's first child) unless declared `unowned={{ why }}`; a scroller not
drawn by `<Scroll>` calls `useScrollOwner(el)` or is declared
(`unownedScroller`), and one that moves while neither is reported
(`UnownedScrollWatch`, below). There is no opt-in left: the `own` /
`ownScroll` props of `<Scroll>` and its wrappers went at stage 3.
How every scroller came to be owned, area by area (plan tasks 5–11, the
two Mail bugs of 2026-12-15 first), is the plan's "Task 11" sections.
**Every scroller ui-kit draws** is owned inside ui-kit (`useScrollOwner`):
the overlay panel's body (every popover, menu, select and dialog panel that
scrolls), the detent sheet's body and `ScrollArea`
(task-1797538702-36e1fl; `e2e/anchor-invariant.ts`' `popover-show-fewer`) —
all but the Select's list, declared below. A nested scroller is one box to the owner around it: never its anchor's
parent, and a press inside it claims the nested scroller. **Nested owners reconcile one after the other**: every read of an
after-layout pass runs before any write, so an owner reading beside the
owner of a scroller nested in its own read the same layout, and both
corrected what the reader pressed — twice the move. One reads in the
phase's next pass (before paint), after the other's write, while that one
is pending (its read queued or its write not run), and keeps only what it
left. Which one first follows what the outer keeps (`waitsOn`): an element
inside the inner scroller (one that does not overflow, so the outer looked
into it) — the inner first; the inner scroller as one box (it overflows) —
the outer first, since the box moving on screen is the inner's viewport
moving, which the inner also keeps while pressed. Never both for one pair.
Mail's thread, too short to scroll, in the owned exhibit stage: both
corrected a 228 px unfold, "…" up 157–219 px (`mail-quoted-open-cold`, 3
runs in 10 at 2x; task-1797551499-4s1a4k). Places' tag tree under a header
a pick grows: both scrolled 28 px (`tag-sidebar-pick`, 1 run in 10 at 2x
while inner owners always read first). Three nested owners whose anchors were
taken apart can disagree in a cycle: the outer-first wait that closes it is
dropped, so the phase never loops on owners waiting on each other. Whether
an owner is pending is its read handle's state (after-layout's
`layoutRead`), never a flag of the owner's: a read that ran, threw, or was
dropped by a phase that gave up on a loop leaves it idle, so nothing waits
on a read that will never run and the owner's next trigger queues again
(task-1797581097-hmd0wf; `web/__tests__/nested-owners.test.tsx` runs the
phase's passes). A press is on the control it landed in, never a glyph inside it (a fold chevron's `<svg>` turns as the fold runs); so a control pressed while partly above the top (a link card, a label row) comes down whole, as a header does.

**Position is state** (`start` | `end` | `anchor` with the screen top it must
keep, read once | `offset` | `held`). **Only reader input and declared navigations
change it** (`step`): a press (what was pressed is the anchor, a press
claim), `actOn(el)`, Enter / Space on a control, a reader scroll and its
settle, `announceNavigation` (a drive), find, an edit (ends an offset
restore only). A scroll event is the reader's under a held press that can
scroll (`pressCanScroll`: on the scroller itself — its scrollbar — or not
the primary button; a press on content only once it drags), inside
the reader window (`createReaderWindow`, "Reader input" below: from input or
their last scroll until a rendering update `READER_SETTLE_MS` later), or
during a drive;
**ours** when it lands where our last write left the offset (read back).
Anything else only queues a look. An edit arms that window too, without
being a scroll: the browser's scroll keeping the caret in view is the
reader's, never undone. So does a focus moving inside (Tab, a `focus()`):
the scroll that shows it is the reader's — except at a follower's end, and
under a press claim: a focus then is the press's own doing (an editor its
toggle opened above it, autofocused, took the toggle 68 px down), unless a
key went down since the press (a Tab is not reader input, so it is told
apart here). A
fragment navigation to an element inside is re-made as an announced
navigation (`useStickyScroll`'s section, "The browser's own scrolls").

**One reconcile, one moment.** Every trigger only queues; the reconcile runs
once per frame in the after-layout phase (`afterLayout`, before paint),
measures the anchor and writes at most once, against the wanted top. The
triggers: any scroll event (one no reader signal explains is read by the
reconcile, never at the event: reading `scrollTop` there laid out what the
frame's commit had changed, and the frame laid it out again — a follower's
own write each frame of a stream paid two layouts of its whole column); a
`ResizeObserver` (through element-size, `beforePaint`) on the scroller and
its direct children (a `display: contents` child's children standing for
it, re-resolved when such a child is filled from empty; the room marker is
observed too, so a scroller holding only `contents` children still watches
its own child list); a scroller-placement tracker over the boxes deciding where the anchor
sits INSIDE the direct child holding it (late layout inside an `h-full`
child — the direct children themselves are the observation before; tracked
from the scroller, every anchor change walked and observed again every row
above it); `watchMutations` (child list, `style`, `hidden`,
`inert` — our own marker and scroller-style writes ignored); and **layout
motion, every frame while it runs**: declared (`declareLayoutMotion(box)`,
what the fold clock — collapsible's `startFold` — calls for every fold, from
its commit to its end; a fold says nothing else), or seen
(`transitionrun` / `animationstart`, and every finite animation of a box-moving
property found by `getAnimations({ subtree: true })` while the owner already
looks each frame — an `el.animate()` fold tween fires no event). A press claim
also looks every frame (it ends at the first still frame after motion with
the pointer up — the click comes at the release, and the pressed button's own
`:active` transition is motion that ends before it — or after 1 s).

**Pressed, it stays under the pointer — on screen.** Tops are read from the
viewport's top, so the scroller itself moving down the screen (a header above
it growing at the click: Places' tag filter gains a row) is invisible in
them. While a press claim lasts, each frame's `viewMoved` (how far the
viewport's top moved since the last read) moves the wanted top up by as much,
so the pressed element keeps its place on screen. At rest an anchor keeps its
place in the viewport, as the browser's anchoring does.

**Pressed partly above the top, it comes down once.** What the reader acted
on while it starts above the scroller's content edge (its top border and
padding: where a `sticky; top: 0` box pins), no taller than the viewport,
comes down to that edge at the press, before the layout the press starts —
or, inside a head that pins once its fold opens (`PIN_HEAD_ATTR`, written by
collapsible's `PinnedFold` pinned or not), that head comes down whole, so
the press lands where its head is about to pin. Such a head otherwise reaches
its pinned place in steps — stuck as far as its still-short message lets it,
then the rest as the message grows — and the owner chased each step
(mail-open-first at 2x: +8, then +40). An element acted on by no press (`actOn`:
a zoom around a tile, a toggle kept in place) is kept where it is, clipped
or not: the reader is not looking at it as something to open.

**A correction is never repeated** (`afterWrite`). The write's effect on the
anchor is read back in the same pass: an anchor that did not follow (a sticky
header that is stuck, a fixed box) has the write undone and its wanted top
moved to where it is; one that followed only part of it keeps the write and
is rebased. So a pinned anchor never slides the content under it frame after
frame, and a header pressed partly above the scroller pins down once. A
write the scroller snaps back to where it started (offsets in whole CSS px,
asked for a fraction at 2x) is not asked again until the offset or the target
changes.

**The anchor** (`internal/owner-sight.ts`): the pressed element; else the
focus-visible element on screen; else the first element on screen —
descending from the scroller to the first child that is wholly on screen or is
a keyed row (`data-virtual-key`, `data-row-key`), as the browser's own anchor
selection does — a child reaching into the viewport by its visible overflow
counts (an `h-full` box holding a page taller than the scroller: the floating
header pane's body; seen by its own box, nothing past the first screen was on
screen, and a settle fell back to the top, writing 0) (a box that only starts on screen holds content that can land
above what the reader sees: a transcript's region at the top, its older pages
landing inside it — stopping there held nothing), skipping loaders
(`aria-busy`: replaced by the content they stand for), a list's released pages
(`data-deferred` on a keyed box: the same), the marker, `inert`
and `aria-hidden` boxes and pinned / out-of-flow ones. Its heir, re-read each
frame, is the previous keyed row inside a keyed row (a Done row hands over to
the row above it), else the nearest preceding sibling at any level. A detached
anchor is found again by its key, then through a region's `locate`
(`at(key)`), at the offset it had inside its keyed row when last measured
(never at the row's top; never measured inside it: gone, its heir takes
over). A keyed row placed out of the flow (a window's rows are `position:
absolute`) still counts as on screen.

**Windowed regions** (`locate(region, { attr, at, wrote })`; virtual-rows
registers each window on an owned scroller, masonry each band): `at(key)` places a row the
window does not draw (px from the region's top) — and names the region's
rows: a keyed row outside every region (a windowed table's rows are the
grid's siblings, its region an empty marker) belongs to the region with
its `attr` whose `at(key)` places it, and `wrote()` is called
after every write of the owner's, in its after-layout pass inside the commit
before paint, so the window draws the rows the new offset shows in that
frame — read at the next scroll event instead, a shift past its overscan
would paint a blank band first. The window's own writes go through the
owner: its commands as navigations (`revealOffset(top)`), its attach write
dropped, its size adjustment off. **While the reader drives, a windowed row
is kept**: rows are placed by `top`, which suppresses the browser's scroll
anchoring, and a window first measures rows above the reader as they scroll
up — each one larger than its estimate would push what they read down. So
in a READER drive (not a navigation, not find) the first windowed row on
screen keeps its offset in its region: the reconcile writes back what
content inside the region moved it, then re-reads the row on screen
(`reconcileDrive`). The reader's own scrolling never changes that offset.
**A window places its rows after the owner looked**: a row resized (the
click's effect) is measured by virtual-core's own `ResizeObserver`, which can
be delivered after the owner's reconcile of the frame — the rows below it
still at their old `top`, so the pressed element read as still and its claim
ended. On an owned scroller the window commits its re-placement inside that
delivery (`runAsAfterLayout` + `commitInPhase`) and calls the region's
`placed()` (`locate` returns `{ placed, release }`): the owner reconciles
again in the phase, and a press claim ended since the last painted frame
stands again (window-grow-above: the pressed row moved +112 px before).

**Nothing to anchor on is `held`, never the top.** A settle, a lost anchor
or the first read that finds no candidate while the scroller is scrolled
(its content all out of the flow, `aria-hidden` or a layout the walk cannot
read) holds the offset it has: nothing is written, the browser's anchoring
stays on, and the next reader act or settle chooses again. The scroller
carries `data-scroll-unanchored` meanwhile, so such a layout shows in the
DOM. `start` is only chosen at offset 0 (or asked for). Before, every such
settle chose `start` and wrote 0: the website's iceberg snapped back to its
top (plan task 9). Not a report yet: `clientLog` lives in `log-channels`,
which imports this plugin, and a report needs a kind of its own.
`e2e/anchor-invariant.ts`' `unanchored-settle` (css/scroll's
`scroll/unanchored` exhibit: one absolutely positioned drawing) holds it.

**The content's edges win.** The owner never writes an offset outside
`[0, scrollHeight − viewport]`: no room past the content's end, at rest or
in motion. Keeping an anchor still is bounded by the content: when only an
offset past the end would keep it (a fold at the end shrinking below what the
reader pressed, Mail's thread too short to scroll unfolding the history above
the "…", a `fill` pane's column re-laid out at its own height), the anchor
moves by what is missing — exactly as the browser's clamp moves it — and is
kept from where it lands. Folds tween, so that move is a slide in step with
the fold, never a jump. A write the browser stops short of what was asked (the
rounded `scrollHeight` can put the end a fraction of a pixel past the real
one) is the end too: `afterWrite` keeps the anchor where it landed. Before
(until 2026-12-18), the owner raised an "end room" below the content to keep
the pressed element still, and only a reader scroll lowered it: a collapse at
the end of the transcript left the view scrolled into empty space under the
last message, and a fold in a `fill` pane's docked composer lifted the whole
column off the bottom (task-1797588478-d196ox). The owner's marker (still `OwnedScrollRoom`, `owned-mark`'s
`SCROLL_ROOM_ATTR`, from when it held the end room) is the scroller's first
child: where the owner attaches and where its walks start. A grid scroller
cannot be owned (the marker would take a cell): it throws. Nothing else moves
the marker or puts anything in it
(overscroll-hint's bounce did both — 354 px into empty room at the end of
Mail's Inbox, task-1797374219-g6rkgs). While a bounce draws the content
displaced (`SCROLL_BOUNCE_ATTR` on the scroller) the reconcile keeps nothing:
it read the drawing as the anchor moving. A press, a
settle or an `actOn` that comes meanwhile waits for the release, read from
the layout at rest.

**Browser anchoring, phase 1**: on at rest; `overflow-anchor: none` only while
the owner holds a claim (a press claim, an offset restore, the end),
written by the owner alone.

**One writer, by construction.** No function here takes a delta, a snapshot
or an anchor to keep: a second vertical writer has no spelling left.
`scrollChainBy` is a navigation: an owned link takes its step through its
owner (`revealOffset`). `actOn(el)` hands an element to its scroll parent's owner.
The reload keep only saves: it hands its saved offset to the owner
(`restore`, below), and runs inside the owner's room on the owner itself
(`OwnedScrollRoom`'s `keep`): a scroller with no owner has no keep to ask for.
`useStickyScroll` IS the owner (`follow`), and throws on an unowned
scroller. A window (virtual-rows) on an owned
scroller writes only through the owner (above): it hears the owner come and
go through `watchScrollOwner(scroller, cb)`, since an owner attaches in a
layout effect that can run after the window found its scroller.

**API**: `scrollOwnerOf(el)` (the nearest owned scroller at or above; throws
without one) → `reveal(target, o)` / `revealOffset(top, o)` (navigations), `actOn(el)`,
`locate(region, { attr, at, wrote })` → `{ placed, release }`, `follow({ threshold, onMode, at })` → `{ jump,
stop }` (end mode, `useStickyScroll`'s: one follower per scroller; joining a
held offset parked), `restore(px, { onEnd })` → release (offset mode: `px`
held as content arrives, the browser's anchoring off, until the reader acts
— a press, their scroll, an edit, a navigation — when `onEnd` runs once; the
release ends it as an edit would, anchored on what shows — a follower
parked on it stays parked). No function takes a delta, an anchor to keep or a snapshot.

**Cost**, per owned scroller: one `ResizeObserver` observation per direct
child (element-size's shared hook), one subtree mutation observer, a
placement-tracker region over the boxes inside the anchor's direct child,
the reader-input listeners and a scroll listener. A reconcile is a handful
of rect reads and a `getAnimations({ subtree: true })`, after layout. The
first-on-screen walk reads one rect per row above the viewport at its level
(only at a settle, a lost anchor or a claim's end). What grows with the
content is the observation per direct child: the browser checks every live
observation at each rendering update, ~0.1 µs each — about 0.2 ms per update
for 2000 rows drawn as the scroller's own children (`scroll/owner-cost`);
rows drawn inside one column (a transcript, the follower exhibits) are one
observation while it follows — parked, the placement tracker observes the
rows above the anchor in that column (no tracker for an anchor that is a
direct child itself). Measured in "What the owner costs" above.

## Declared unowned scrollers

Owning is the rule. A vertical scroller the owner cannot serve is declared,
never left silently unowned: `unownedScroller(el, { why, task? })` (a DOM
scroller; it returns the undo), `useUnownedScroller(el, { why })` (for a
mounted element) or `<Scroll unowned={{ why }}>`. `why` is one of a closed
set (`UNOWNED_REASONS`, owned-mark), written as a literal at the call site;
`task` names the task that takes a debt away. The declaration stamps
`data-scroll-unowned="<why>"`, and the owner refuses to own a scroller
carrying it (owned and declared both is a bug either way).

| Reason | When |
|---|---|
| `third-party-writer` | a library writes the offset from no input the owner hears; owned, every write is put back |
| `never-scrolls` | a box that clips one full-height node and never scrolls; owning it only reconciles on every mutation inside |
| `draws-its-own-scroll` | content that scrolls by drawing (a canvas, a map, a terminal grid) |
| `library-owns-children` | a library manages the scroller's children (Lexical's editable root removes any node it did not make), so the owner's room marker cannot live there |
| `figure` | a drawn picture of another product's UI (the website story's data views, in a shadow root): its scroll writes are the picture's own animation |
| `test-control` | an e2e control showing what the reader sees without the owner |

Every declaration, held to the code by `./equin check
auto-scroll:unowned-listed` (one row per file and reason):

<!-- unowned-scrollers:begin -->
| File | Reason | Scroller |
|---|---|---|
| `plugins/primitives/plugins/css/plugins/ui-kit/web/components/ui/select.tsx` | `third-party-writer` | base-ui's Select list: the selected option laid over the trigger on open, the hover scroll arrows |
| `plugins/primitives/plugins/data-view/web/components/band-surface.tsx` | `never-scrolls` | an overlay DataView's backdrop (Places' map) |
| `plugins/primitives/plugins/text-editor/web/components/text-editor-impl.tsx` | `library-owns-children` | every text editor's editable root (the prompt composer, a capped `maxHeight`) |
| `plugins/apps/plugins/website/plugins/pages/plugins/story/plugins/data-views/web/internal/app.ts` | `figure` | the story's Claude / Notion figures' lists (`.sbb`, `.ms`, `.nsc`) |
| `plugins/primitives/plugins/virtual-rows/exhibits/internal/owned-window.tsx` | `test-control` | the windowed-rows exhibit's unowned baseline |
| `plugins/apps/plugins/pages/plugins/page-tree/exhibits/internal/long-page.tsx` | `test-control` | the long page exhibit's unowned baseline |
| `plugins/primitives/plugins/css/plugins/scroll/exhibits/internal/owner-cost.tsx` | `test-control` | the owner-cost exhibit's unowned baseline (the cost measured against it) |
<!-- unowned-scrollers:end -->

## `UnownedScrollWatch` — a raw scroller that moves is reported

Mounted once at `Core.Root`. Every vertical `<Scroll>` is owned or declared,
so a vertical scroller with neither mark is one `<Scroll>` does not draw: a
raw `overflow: auto` box in a stylesheet or a library's DOM, which no build
step can refuse. The first time one moves vertically (a capture `scroll`
listener on the document: its `scrollTop` changed) an `UnownedScrollerError`
naming it goes to `reportError`, once per place a page. It is a
`SubjectError` whose subject is the scroller's place (the nearest
`data-ui-owner`, else `data-source`, else its tag and classes — the key
scroll-anchor-moved's place reads first): every one is thrown from the same
listener, so its stack names no place, and the crash fingerprint scopes by the
subject. One report row per place, however many loads or rows. An owned or declared
scroller costs two attribute reads per scroll event. A box that only clips
(`overflow: hidden`: a closed peek, a fold's tween) is scrolled by a caret or
a focus and fires scroll events too: only a box whose `overflow-y` is `auto`
or `scroll` is judged (read once per element). Not seen: shadow roots
(their scroll events stay inside: the story figures), frames, the document's
own scroll, form controls. `e2e/scroller-sweep.ts` lists the same boxes
before anyone scrolls them (`--strict 1` fails on one).

## Where a second writer is refused

Every guard says what it compensates for; none is shaped like one incident.

| Guard | Rung | Refuses |
|---|---|---|
| the API | 1 | a vertical offset written beside the owner: no delta, snapshot or anchor-to-keep function exists (`restoreScrollLeft` is horizontal only, `actOn` writes nothing, the reload keep is run by the owner's room on the owner itself, so an unowned scroller cannot ask for one) |
| `scroll-safety/no-adhoc-scroll-write` | 3 (lint) | `scrollTop =` / `scrollTo()` / `scrollBy()` outside this plugin's funnel files (listed file by file in `exempt/index.ts`: a new file here is a new writer and must be named) |
| `scroll-safety/no-adhoc-overflow-anchor` | 3 (lint) | `overflow-anchor` written anywhere but the owner and `OwnerAnchored` (a style object, `style.overflowAnchor =`, `setProperty`, a Tailwind arbitrary class, CSS text) — _No flaw_: CSS can always spell the property |
| `auto-scroll:vertical-scrollers` | 3 (check) | a vertical scroller spelled outside `<Scroll>` (`overflow(-y)-auto/scroll`, `overflowY`, a `style` object) in a file that neither owns it (`useScrollOwner`) nor declares it; a stylesheet's in a plugin that does neither and draws no `<Scroll>` — _No flaw_: a class string cannot be refused by a type |
| `auto-scroll:unowned-listed` | 3 (check) | a declared exception not in the table above, or `test-control` outside an `exhibits/` folder |
| `UnownedScrollWatch` | 4 (runtime) | a raw scroller that moves while neither owned nor declared (a library's DOM, a class the check could not tie to its element) |

**The owner off is a test-only control.** An e2e baseline showing what the
reader sees without the owner (`owner-cost-unowned`, owned-window's
`long-unowned`, the long page's unowned stage) declares its scroller
`unowned={{ why: "test-control" }}`, and only an exhibit may:
`auto-scroll:unowned-listed` refuses that reason anywhere else.

## Reader input — one definition (`plugins/reader-input`)

Every mechanism here that asks "is this scroll the reader's?" asks
`listenForReaderInput(scope, onInput)` — the scroll owner (the follower's
too), `PressedWatch` and `BrowserHoldRelease`. They used to keep four
event lists (touchstart vs touchmove, any key vs scroll keys, 150 vs 200 ms),
so one scroll was the reader's for one mechanism and not for the next. The
rule, from the 2026-10-23 rebuttal table:

| Input | Counts when | Why |
|---|---|---|
| `gesture`: wheel, touchstart, touchmove | inside the scope | the reader moving content |
| `press`: pointerdown, any button | inside the scope, the scroller itself included | a scrollbar drag's target is the scroller; middle-click and drag-select autoscroll start here |
| `drag` | the held press's pointer moved past `DRAG_PX` (gestures' `DRAG_ACTIVATION.pointer` distance, 4: where every drag picks its item up) | from here a press on content can scroll (drag-select autoscroll) |
| `release` | the pointerup / pointercancel ending that press | a press held still (a paused scrollbar drag) is still the reader's |
| `key`: arrows, PageUp/PageDown, Home, End, Space | not typed into an editable; focus in the scope or on the body | the browser scrolls the focused scroller, or the one under the last click |
| `find`: ⌘F / Ctrl+F | anywhere | find-in-page scrolls to its match; the find bar's own keys never reach the page |
| `edit`: keydown or beforeinput on an editable | the editable inside the scope | the reader working there. **Not a scroll**: it ends a pending reload restore (which would pull a typing reader back to the saved offset on every change), and the scroll owner counts the caret's scroll as the reader's — except at a follower's end, which typing never leaves; the resize anchor and the fragment hold ignore it |

**Input inside a frame is not heard here.** A frame's document gets the
wheel, touch and keys made over it, never this page, and a frame that does
not scroll itself (a fitted `InlineFrame`: a mail body) chains every scroll
to the scroller around it. Two signs stand in for the missing events:

- `inputUnheardIn(scope)` — a frame inside the scope is under the pointer or
  holds the focus. Read from this document's own state at the scroll event,
  so it answers for the first notch too. The scroll owner counts a scroll it
  did not write as the reader's while it is true.
- `announceFrameInput(frame, input)` — the frame primitive calls it when the
  document says what the reader did inside (the fit reporter's input
  message: a wheel with its deltas, a touch with its place on the screen, a
  scroll key): every scope around the frame hears a `gesture`. A message, so
  it comes after the fact: it is what covers a touch (no hover; a touch
  starts well before its scroll). `listenForFrameInput` hands the input
  itself to whoever needs the gesture: overscroll-hint judges it as a
  gesture on the frame element, so a wheel or a pull that scrolls nothing
  over a mail body bounces (or pulls to refresh) as it does beside it.

Before, a newsletter filling Mail's thread pane never scrolled: every notch
over the body was nobody's and the owner wrote it back (300 → 0 within a
frame, task-1797527454-mppq2r). No scroll script wheeled over a frame —
`mail/thread` is a text thread; `apps/mail/reader/e2e/wheel-over-body.ts`
now does, on `mail/thread-html`.

`gesture`, `press`, `key` and `find` are "the reader scrolled"; `edit` is
reported beside them so keys are classified in one place. Input moves nothing by itself: a click with no scroll after it changes
nothing. **A primary press on content scrolls nothing until it drags**
(`pressCanScroll`): the owner neither counts its hold nor opens the window
for it. A click on a row of a streaming follower held while the browser
clamped the offset (the streaming row settling shorter) read the clamp's
event — delivered with the content already regrown, 25 px from the end — as
the reader leaving: it drove and settled parked (`follower.ts`, frames pace,
5 runs in 40; task-1797403812-hux9fg). A scroll is the reader's under a held
press that can scroll or inside the **reader
window** (`createReaderWindow`): open from the input, re-armed by each of the
reader's scrolls in the owner (momentum), and closed only by a rendering update that runs
once `READER_SETTLE_MS` (150) has passed — a timer, then an animation frame.
A frame boundary, never a wall clock between an input and its own scroll
event: the browser delivers that event at the next rendering update, however
late it comes. In Playwright's WebKit on a loaded host the wheel was handled
with `scrollTop` already moved and its scroll event came 300–410 ms later
(frames at ~2.5 fps); read by the 150 ms clock it was nobody's, and the
owner undid every notch (30 notches down left an owned list at 0;
task-1797374219-g6rkgs). The update's scroll steps run before its frame
callbacks, so the event that update delivers still finds the window open. A
scroll key's scroll comes the same way; a scrollbar drag is a held press that can scroll,
its last scroll arming the window for the event that follows the release
(the release and an announced navigation only schedule the settle,
`settle()`, opening nothing). The owner
and the follower (its mode) judge by it; `PressedWatch` stops at the input
itself (no window) and `BrowserHoldRelease` acts at the input. `e2e/wheel-delivery.ts`
drives it in Chromium and WebKit, a 400 ms task after each wheel making
the late update deterministic.

**The scroll can come before its input.** WebKit's scrolling thread scrolls,
then posts two unordered main-thread tasks: the rendering update that fires
`scroll` (and the owner's reconcile) and the DOM `wheel`. When the update
runs first, the reconcile writes back a scroll nothing explained yet (a
lost notch, task-1797555537-ilgm6l). So the owner remembers such a write
(`undone`) until its next write or a reader scroll, and a wheel heard
later but MADE before it — `event.timeStamp`, stamped from the platform
event — makes that scroll's delta again on top of the write, as the
reader's (`redoUndone`): one frame late, never lost. Only a wheel (a key or
a touch scrolls after its event) whose scroll it IS: its distance (shorter
only at an edge), the offset unmoved since, no scroller inside able to
take it. Made-before alone would redo strays: Chromium dispatches a wheel
at its next frame (100–340 ms late on the Foundations page) and scrolls
after it. Painted,
the notch lands a frame late, never lands and goes back (the write-back
is in the frame that would have shown it; `late wheel` checks every
painted frame). Holding an unexplained scroll a frame instead would paint
every stray scroll (a clamp, the browser's anchoring) before undoing it.
macOS trackpad momentum comes as wheel events, covered the same way; a
touch scroll (iOS, in the UI process) has no wheel: `touchstart` opens
the window long before the pan starts, and each reader scroll re-arms it
through momentum.
No real input reproduces the order on demand; `wheel-delivery.ts`' `late
wheel` case builds it in the page. A failing `down`, `long task` or `late
wheel` case prints its wheels, scroll events and `scrollTop` writers.

Listeners observe in the capture
phase and prevent nothing. Programmatic navigation is not input — the
sanctioned funnels announce it (`announceNavigation`). It is a child plugin with no imports, so a child of
auto-scroll can use it too.

## `useStickyScroll` — the scroll owner's end mode

You follow until **you** scroll away: reader input (above) or a navigation you
asked for, and your scroll settles away from the bottom. Stopping within
`threshold` on the way down, or coming back to it, follows again; a scroll up
parks however short (one wheel notch stops inside the margin, and used to be
snapped back). Content settling, reflow and new messages only *carry out*
that standing intent. **A scroll no reader input explains is put back at the
bottom.** That covers the browser clamping as content below shrinks, its
scroll anchoring and an unannounced `focus()` (at the end, a focus is not the
reader leaving).

**It is the owner's end mode** (plan task 10, task-1797374198-sf7e7t): the
scroller must be owned — a `<Scroll>` not declared `unowned` (the hook throws otherwise, naming it), and
the hook is wiring — `scrollOwnerOf(el).follow({ threshold, onMode })`, the
bottom sentinel, `followKey`, the persisted reading position and the
follower marks. The policy is the owner's machine
(`internal/scroll-owner-machine.ts`: `follow`, `reader-scroll`, `settle`,
`jump`, `followModeOf`), tested there, including every case the old
`sticky-scroll-machine.test.ts` held (ported case for case, the two
deliberate changes marked `CHANGED`). Before, the follower was a writer of
its own beside every compensator: `bottom-pin.ts` stood `KeepAnchorAcross`
down for it, and nothing stood the others down.

This replaced "a scroll we did not write is the reader leaving", an inference
by elimination: every layout effect that moved the offset (a card collapsing,
the paged window sliding, stand-ins folding) was one more way to park, fixed
one exception at a time
([`research/2026-10-23-global-sticky-scroll-input-driven-intent.md`](../../../../../../research/2026-10-23-global-sticky-scroll-input-driven-intent.md)).
No effect produces reader input, so none can park a follower, and the
machine's tests enumerate sequences of non-reader signals (frames, a settle
with no drive, an edit) to hold that.

**Modes** (`followModeOf`): `following` (position `end`: every reconcile
writes the end), `driving` (a drive is in flight: nothing is written, the
browser's anchoring is on), `anchored` (parked: the owner keeps the row on
screen like any owned scroller's). A scroll that lands within the reader
window and that the owner did not write is the reader's: arriving at the end
follows at once, anything else drives; while driving every scroll is the
reader's (momentum) — except one that lands at the end (within
`END_SLACK_PX`) while following with no drive in flight: nothing left the
end, whoever scrolled. The browser clamping the offset UP as content at the
end shrinks (a streaming row settling shorter) delivers its event at the
next rendering update; landing in the window a press opened, it drove —
nothing written, the jump button shown (the viewport 12 px shorter), frames
painted 12–37 px short of the end until the settle (`follower.ts` at 2x).
The old follower wrote the bottom on every resize, so the clamp became its
`lastWritten`; the owner writes only past the slack. On settle, the distance and direction **of the reader's
last scroll** decide; content that streamed in meanwhile is not their
displacement. A press without a scroll (a click on a card) changes nothing
while following.

**A follower's top is a row, never the start.** Settled at the top, a
follower anchors on the first row on screen: what arrives above it is
history paged in (a transcript's older events), and the reader's row stays.
Elsewhere the top is the start, where content inserted above shows.

**Every sanctioned scroll funnel announces a navigation.**
`announceNavigation(target)` arms the owner of `target` and of every ancestor
scroller. It is called by `scrollChildIntoView`, `glideScroll`,
`scrollToBottom`/`scrollToTop`, `useEdgeAutoScroll` and scroll-reveal's
`revealElement`, so an outline jump moves the reader and is never undone. An
announcement starts a drive **at once** (`navigate`), from any position, not
at the first scroll event: a reconcile in between would write over it. One
that moves nothing settles where it began (a follower at the end follows
again; CHANGED: a parked one drives too, and settles parked). A new
*navigating* scroll writer must call it; a *compensation* must not. Lint
already forces every programmatic scroll through these two plugins.
Find-in-page has no page-visible input, so ⌘F / Ctrl+F drives as find: its
scrolls are the reader's, and arriving at the end during it never resumes
following (only a later reader scroll or a jump does).

**The browser's own scrolls the reader asked for** (on every owned
scroller): a focus moving inside it (Tab, a `focus()`) arms the reader
window, so the scroll the browser makes to show it is the reader's — except
at a follower's end, which only reader scroll input leaves. A fragment
navigation (`hashchange`) to an element inside is re-made as an announced
navigation (`reveal`, `block: "start"`): the browser's own jump may have been
read as nobody's before the event arrived.

**No size observer decides anything.**
[`research/2026-05-25-global-sticky-scroll-redesign.md`](../../../../../../research/2026-05-25-global-sticky-scroll-redesign.md)
removed one because a size delta is *sign-blind*: opening the file pane rewraps
text taller, which is indistinguishable from new content. The owner's size,
mutation and motion triggers only queue a reconcile, which writes the end
only while following; parked, it keeps a row (what the reader looks at), never
the end. So the guarantee holds: no observation-driven write moves a reader
who is not following toward the end. The sentinel (`useInView`) is one more
such trigger: sign-asymmetric (a taller reflow can only make the bottom LESS
visible), it decides nothing.

Content growing in an animation (a streaming reply's eased height, a row's
`Arrival` opening) is followed frame by frame: the owner follows every frame
of a running transition or animation of a box-moving property (layout
motion). Nothing is stamped on the content (the old `FOLLOW_MOTION_ATTR` is
gone).

**"Ours" = the offset we last wrote** (read back after writing, so clamping
counts). **Every own write is instant, including a jump**: a smooth scroll's
intermediate offsets would match nothing.

**`followKey` means "the user just acted"** — never ambient state. `isWorking`
also rises when a background agent resumes, which must not move a reading user.

**Sentinel geometry** (`internal/sticky-persist.ts`, the observer is
`in-view`'s): the pin `threshold` becomes bottom `rootMargin`, and the root is
widened hugely left/right so horizontal scroll on an `axis="both"` surface
can't carry the sentinel out of view.

**`persist: { key, anchorAttr }`** (opt-in): `key` must identify the *surface
instance* (compose `useSurfaceTabId()`) — two panes can show one conversation at
different positions. `anchorAttr`'s value must be content identity: use
`data-event-key`, never a position (an index into the *filtered* array
re-points whenever an `EventFilter` resolves or older rows load above). A saved anchor whose row is gone
returns `missing`, distinct from `none`, so a key-scheme regression can't read as
"first visit". A saved row is put back through the owner (`restoreRow`: an
anchor whose wanted top is the saved one), held there as content settles
above it — not a one-time write.

**Mounted again** (its scroller hidden and shown, an `<Activity>`): a
follower that was parked follows `here` (the owner re-reads the row on
screen), never jumping to the end; the persisted row is put back once per
mount.

## A reloaded prototype frame

A reloaded prototype frame keeping its reader's place is not here: the
document is on another origin (the content host), so the frame primitive's
agent carries the offsets inside it (`primitives/embed/frame`).

## `useScrollAcrossReload` — a scroller opens where the reader left it

The browser restores only the document's own scroll, and gives up before async
content arrives; every pane body is an inner scroller, so a reload — and a
return to a pane that unmounted — opened every pane at its top. The hook saves
the offset (kept-state's view tier, trailing debounce, flushed on unmount and on
`pagehide` since a reload unmounts nothing) under a key that survives a
reload: the place (the ambient `KeepScope`: tab, then pane instance — its uuid, so one pane opened twice in a chain gets two keys), what the place shows (`KeptScrollContent`: a pane's address and views) and the scroller's name ("One place, one store, one lifetime", below). Whenever
the scroller mounts with an entry (a reload, a return: "Restored whenever
there is an entry", below) it hands the offset to the scroller's owner, which holds it as content
arrives until the reader takes over (below). Only an owned scroller keeps its
offset: the keep runs in the owner's room (`OwnedScrollRoom keep`), on
the owner it attached — never on an element it looks an owner up by. Before
(report-1797879151-elraud), `<Scroll>` ran it on its element: a code
listing swapping its `<pre>` for a `<div>` in a render that also re-ran the
keep ran it on the replaced element, whose owner had detached, and threw.
A `<Scroll>` declared
`unowned` keeps nothing (a written `keep` beside `unowned` throws).

**Held, not just reached.** Content above keeps settling after the offset is
first reachable (late blocks, highlighting), and the browser's scroll anchoring
would carry the reader along with the half-built layout — measured: 5000 px
drifted to 9394 px on a long page, and a reload saved the drift. So the
owner's offset mode turns the browser's anchoring off while it holds.

**One place, one store, one lifetime.** An offset is view state ("where the
reader was looking"), so it lives where kept-state keeps view state: the
pooled `kept.view`, under the ambient `KeepScope` path
(`kept/t:<tab>/p:<uuid>|auto-scroll.offset#<hash of content>.<name>`; a
sidebar's has no `p:` segment — through
`useKeptSlot` — the render-free twin of `useKept`). `forgetKeepScope` drops
it with the rest of the place's view state when the pane or the tab closes,
and a save made by the close's own unmount stores nothing. Until 2026-12-20
auto-scroll had a scope (`KeepScrollScope`), a store
(`auto-scroll.reload-offsets`) and a lifetime (its TTL alone) of its own.

What is left here is what a place does not say: **which content it shows**.
`<KeptScrollContent content>` names it — a pane's id, address and views
(`usePaneContentKey`, from `PaneBox`), an app's sidebar (`sidebar:<slot>`,
under the tab's place) — and it is part of the entry's key (hashed: an
address can be long, and every entry counts against the pool). So a pane
rewritten in place has one entry per address, all of them the instance's.
It is not in the `KeepScope` path: that would re-key every other piece of
the pane's view state (a search query lost on a view switch). A scroller
with no `KeptScrollContent` above it keeps nothing: a call site shared by
two contents of one place (two apps' chrome in one tab) could not tell
their offsets apart.

**A closed pane reopened opens at its top.** Close a pane, then the
browser's Back: the slot's uuid comes back from `history.state`, and its
offsets were dropped with its folds and selection — one rule for all view
state. Only a close forgets; a Back / Forward that pops history forgets
nothing.

**Every scroller of a pane, not only its body.** The pane box (`PaneBox`)
names the pane instance's content, and `PaneScroll` keeps
itself under the name `pane`. A body that fills the pane (`h-full`) and scrolls in a box of its own —
a file preview, a code listing — leaves the pane's scroller at 0, so that box
is kept under its own name (`<Scroll keep>`). Every `<Scroll>` has a name
by default: the build writes its call site as its `keep` (`css/scroll`'s "Kept
across a reload by default"); `<Scroll keep="file-preview">` writes one by
hand. The names keep the content's entries apart: a pane scroller at 0 removes
its OWN entry, never the inner one's. Two live scrollers keeping under one
written name throw at the second's attach (`claimKeptKey`): they would
overwrite each other's entry. A key shared by design — one call site rendered
more than once — is claimed with `instances: "many"` (`claimSharedKey`): it
keeps while one scroller holds it, and the moment a second live one claims it
the holder stands down and drops its entry; when the others are gone the one
left is told to keep again (each stays a carrier of the key from its attach to
its detach, whatever it keeps meanwhile). Instances of one call site have no identity across a
reload; numbering them by mount order put one's offset into another.

**A follower decides who keeps its scroller.** `useStickyScroll` marks the
scroller a follower (`markFollows`, in a passive effect — after the keep
attached), and the reload keep hears it (`watchFollower`):

- **A persisting follower** (`persist`) keeps the row being read itself: the
  reload keep stands down for good — it stops restoring and drops its mark,
  entry and (for a written name) its claim; under a call site's key it stays
  a carrier, and stands down again whenever it is told to keep.
- **A follower that does not persist** leaves the reload to the keep, so every
  follower drawn in a `<Scroll>` keeps a parked reader's place with nothing
  written at the call site. The keep saves the offset only while the follower
  is parked (following, it removes its entry: the reload opens at the bottom,
  following). After a reload the keep hands its saved offset to the owner
  (`restore`), and the follower's `follow` joins that hold: it starts parked
  there instead of at the bottom, and the owner holds the offset as content
  arrives. The hold ends when the reader takes over or asks for the end (a
  jump, a `followKey` change, a scroll to the end); if the keep gives it up
  (its call-site key turned out shared) the follower stays parked on the
  row that shows. The
  keep attaches in the scroller's layout effect, before the follower's: the
  scroller is the follower's descendant.

**Each scroller says how its offset fares, as DOM marks** (`scroller-marks.ts`,
read with `scrollerKeep`): `<Scroll>` stamps `data-scroller` (vertical only;
its value is the reason when `keep={transient("<why>")}`), whatever keeps an
offset stamps `data-scroll-kept` while it is attached (this hook, and a
persisting `useStickyScroll`), and a follower stamps `data-scroll-follows`.
The dev loss detector's scroll watch (`kept-state/loss-detector`) reads them
to file a pane's main scroller the user scrolled that nothing keeps.

**The owner writes, the keep only saves.** The keep
reads its entry as above and hands the offset to the owner's offset mode
(`owner.restore(px, { onEnd })`, on the owner the room hands it): the owner holds it as content
arrives, with the browser's anchoring off, and says when the reader took
over (`onEnd`), when the keep starts saving again. No mutation observer, no
`overflow-anchor` write and no reader-input listener of the keep's own: one
judge of "the reader took over". The owner attaches first (in `AttachedOwner`, a
child of the room: its layout effect runs before the room's keep; on unmount
the keep's cleanup runs first), and a
restore asked before its first read stands. Mail's thread
kept nothing across a reload from e146f4b832 until this
(`e2e/anchor-invariant.ts`, `mail-reload`). A scroll key or a wheel that
moves nothing does not end the hold: only what changes the owner's position
does.

**Restored as the scroller opens, never after.** What the place shows is in
the key, and it changes under a scroller that stays mounted: a DataView's
view and unsaved filter are in the pane's address. The reader is in that
scroller, so a key change only moves where its offset is saved; nothing is
written. Until 2026-12-31 the new key's entry was restored: a tag picked in
Places, the tree scrolled, the tag unpicked, and the tree went back to its
offset at the pick, up to 340 px away (task-1798712642-6o9lxj). It was
restored only in another document until cc8fd5ef1b4 (2026-12-20). A
surface whose new address is other content mounts another scroller for it
(`key`, as Files' listing does). While a restore is still held the scroller
is still opening: an address settling during the load restores its entry.
Pinned by css/scroll's `web/__tests__/default-keep.test.tsx` and, in the real
app, `apps/places/places-map/e2e/tag-unpick-keeps-place.ts`.

**Restored whenever there is an entry.** A scroller that mounts with an entry
under its key restores it, whoever wrote the entry and when: after a reload,
when an unloaded tab is shown again, and when a pane that unmounted is
returned to in the same document (a full-pane app's back button, the browser's
Back, a Miller column replaced then returned to). No back button declares
itself, and there is no "which document wrote it": scroll follows kept-state's
invariant (remount ≡ reload ≡ upgrade), as `useKept` view state does. What
tells a return from a fresh visit is the key alone:

- a newly opened pane is a new instance (a fresh uuid): no entry, so the top;
- Back / Forward restore the slot's uuid from `history.state`: the entry
  (none left when the pane was closed meanwhile: its place was forgotten);
- an app's index pane has a permanent uuid (`index:<paneId>`, plus the member
  key in an app family), so it opens
  where it was left in that tab however it is reached (a link, the launcher);
- a rewrite in place (`useSetParams`, an `inPlace` open) keeps the uuid and
  changes the address, which is in the key: each address has its own entry,
  for a scroller that opens there; one that stays mounted keeps its offset;
- a "back" that opens its parent as a NEW instance has a fresh uuid, so the
  top: the fix is in how it navigates (go back to the instance), never here.

**One call site, one scroller after another, in a place that stays mounted.**
The key says the place and the call site, not the content: a card closed and
the next one opened (Places: the selected place is component state, not the
address) are two scrollers of one call site under one key. Like instances
live at once, they have nothing that tells them apart, so the second opens at
its top and the first one's entry goes: the named content (`KeptScrollContent`)
records, per call-site key, which element last carried it while it was
mounted (`KeptSuccession`), and a different element mounting under it is
another instance. The record dies with it, so a pane that unmounted
and came back — or a reload — has none and restores; a scroller that leaves
while its restore is still held (the place is still loading: a guard, a lazy
body) is not recorded, so the one mounted next carries the restore on. A
written name (`keep="…"`) is one scroller's identity and always restores. A
call-site scroller that must come back to its offset inside a living place
is given a name that says its content.

(Until 2026-12-20 each entry carried the id of the document that wrote it and
was restored only in another one, with a `ScrollRevival` exception for an
unloaded tab; the rule predated the uuid in the key.) A restore is a
compensation: it announces nothing. Repro of a return:
`apps/sonata/library`'s `e2e/library-scroll-return.ts`.

## `BrowserHoldRelease` — a fragment link must not hold the reader

After a navigation to a fragment (`#id`, `#:~:text=…`), WebKit re-reveals the
target after **every layout** until the reader scrolls the *document*
(`LocalFrameView::scrollToAnchor` / `scrollToPendingTextFragmentRange`, from
`performPostLayoutTasks`). The app never scrolls the document: every pane body
is an inner scroller, and iOS Safari scrolls one in the UI process without
marking the frame user-scrolled. So the hold never ended, and a page that lays
out all the time (the story's animated figures) pulled the reader back to the
target on every frame: equin.ai's text-fragment links "bounced" on iOS.

A programmatic scroll of the frame ends the hold (`setScrollOffsetWithOptions`
clears the anchor and cancels the pending text fragment), so on the reader's
first reader input anywhere on the page (as `reader-input` defines it) after a load or a `hashchange`,
the root mount writes the scrolling element's own offset back to it. That moves
nothing and costs one layout per arming. Chrome and Firefox have no such hold;
there it is a no-op. Repro: `e2e/fragment-hold.ts`.

## `PressedWatch` — what the reader pressed must not move

Mounted once at `Core.Root`: every primary press inside a `[data-scroller]`
is watched frame by frame until the motion it started settles (quiet for
600 ms after the release, capped at 4 s). When the pressed element's top
on screen moved by more than 1 px with no scroll input from the
reader, a `PressedMovedFault` — the scroller, the element and a per-frame
trace (its top, the scroller's top on screen, `scrollTop`, `scrollHeight`, `clientHeight`, the drawn height,
the inline `overflow-anchor`) — goes into
`pressedMovedSink`, which `reports/scroll-anchor-moved` files. It exists
because this class of bug showed in the user's Chrome and in no browser an
agent drives (plan: `research/2026-12-15-global-single-scroll-owner.md`).

- **A move is what two readings agree on** (`agreedMove`): the layout top
  (`offsetTop` sums less `scrollTop`) moves with no transform — a pressed
  card's `:active` scale, a tween — but each `offsetTop` is a rounded whole
  px; the drawn top (`getBoundingClientRect`) is exact but moves with
  transforms. The smaller of the two when they go the same way, else 0. The
  layout top alone filed Mail's Inbox at 2x five times in 30 s: it stepped
  ±1.5 px while the drawn row stayed within 0.45 px — the owner following
  fractional growth in device-pixel steps (report-1797534888-70r005).
- **On screen, not in the scroller**: both readings are the element's place in
  the scroller plus the scroller's own box (`viewLayoutTop`, `viewTop`), as
  the owner's press claim and `e2e/anchor-invariant.ts` see it. A header
  growing 28 px above the scroller while the owner scrolls by 28 moves
  nothing (`tag-sidebar-pick`; read in the scroller it was a −28 px move);
  a box that carries the row down the screen, nothing scrolled, is a move —
  also after the press claim ended, when the owner keeps a row in its
  viewport only. A popover repositioned as a whole is no move: base-ui's is a
  transform, `FloatingSurface` and a phone sheet are `position: fixed` layers,
  whose own place the layout top leaves out. So a row really carried by a
  transform or by its layer is not seen (the known limit).
- **Only the scroller's moves**: a press is judged only when the scroller's
  offset or its box in the layout moved while it was watched (a scroll
  writer, a clamp, the browser's anchoring, a box pushed down). Content reflowing above the element with the offset
  still — Mail's sidebar "More" growing its items above its own toggle, 96 px
  at `scrollTop` 0 — is not filed: no scroll owner holds it today, and it
  would file every such disclosure. The single owner (plan task 4) is what
  would hold it.
- **Only the avoidable part counts** (`pressJudge`, over `core`'s
  `avoidableMoves`, the one statement of the rule that `e2e/anchor-invariant.ts`
  judges by too): of each frame's move, what the scroller could still have
  undone with the scroll it had left — `scrollTop` for a move up, the distance
  to the end for a move down. The rest is geometry, and a report's `peakBy` /
  `finalBy` leave it out (its frames carry the whole move).
  - At the content's end, what the reader pressed slides DOWN with the content
    and is kept from where it lands: going back up is a move, staying there
    once content grows back below is not. A tool card's
    header collapsing its body 62 px from the transcript's end came down
    298 px (report-1797678793-b5q5ul); the Wish popover's Follow-up task
    button slid 78 px as the panel grew to its 340 px of content
    (report-1797766187-cgvpe3). Keeping it under the pointer needs room under
    the content, which the owner dropped on 2026-12-18 (task-1797588478-d196ox).
  - At offset 0 it goes UP with content shrinking above it, and may come back
    to where it was pressed, which the owner still wants while the press claim
    lasts (1 s; content arriving above after that can still file). A Mail bundle pressed
    while a taller one folded above it was held from `scrollTop` 690 to 0, then
    went up 177 px (report-1798650532-4cozev).
  - So a layout bug that only shows at offset 0 is NOT seen here: Mail's Hide
    quoted text shrinking before it grew (report-1797546289-kp5nv1, −35 px and
    back). No scroll could have held it; `anchor-invariant.ts`'s
    `scrollTo: "top"` cases are what guard that layout.
- **Not judged**: reader input (`reader-input`: gesture, key, find — a new
  press starts the next watch), a drag (> `DRAG_PX` while down, `dragstart`), the
  element leaving (disconnected, no box, `inert` under a modal), a navigation
  (a link pressed, `announceNavigation` on the scroller or one around it; not
  the URL changing, which a filter or a view does too),
  the scroller's width, the page's height in view (a phone's keyboard, so a
  press that opens it is never judged) or
  the zoom changing, a follower at its end (the scroller's own or one
  around it: a bad move of a scroller inside a following transcript is not
  seen either), and a
  press on a clipped element that ends fully in view (the browser revealing
  what it focused) — clipped counting the pin head it is in (`data-pin-head`:
  a Mail header flush with the pane's top, its head's inset above it, comes
  down to where the head pins, 12 px, once: a pinned head cannot sit above
  the edge).
- **Read as painted** (dom/after-layout's `watchPaintedFrames`): every layout
  read — the frame, the element's height, the setup checks (clipped, the pin
  head above the edge, a follower at its end, the offset root) — is a
  `measure`, taken inside the frame's rendering step after its last
  `ResizeObserver` callback (the owner's correction in), and judged in a
  task after the paint. So nothing it judges is a layout never painted: not
  the after-layout phase's (reads before writes: a Mail header "moved −57 px"
  that was painted still, task-1797374169-4kx109), not a task's after the
  paint (a React commit can run first, task-1797414826-1vu7pb), and not the
  press's own — the pointerdown is a task like any other, so the **baseline
  is the first frame painted after the press**. A move made before that
  frame (a pointerdown handler's, or a click whose down and up land in one
  frame — synthetic input) is not judged. Cost per watched frame: one
  measure per `ResizeObserver` callback of the step (see after-layout's
  *Painted frames*), for under a second after each press.

## `useEdgeAutoScroll` — the gesture contract

While a gesture's pointer sits in the top or bottom edge band of its scroll
viewport, the surface scrolls, ramping up the closer to the edge. The hook knows
nothing about the gesture: the consumer feeds it a viewport `clientY` (`track`)
and ends it (`stop`, from pointerup **and** pointercancel). Vertical only,
deliberately — a speculative `axis` option would be an untested path.

**`onScroll` is the gesture's second clock, not a notification.** While the
pointer is parked at an edge it is the ONLY thing driving the consumer forward —
the pointer did not move, the *content* did — so a gesture re-evaluating only on
`pointermove` would scroll the document and select nothing new. Extract the
per-move body into one applier called from both places. Mirror rule: **`track` is
called from the pointer handler only, never from that applier**, or the hook
re-latches off its own callback. (It fires only on a frame that actually moved the
surface: at a clamped edge the consumer's per-frame work must not run for nothing.)

**What it scrolls is an `EdgeScrollSurface`** — an edge band plus a
`scrollBy(px)` that says whether anything moved. `anchorRef` builds the usual one
from a DOM scroll container (carrying the sub-pixel remainder, since `scrollBy`
moves in whole px). A surface whose scroll is not a `scrollTop` passes its own
via `surface` instead: the Sonata piano roll scrolls by moving the playhead, so
its surface's `scrollBy` is a seek (see `apps/sonata/progress/loop`).

**The surface is resolved per gesture** — lazily on the first `track` after
a `stop`, never at mount: the anchor may be unmounted when the hook first runs,
and a host may re-parent the surface between gestures.

**`requireOverflowing: true`** (the `anchorRef` form) is what keeps failure loud. The plain walk returns
the first *style*-scrollable ancestor even when its content currently fits, and
the loop would then run at 60fps writing a `scrollTop` that never budges —
indistinguishable from "parked at the bottom". Callers that merely *read* a scroll
offset (windowing) want the opposite default, since the styled ancestor is right
even before enough rows arrive to overflow it. Hence an opt-in, not one behavior.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The scroll-owning primitive: the one sanctioned home for driving a scroll container. The scroll owner (every vertical <Scroll> renders OwnedScrollRoom unless declared unowned (its unowned prop, a reason from a closed set); a scroller not drawn by <Scroll> calls useScrollOwner or is declared with unownedScroller): one writer per scroller — its position is state (start / end / anchor / offset) that only reader input and declared navigations change, reconciled once per frame after layout against the anchor's wanted top (what the reader pressed does not move), never written past the content's edges (an anchor the content cannot keep moves by what is missing, as the browser's clamp moves it), the browser's scroll anchoring off only while it holds a claim; scrollOwnerOf(el) → reveal / actOn / locate / follow / restore, actOn(el) to hand an element to its scroll parent's owner to keep where it is, declareLayoutMotion(box) for a tween no event announces, and OwnerAnchored for a region whose rows the owner keeps (out of the browser's anchoring). No function takes a delta, a snapshot or an anchor to keep, so a second vertical writer has no spelling. Stick-to-bottom streaming (useStickyScroll: the scroll owner's end mode on an owned <Scroll>; its JumpToBottomButton is the jump-button child, drawn with ui-kit, which this plugin never imports so ui-kit's own scrollers can be owned), container-scoped scrollToBottom / scrollChildIntoView, a scroll glided frame by frame on a given CSS curve so it moves in step with a transition beside it (glideScroll), gesture-agnostic edge auto-scroll (useEdgeAutoScroll), the horizontal offset put back across a swap (restoreScrollLeft), a deep copy that keeps its scroll offsets (cloneWithScroll), an owned scroller's offset kept as view state of its place (OwnedScrollRoom's keep — <Scroll keep>: kept-state's view tier under the ambient KeepScope — the pane instance — and what KeptScrollContent says the place shows, so it is dropped when the place closes; handed to the owner's offset mode whenever the scroller mounts again: a reload, an unloaded tab shown again, a pane returned to), each scroller's keep as DOM marks the dev loss detector reads (scrollerKeep), the shared findScrollParent discovery (throwing while the page's stylesheet has not applied), and — mounted once at Core.Root — the browser's hold on a fragment target released at the reader's first input (BrowserHoldRelease), the pressed-element watch (PressedWatch: a pressed element moving in its scroller with no reader scroll input emitted into pressedMovedSink) and the unowned-scroller watch (UnownedScrollWatch: a vertical scroller that moves while neither owned nor declared is reported once). The checks auto-scroll:unowned-listed and auto-scroll:vertical-scrollers hold every vertical scroller to the owner or a listed declaration.
- Web:
  - Contributes:
    - `Core.Root` → `BrowserHoldRelease`
    - `Core.Root` → `PressedWatch`
    - `Core.Root` → `UnownedScrollWatch`
  - Uses: 23 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/dom/auto-scroll/reader-input` ×6
    - `primitives/dom/after-layout` ×4
    - `primitives/kept-state` ×4
    - `primitives/dom/element-size` ×2
    - `primitives/dom/web-storage` ×2
    - `primitives/latest-ref` ×2
    - `primitives/dom/box-presence.generatesBox`
    - `primitives/dom/in-view.useInView`
    - `primitives/dom/page-styles.pageStylesApplied`
  - Exports (types):
    - `CloneWithScrollOptions`
    - `CubicBezier`
    - `EdgeAutoScroll`
    - `EdgeScrollSurface`
    - `FindScrollParentOptions`
    - `FollowHandle`
    - `FollowOptions`
    - `GlideScrollOptions`
    - `KeptInstances`
    - `LayoutMotion`
    - `LocatedRegion`
    - `OwnerAnchoredProps`
    - `PressedMovedFault`
    - `PressFrame`
    - `PressMove`
    - `ScrollAlign`
    - `ScrollChildIntoViewOptions`
    - `ScrollerKeep`
    - `ScrollOwner`
    - `ScrollToBottomOptions`
    - `StickyScrollHandle`
    - `StickyScrollPersist`
    - `UseEdgeAutoScrollOptions`
    - `UseStickyScrollOptions`
    - `WindowedRegion`
  - Exports (values):
    - `actOn`
    - `announceNavigation`
    - `cloneWithScroll`
    - `declareLayoutMotion`
    - `findScrollParent`
    - `glideScroll`
    - `KeptScrollContent`
    - `OwnedScrollRoom`
    - `OwnerAnchored`
    - `PIN_HEAD_ATTR`
    - `pressedMovedSink`
    - `restoreScrollLeft`
    - `scrollChainBy`
    - `scrollChildIntoView`
    - `SCROLLER_ATTR`
    - `scrollerKeep`
    - `scrollOwnerOf`
    - `ScrollParentUnknownError`
    - `scrollToBottom`
    - `scrollToTop`
    - `unownedScroller`
    - `useEdgeAutoScroll`
    - `useScrollOwner`
    - `useStickyScroll`
    - `useUnownedScroller`
    - `watchScrollOwner`
- Cross-plugin:
  - Imported by: 40 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives` ×17
    - `apps` ×10
    - `conversations` ×6
    - `layouts/miller`
    - `media/player`
    - `page/editor`
    - `reports/scroll-anchor-moved`
    - `search/find-in-surface`
    - `stats`
    - `tasks/decisions/ask`
- Exemptions:
  - Exempts itself from:
    - `scroll-safety/no-adhoc-scroll-write` — `web/scroll-owner.tsx`, `web/scroll-to-bottom.ts`, `web/scroll-child-into-view.ts`, `web/scroll-chain-by.ts`, `web/glide-scroll.ts`, `web/use-edge-auto-scroll.ts`, `web/restore-scroll-left.ts`, `web/clone-with-scroll.ts`, `web/browser-hold-release.tsx` (sanctioned)
    - `scroll-safety/no-adhoc-overflow-anchor` — `web/scroll-owner.tsx`, `web/owner-anchored.tsx` (sanctioned)
    - `react-compiler:no-silent-skips` — `web/use-edge-auto-scroll.ts`, `web/use-sticky-scroll.ts` (debt)
- Core:
  - Exports (values):
    - `AT_END_SLACK_PX`
    - `avoidableMoves`
- Sub-plugins:
  - **`jump-button`** — JumpToBottomButton: the floating 'Jump to bottom' button a stick-to-bottom follower (auto-scroll's useStickyScroll) shows while its reader is parked above the end. A child of auto-scroll because it…
  - **`owned-mark`** — SCROLL_OWNED_ATTR / isScrollOwned(el): the mark the scroll owner (auto-scroll's useScrollOwner, every owned <Scroll>) puts on the scroller it owns, read from the DOM where the owner's registry is…
  - **`reader-input`** — The one definition of "the reader acted on this scroller": listenForReaderInput(scope, onInput) reports a gesture (wheel, touchstart, touchmove — or input inside a frame of the scope, which only the…

<!-- AUTOGENERATED:END -->
