# after-layout

Read layout where the browser already computed it.

## API

- `afterLayout(read, about?)` → cancel — run `read` once the current frame is
  styled and laid out, before it paints. `read` may set React state and may
  return a **write** (a DOM mutation built from what it read). Every read
  queued in the frame runs in one batch: reads first, then the returned writes,
  all inside one `flushSync`, so their React updates commit before paint.
  `about` is a getter for the element(s) the read measures, asked only if the
  phase loops: the loop error names them (see *How*). Pass it whenever the
  read has an element.
- `layoutRead(read, about?)` → `{ queue(), cancel(), state }` — the same
  read as a handle, queued at most once at a time: for a reader triggered
  many times a frame (a scroll owner, a mutation watch). `state` is
  `queued`, `writing` (read, its write not run yet — later in the same
  pass) or `idle`, kept HERE: every queued read is settled — run, cancelled,
  or dropped by a phase that gave up on a loop — so no caller keeps an "is my
  read queued" flag that a dropped read leaves set forever (the scroll
  owner, the mutation watch, element-size's scroller placement and
  virtual-rows' unbounded refresh each kept one; task-1797581097-hmd0wf).
  Called from its own read, `queue()` queues it for the next pass.
- `runAsAfterLayout(fn, delivered)` — run a `ResizeObserver` callback as part
  of the phase: reads queued by what it commits run at its end, same frame.
  `delivered` is the callback's entry targets: their shallowest depth bounds
  what the rendering step can still deliver.
- `commitInPhase(update)` — commit React updates (`flushSync`) as part of the
  phase: the one way an observer callback (or a read the phase drains) commits
  before paint. Whatever that commit resizes at or above the delivery is
  answered in the same phase (see *Commits inside a delivery*).
- `observeInPhase(observer, el, onHeldBack?)` → release — start an observation
  where the browser can deliver it, and keep it in the set the phase settles
  (release it instead of `unobserve`). Outside a phase it observes now and arms
  the root trigger, so the first notification shares the root's broadcast
  (whose shallowest depth is the root's: its callback may commit layout at any
  depth). Inside a phase, a target deeper than the delivery observes now; one
  at or above it — which the browser would hold back with a "loop completed"
  error — observes at the next frame's animation-frame callbacks, before that
  frame gathers its observations. `onHeldBack` is the observer's response to a
  resize, run in the phase when one of its commits resizes `el` where the
  browser can no longer deliver it.
- `watchMutations(target, init, onChange)` → stop — the one MutationObserver
  of app code (lint `mutation-observer-safety/no-raw-mutation-observer`). A
  delivery only holds its records; `onChange(changes)` runs once per frame in
  this phase with every record since, or `"overflow"` past 2,000 held (a
  hidden tab renders no frame: re-read the subtree). It may return a write. A
  raw observer's callback runs after every mutating script, so a subtree
  watch that walks or reads style paid it many times a frame with style
  dirty: the divider's orphan rule (800 `getComputedStyle` for a
  100-mutation burst, report-1796472203-9ljo1f) and the icon rail's sort.
- `watchPaintedFrames(measure, onFrame)` → stop — every painted frame, from
  the next rendering step on. `measure` reads the frame INSIDE its rendering
  step, in a microtask after each `ResizeObserver` callback of the step (this
  phase's reads and writes, element-size's, a library's), so the last value
  is the layout the browser paints — no script runs between the step's last
  callback and its paint. `onFrame(value)` gets it in a task after the step.
  `measure` may run several times a step: it only reads. `onFrame` reads
  nothing: the page then may hold what a React commit or a timer laid out
  since, never painted. For a watcher judging what the user saw (auto-scroll's
  `PressedWatch`, its e2e samplers). See *Painted frames*.
- On a host declared without a layout engine (`box-presence`'s
  `hasLayoutEngine()`; jsdom) reads run at once, where they are queued: there
  is no layout to wait for, and nothing a read could force.
  A test whose subject depends on WHEN reads run takes `manualPhase()` from
  `web/testing`: reads queue, and `runPhase()` runs this module's own drain
  (passes, writes after reads, the loop guard; `MAX_PASSES` beside it).

## Painted frames

What a reader of "what the user saw" needs, and three reads that did not
give it (task-1797414826-1vu7pb, the third in the single scroll owner plan):

- **In an animation-frame callback**: before the frame's later callbacks and
  this phase's writes (a scroll owner's correction) — states never painted.
- **In this phase**: every read runs before any write, so the same.
- **In a task posted from the frame** (`afterPaint`, until 2026-12-16): after
  the paint, but not the FIRST task after it — a React commit (a scheduler
  task posted earlier) or a timer can run before it, and the read forces a
  layout never painted. `follower.ts` saw single frames 25 px "short"
  about one run in two.

So the read is taken inside the step, after every callback: core's
`installPaintedFrames(scope)` replaces the page's `ResizeObserver` (before the
delivery watch, so its own observer stays the browser's: it never opens an
after-layout phase) and follows each callback with a microtask measuring the
watched frames; an observation of the root started afresh in each watched
frame's animation callback makes sure the step delivers at least once. The
installer imports nothing and closes over nothing: an e2e script injects its
very text as an init script (`after-layout/e2e`'s
`installPaintedFramesOnPage(page)`, then `window.__equinPaintedFrames.watch`
in `page.evaluate`), so the app's detector and its tests read painted frames
by one implementation. Proven by `core/internal/painted-frames.test.ts`: a
simulated loop where a commit's task runs between the paint and the
hand-over — a read in a task posted from the frame sees the unpainted
layout, the watch hands over the painted one.

Not covered: a microtask CHAINED after the step's last callback (queued by
another microtask — floating-ui's `computePosition(...).then` is a few
awaits deep) runs after the measure; what it changes is painted unmeasured
unless it resizes an observed element (another delivery, another measure).
A frame the browser renders before the last one's hand-over task ran
(a starved task queue) is measured into that hand-over: still a painted
frame, one fewer handed over.

Cost: one `measure` per `ResizeObserver` callback of a watched step, plus
one root observation per watched frame. A measure after a callback that
wrote layout forces it there; the browser lays out again only per broadcast
(and before paint), so several writing callbacks in one broadcast cost
several layouts while a watch runs. Measured on PressedWatch's reads during
a press on the Mail thread exhibit (2026-12-16, reads repeated 200× on a
clean layout and divided, so forced layout excluded): a task after paint
read once a frame, ~26 µs; the watch measured twice a frame (the root's
delivery and the app's), ~43–47 µs median, under 61 µs at most.

## Why

A layout or style read (`getBoundingClientRect`, `getComputedStyle`,
`offsetWidth`, `checkVisibility`…) on React's commit path — a layout effect, a
ref callback — forces the browser to recompute style and layout for the whole
dirty document right there; a write between two reads makes the next one pay
again. Right after a large style change (the desktop's full-screen switch), the
first reader paid hundreds of ms. After layout, the read costs nothing.

## How

The phase is a `ResizeObserver` delivery — the rendering step's one callback
point between layout and paint — armed by observing the root element afresh
(a new observation of a box with a size is delivered at the next rendering
step). Readers mounted by the phase's own commit, or by a commit inside
another observer's callback (element-size wraps its callbacks in
`runAsAfterLayout`), are drained in the same frame instead of arming a new
observation mid-delivery, which the browser would defer with a "loop
completed" error. A read that keeps re-queueing itself throws after 50 passes,
naming the reads still queued: each by its `about` elements (`data-source`,
the file:line that rendered it, else tag and class) AND the frame that
queued it ("`row-actions.tsx:480` queued by `useX (…)`") — a stack taken
only in a phase's last 3 passes, so a phase that settles pays nothing for it.
Both, because one element is measured by many readers (a slot's item box)
and a frame names a hook, not which instance.
What is still queued at that point is **dropped**, and settled so: a
`layoutRead` handle reads `idle` and queues again at its owner's next
trigger. The error is uncaught (it leaves a `ResizeObserver` callback), so
the reports pipeline files it with those names.
A read that throws does not cost the rest of the phase its turn: every read
runs, every later pass too (the reads its commit queued), then the failures
are rethrown together (one error, or an `AggregateError`). Reads a throw
outside the drain left queued (an observer's callback, a held-back
response) run at the next frame, never stranded.

## Commits inside a delivery

The browser delivers resizes in broadcasts of increasing depth: after a
broadcast, it delivers in the same step only elements DEEPER than that
broadcast's shallowest target. A commit made inside a deep callback (a column
fit, a first measure mounted by another measure's commit) can resize anything —
the chrome above the measured box, a fixed band, the box itself; the browser
would hold those resizes back a frame (painting the old size meanwhile) and
report "ResizeObserver loop completed with undelivered notifications".

So the phase settles them itself. `commitInPhase` records, before the phase's
first commit, the box of every observation at or above the delivery, read as
the browser compares it: the element's used width and height (computed style:
untransformed, wherever it sits) and its scrollbar gutters (offset − client
size). Never the rendered rect: under a scaled ancestor (a desktop window
opens from `scale(0.96)`) its size is float math on the box's position, so an
element a commit only moved "resized" by 1e-5 px — answered, and when the
answer moved something again, answered until the loop guard threw. When the phase ends, each one the
commits resized is stopped (nothing left for the browser to hold back),
restarted at the next frame, and answered now through its `onHeldBack` — which
may commit and resize more, settled the same way (at most 10 passes, then it
throws, naming first what drove it in its last 3 passes — each observation
whose `onHeldBack` committed, and each read those commits queued (its subject,
else where it was queued), with the passes it committed in — then the observations that kept resizing and their last boxes; an
element by its `data-source`, else tag and class `in` the nearest ancestor's
`data-source`. The resized boxes say what moved, the drivers whose answer
moved them (report-1796499500-17127d named only the two most-resized boxes;
the driver was among "+4 more"). A phase that settles records nothing
before a settle's last 3 passes, and builds no label). A phase that commits nothing reads nothing; the root's phase reaches
every connected depth and reads no box.

A commit can also **detach** an element that is still observed (a component
whose observer kept an element React replaced: virtual-rows' boxes above its
list when the DataView toolbar remounts). The browser reports it as 0×0 at a
detached node's depth, above any delivery, so it is held back whatever depth
it was observed at. The snapshot therefore notes every connected observation
(a deeper one without reading its box), and one the commit detached is
answered and restarted like a resize.

Not covered: a change of the content box alone (padding, with the used size
and gutters unchanged on a border-box element) — the browser still reports
that one, and the resize-loop tracer (`element-size/resize-loop-trace`) names
it.

## Caveats

- **Reads wait for a rendered frame.** In a hidden tab the rendering step does
  not run, so a read queued there runs when the page is shown again (the
  synchronous read it replaces would have measured a page nobody sees).
- **A library's own `ResizeObserver` commits with a raw `flushSync`.** Base
  UI positions every popup with floating-ui, whose `autoUpdate` observes the
  trigger and floating element itself and commits from a microtask of its
  callback (`computePosition(...).then(() => flushSync(...))`); the lint
  (`no-raw-resize-observer`) cannot see `node_modules`. The phase therefore
  watches every delivery on the page, not only its own: this module replaces
  the page's `ResizeObserver` when it evaluates (`installDeliveryWatch`, no
  install step to forget), so each callback — whoever created the observer —
  marks a delivery with its targets until the rendering step ends (the next
  task, or the next frame's first animation callback). Inside one, the root
  trigger is never armed (queued reads run as a phase of that delivery, in a
  microtask) and `observeInPhase` starts a target the delivery can no longer
  reach at the next frame. The watch also overrides `observe` / `unobserve` /
  `disconnect`, so a library's observations join the set the phase keeps:
  started inside a delivery (a popup mounted by a phase's commit), a shallow
  one starts at the next frame; resized by a `commitInPhase` above the
  delivery, it is stopped and restarted at the next frame,
  whose first notification brings the library its new size (it has no
  `onHeldBack` to answer in the phase). (2026-11-15: the demo's desktop e2e
  saw a loop error 1 run in 5 whose step delivered only the Pages sidebar's
  first measures, with a popup's `autoUpdate` observer on a desktop shelf
  entry among the next frame's notifications.) What a library's own commit RESIZES
  above its delivery is still the browser's to report (it never goes through
  `commitInPhase`); the resize-loop tracer names the observer and the element.

Who reads through it: `dom/element-size` (initial measure, target resolution)
and `dom/layout-host` (`useHostFlowAxis`); `watchPaintedFrames`: auto-scroll's
`PressedWatch` and the scroll owner (a press claim ended revived until the
next frame is painted), and through `after-layout/e2e` auto-scroll's
`anchor-invariant.ts`, `follower.ts` and `wheel-delivery.ts`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Read layout where the browser already computed it: afterLayout(read) runs `read` once the current frame is styled and laid out, before it paints (a ResizeObserver delivery), batched with every other read of that frame — reads first, then the writes they return, then one React commit (flushSync) — so a layout or style read never forces a synchronous recalc on React's commit path, and a write never sits between two reads. layoutRead(read) is the same read as a handle queued at most once at a time, whose state (queued / writing / idle) the primitive keeps — every exit settles it, a read the loop guard dropped included — so no caller keeps an 'is my read queued' flag that outlives a dropped read. runAsAfterLayout(fn, delivered) lets a ResizeObserver callback join the phase; commitInPhase(update) is its one way to commit before paint — whatever that commit resizes at or above the delivery (which the browser could only deliver a frame late, with a 'ResizeObserver loop' error) is answered in the same phase through the observer's onHeldBack, and its observation restarted at the next frame; observeInPhase(observer, el, onHeldBack?) starts and keeps an observation where the browser can deliver it — at once, or (a target the running delivery can no longer reach) at the next frame — and arms the root trigger with one started outside a phase, so its first callback shares the root's broadcast. A library's own observer (floating-ui's autoUpdate) is kept the same way: the page's ResizeObserver is replaced so its observe() joins the set. element-size and layout-host read through it. watchPaintedFrames(measure, onFrame) hands onFrame every painted frame: measure reads it inside its rendering step, after the step's last ResizeObserver callback (after-layout's writes included), and onFrame gets that value in a task after the paint — never a read of whatever a React commit or timer changed since; its core installer is injected as is by e2e scripts (after-layout/e2e), so the detector and the tests read painted frames one way (auto-scroll's pressed-element watch, its e2e samplers). watchMutations(target, init, onChange) is the one MutationObserver of app code: a delivery only holds its records, and onChange runs once per frame in the after-layout phase with every change since ("overflow" past 2,000 held records), so no subtree watch walks or reads style per delivery (lint no-raw-mutation-observer).
- Web:
  - Uses: `primitives/dom/box-presence.hasLayoutEngine`
  - Exports (types):
    - `AfterLayoutRead`
    - `AfterLayoutSubject`
    - `LayoutRead`
    - `MutationChanges`
  - Exports (values):
    - `afterLayout`
    - `commitInPhase`
    - `layoutRead`
    - `observeInPhase`
    - `runAsAfterLayout`
    - `watchMutations`
    - `watchPaintedFrames`
- Cross-plugin:
  - Imported by: 23 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives` ×15
    - `apps` ×2
    - `reorder` ×2
    - `hints`
    - `layouts/miller`
    - `reports/ring-cut`
    - `search/find-in-surface`
- Exemptions:
  - Exempts itself from:
    - `resize-observer-safety/no-raw-resize-observer` — `web/internal/after-layout.ts` (sanctioned)
    - `mutation-observer-safety/no-raw-mutation-observer` — `web/internal/watch-mutations.ts` (sanctioned)
- Core:
  - Exports (types):
    - `PaintedFrames`
    - `PaintedFramesScope`
  - Exports (values): `installPaintedFrames`
- Test helpers:
  - Web: `@plugins/primitives/plugins/dom/plugins/after-layout/web/testing`
    - `manualPhase` — Under jsdom, queue reads as a browser does and run the phase on demand — this module's own drain (passes, writes after reads, the loop guard and what it drops), not a test's copy of it.
    - `MAX_PASSES` — Passes one phase may take before it is a loop: each pass's commit may mount readers that queue the next.

<!-- AUTOGENERATED:END -->
