# element-size

The single sanctioned home for the "measure an element via `ResizeObserver`"
idiom, hand-rolled inconsistently across the repo before this primitive.

## API

- `useElementSize(select, target?)` → `[callbackRef, select(size)]`
  `select` projects the `{ width, height }` onto what the caller reads
  (`(s) => s.height`, a breakpoint stage, `(s) => s` for both axes); a new
  measure commits only when the projection changes (`Object.is`, or shallow
  for a plain object / array), so a caller never re-renders for an axis or a
  pixel it does not read — a DataView that read only its toolbar's height
  re-rendered every frame of a window resize as the width moved. Reactive LAYOUT size: the border box in the element's own CSS pixels
  (fractional), read from the `ResizeObserver`'s own entries. Attach the
  returned callback ref to the node; `{0,0}` until first measure. Never the
  visual size (`getBoundingClientRect`): the observer does not fire when a
  transform changes, so a visual read taken under one (a desktop window's open
  tween scales it by 0.96) stayed wrong until an unrelated resize — and its
  correction restyled everything the published value reaches (a DataView's
  `--dv-header-offset`: ~20k elements on the first full-screen switch).
  Pass a `target` getter to measure a different node than the one the ref is
  on (e.g. `(el) => el.offsetParent`); it may read layout, so it is resolved in
  the after-layout phase — its first delivery then comes in a later broadcast
  of the same step (see below: what its commit resizes above it is settled).

- `useResizeObserver(target, onResize, { debounce?, deps?, beforePaint? })` → `void`
  The substrate. `target` is a `RefObject`, an array of refs, or a getter
  (`() => Element | Element[] | null`). Runs `onResize` once on mount (and
  when `deps` change) after layout, before paint, then on every resize —
  debounced to the next frame unless `debounce: false`. The debounced read
  runs in that frame's after-layout phase, never in its animation callbacks:
  those come before the frame's style and layout, so a read there forced the
  recalc of whatever the last commit dirtied (50–133 ms per frame after an app
  switch, report-1796597581-e8nnxm). `onResize` is stabilised internally, so the observer never
  re-subscribes on closure churn; use `deps` to force a re-measure.
  The observed set follows the DOM, not only `deps`: an observed element
  detached, or the child list of an observed element's parent changed (a box
  replaced, one inserted beside it), re-resolves `target` (the latest one) in
  the after-layout phase, and `onResize` runs when the set moved. So a getter
  naming DOM the caller does not own (an ancestor, the boxes above a region,
  a scroller's children) never keeps watching a detached element.
  `beforePaint: true` is for a size that decides layout (the data table's
  column fit): each resize runs `onResize` in the observer callback and
  commits its updates there (after-layout's `commitInPhase`), so no frame
  paints the old layout at the new size — the default path answers a frame
  later, so that frame paints one. The layout it changes may be anywhere (see
  below).

- `useResizeObserverSet(onResize)` → `observe(el) => release`
  One observer over a CHANGING set of elements (the rows a windowed list mounts
  and unmounts): `observe` is stable, returns the element's release (use it as a
  React 19 ref-callback cleanup), measures the new element after layout, then
  hands `onResize` every element whose size changed, batched into the next
  frame's after-layout phase (the same debounce). A watch can never
  re-trigger the pass that started it: an element observed while `onResize`
  runs gets no first-measure call (the handler is reading layout now), and a
  delivery reaches `onResize` only when the element's size differs from the
  last one the set was delivered for it — remembered across a release, so
  re-observing an unchanged element (the browser reports every new
  observation once) calls nothing. Before, a handler re-watching its content
  on every call (the collapsible's unfold follow) queued a first measure into
  its own after-layout drain each time: 50 passes every frame
  (report-1796387248-81y2tz). Consumers: the list view's aligned trailing
  slots, the collapsible's unfold follow, flow-motion.

- `useScrollerPlacement(regionRef, scroller, onMove, content)` → `void`
  Where a region sits in its scroller's content: `onMove` runs after layout
  on mount and whenever `content` (what the region draws) changes identity,
  in that frame, then — debounced to the next frame's after-layout phase —
  whenever a box deciding the place resizes or is replaced: every ancestor
  below the scroller and every element laid out before the region at each
  level (`display: contents` → its children). `onMove` measures the place
  itself. **Every region of one scroller shares ONE observer** over the union
  of their boxes, collected in one walk (each element visited once), and a
  change re-measures every region of the scroller. Never an observer per
  region over its own boxes: N windows in one scroller (a grouped list's
  per-group windows) observed O(N × boxes above) — a grouped table every grid
  row once per group below it, ~24k observations on
  `exhibits/in-surface-parts` — and each live observation is paid by every
  after-layout snapshot. virtual-rows' `scrollMargin` is the consumer.

## The initial measure runs after layout, before paint

`useElementSize`'s first measure is the observer's first delivery, committed
in the same phase. Every `useElementSize` shares ONE observer (a second only
for an element another hook already observes), so a broadcast is one callback
and its first measures commit together, in one phase. Never one observer per
hook: each callback opens its own phase, and every committing phase snapshots
every observation on the page (after-layout's `commitInPhase`), so the cost is
hooks × observations (seconds in one frame for a few hundred hooks). The node (with no `target` getter) is observed on the commit path, through
`observeInPhase`, which arms the after-layout root trigger with it: the first
notification is delivered in the next rendering step's FIRST broadcast,
together with the root's, so that broadcast's shallowest depth is the root's
and the commit made there may change layout at any depth.

`useResizeObserver`'s first `onResize` (and its `target`
getter) runs in the frame's
after-layout phase ([`dom/after-layout`](../after-layout/CLAUDE.md)) — not in
the layout effect, and not behind RAF. Behind RAF would paint a frame first (a
flash); in the layout effect, every read forces the browser to recompute style
and layout for the whole dirty document on React's commit path, and again for
the next reader after any write — a slot or chrome mounting right after a large
style change (the desktop's full-screen switch) paid hundreds of ms there.
After layout, the browser has already computed what the read wants; the
batch's React updates commit in one `flushSync`, before paint.

`onResize` may return a write (a DOM mutation built from its read): it runs
after every read of the batch (the floating bar's safe-area var on `:root`
would otherwise invalidate every later reader's style).

## No observation is ever held back: `observeInPhase`

Every observation the primitive starts goes through after-layout's
`observeInPhase`. The browser delivers resize notifications in broadcasts of
increasing depth: once a broadcast ran, a notification for an element at or
above its shallowest target waits for the next frame, and the step ends with
"ResizeObserver loop completed with undelivered notifications". A phase drained
inside a deep observer's callback (a canvas measuring its room, a column fit)
commits components that start observations of their own — some of them
shallow (an overflow panel portaled to the body, a fixed band). Started there,
the browser would hold them back; `observeInPhase` starts such an observation
at the next frame instead (an animation-frame callback, before that frame's
observers are gathered) — the same frame the browser would have delivered it
in, with no loop. The first measure never waits for it: it is taken directly
(`useResizeObserver`'s `onResize`, `useResizeObserverSet`'s first call).

A commit made inside a deep callback can also RESIZE an element at or above
the broadcast (a `beforePaint` handler changing the chrome around the box, a
`useElementSize` mounted by such a commit, or one with a `target` getter whose
first delivery changes what is above it). Every commit the primitive makes goes
through after-layout's `commitInPhase`, which settles that in the same phase:
each observation it resized there is answered now — `useResizeObserver` runs
its `onResize` (a `beforePaint` one commits before paint, as an in-time
delivery would), `useResizeObserverSet` queues the element — and restarted at
the next frame, so nothing is left for the browser to hold back.
`useElementSize`'s size is the browser's own entry, so its answer comes with
the restarted observation, at the next frame — when its RAF-debounced measures
commit anyway. See [`dom/after-layout`](../after-layout/CLAUDE.md) § Commits
inside a delivery.

Under jsdom the phase runs at once, so the initial measure is
still the synchronous one a test asserts after render — enough to decide layout
under the shared **inert** observer (jsdom has no `ResizeObserver` and no layout
engine, so a polyfill would have nothing to report). A test needing a real size
stubs the measurement source itself (e.g. `expandable`'s `getBoundingClientRect`
fixture), and a test needing to drive resizes installs a drivable observer via
`vi.stubGlobal`.

## A measure reads layout widths, never `offsetWidth` / `clientWidth`

`layoutWidthPx(el)` (border box), `layoutHeightPx(el)`, `clientWidthPx(el)`
(padding box less a scrollbar) and `inlineInsetPx(el)` (padding + border) read
a box in its own CSS pixels, fractional, transforms excluded.
`offsetWidth` / `clientWidth` round each box to a whole pixel on its own, so
a fit decision built from several boxes whose exact total never moves reads
differently as the split between them moves — the DataView toolbar's views
strip read its room 368 px unfolded and 369 px folded and flipped every pass
(report-1796430664-d5vkzl, report-1796387248-81y2tz).

The lint rule `element-size/no-rounded-width-in-measure` (closed) refuses an
`offsetWidth` / `clientWidth` read anywhere a measure reaches: the callback of
`useResizeObserver` / `useResizeObserverSet`, the read of `afterLayout`
(inline, by local name, through `useCallback` / `useEventCallback`, and every
same-file function they call). A `clientWidth` against the same box's
`scrollWidth` passes (whole px, no fractional twin). A read that must stay
whole px carries `eslint-disable-next-line` with its reason. No flaw: the DOM
hands these reads to whoever holds the element, so no primitive can withhold
them. Faking them in a jsdom test: `fakeLayoutWidths` from `web/testing`.

## Don't hand-roll `new ResizeObserver`

Enforced by the `resize-observer-safety` lint rule
([`no-raw-resize-observer`](../../../../../framework/plugins/tooling/plugins/lint/plugins/resize-observer-safety/lint/no-raw-resize-observer.ts)).
Route size/resize observation through this primitive; if you have a genuinely
different need, extend the primitive rather than allowlisting a copy.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Element-size ResizeObserver idiom as a primitive: useElementSize(select) reactively measures an element's layout size, projected by select onto what the caller reads and committed only when that projection changes (callback ref; the observer's own border-box size, so a transform never freezes a wrong value; its first delivery shares the after-layout root's broadcast, so the commit it makes may change layout at any depth), useResizeObserver(target, onResize, {debounce, deps}) is the substrate (its observed set re-resolved through target whenever an observed element is detached or its parent's child list changes, so a getter naming DOM the caller does not own never keeps watching a replaced box), useResizeObserverSet(onResize) observes a changing set of elements (windowed rows) through one observer, and useScrollerPlacement(region, scroller, onMove, content) runs onMove whenever a box deciding where region sits in scroller resizes or is replaced — every region of one scroller sharing one observer over the union of their boxes — initial measure after layout and before paint (dom/after-layout: no forced recalc on the commit path), resize callbacks debounced into the next frame's after-layout phase (never its animation callbacks, which run before its style/layout), every observation started through after-layout's observeInPhase and every commit made through its commitInPhase (an observation is never held back into a 'ResizeObserver loop', and what a commit inside a delivery resizes above it is answered in the same phase), auto cleanup. The single sanctioned home for the hand-rolled ResizeObserver-for-size idiom. layoutWidthPx(el) / layoutHeightPx(el) / clientWidthPx(el) / inlineInsetPx(el) read a box's layout width, height, padding-box width (less a scrollbar) and horizontal padding+border, fractional and untransformed — the widths a measure reads; SIZE_PENDING_ATTR / pendingSizesIn(el): a box that sizes itself late (a fitted InlineFrame before its document reports) marks itself pending, so what moves layout towards it holds instead of reading 0; its lint rule no-rounded-width-in-measure refuses offsetWidth / clientWidth in a useResizeObserver / useResizeObserverSet callback or an afterLayout read (each rounds its box on its own, so a fit decision summing them can flip every pass).
- Web:
  - Uses:
    - `primitives/dom/after-layout.afterLayout`
    - `primitives/dom/after-layout.AfterLayoutRead`
    - `primitives/dom/after-layout.AfterLayoutSubject`
    - `primitives/dom/after-layout.commitInPhase`
    - `primitives/dom/after-layout.layoutRead`
    - `primitives/dom/after-layout.LayoutRead`
    - `primitives/dom/after-layout.observeInPhase`
    - `primitives/dom/after-layout.runAsAfterLayout`
    - `primitives/dom/after-layout.watchMutations`
    - `primitives/latest-ref.useEventCallback`
    - `primitives/latest-ref.useLatestRef`
  - Exports (types):
    - `ElementSize`
    - `ResizeTarget`
  - Exports (values):
    - `clientWidthPx`
    - `inlineInsetPx`
    - `layoutHeightPx`
    - `layoutWidthPx`
    - `lengthPx`
    - `pendingSizesIn`
    - `SIZE_PENDING_ATTR`
    - `useElementSize`
    - `useResizeObserver`
    - `useResizeObserverSet`
    - `useScrollerPlacement`
- Cross-plugin:
  - Imported by: 58 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives` ×29
    - `apps` ×18
    - `shell` ×2
    - `active-data/go`
    - `apps-core/phone-actions`
    - `companions/panel`
    - `conversations/conversation-view/jsonl-viewer`
    - `hints`
    - `layouts/miller`
    - `map/world-atlas`
    - `page/editor`
    - `screenshot`
- Exemptions:
  - Exempts itself from:
    - `resize-observer-safety/no-raw-resize-observer` — `web/internal/element-size.ts`, `web/internal/scroller-placement.ts` (sanctioned)
    - `react-compiler:no-silent-skips` — `web/internal/element-size.ts` (debt)
- Test helpers:
  - Web: `@plugins/primitives/plugins/dom/plugins/element-size/web/testing`
    - `fakeLayoutWidths` — Answer `layoutWidthPx` / `clientWidthPx` for the boxes a test names: every element `widthOf` returns a number for reads that many layout px as its computed `width` (border-box, no padding, border or scrollbar), so `layoutWidthPx(el)` and `clientWidthPx(el)` both read it.
- Sub-plugins:
  - **`resize-loop-trace`** — Names the observers behind a 'ResizeObserver loop completed with undelivered notifications' error, which the browser raises with no stack: installResizeLoopTrace() (imported first by main.tsx) wraps…

<!-- AUTOGENERATED:END -->
