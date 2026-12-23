# gestures

The touch gestures every app shares, so no app writes its own: long-press,
touch drag, swipe, pinch. Each gesture answers the pointer that made it (a
touch laptop keeps its mouse behaviour and still long-presses by finger), as
`input-mode`'s `isFingerPointer(pointerType)` reads it at the press: a touch,
or a mouse while Touch mode forces touch in this window.

## A mouse acting as a finger

Touch mode (On, or Auto in a tab in Mobile view)
draws the app for a finger on a laptop. For that to be tried with the mouse,
every gesture takes a mouse press there as a finger's: its main button held
450ms long-presses (the `contextmenu` it makes says `pointerType: "touch"`,
and `isFingerContextMenu` answers it, so every handler that asks for a
finger's menu — selection mode, a tooltip by long-press — answers it), a hold then a move drags (the touch drag's
250ms hold), and a press-and-move swipes (`useSwipe`, by pointer events).
Not emulated: pinch (one mouse is one pointer) and a finger's scroll by
dragging (the browser's, not ours: scroll with the wheel). Before this, every
gesture filtered on the finger itself — `pointerType === "touch"`, touch
events, dnd-kit's touch sensor — so a mouse in Touch mode did nothing on a
hold.

| You want | Use |
|---|---|
| A context menu that also opens by long-press | nothing — write `onContextMenu` (below) |
| A list a finger can reorder | nothing — every dnd-kit context mounts `sortable-list`'s `useDragSensors()` |
| A swipe, or the edge swipe a stack goes Back with | `useSwipe(ref, { axis \| edge, onMove, onSwipe, onCancel })` |
| Pinch-zoom and pan on a surface | `createPanZoom(handlers)` (core) |
| How much one wheel or trackpad-pinch event zooms | `wheelZoomFactor(e)` (core) |
| A finger's hold to feel and look like it took | nothing — long-press and touch drag feed back themselves (below) |
| A gesture of your own that takes over a finger's press (a double-tap-and-drag) | `onFingerPress(el, onPress)` (below) |
| Whether a `contextmenu` is a finger's long-press, not a right-click | `isFingerContextMenu(e.nativeEvent)` |
| Whether a pointer is a finger, or a real touchscreen | input-mode's `isFingerPointer` / `isPhysicalTouch` — never `pointerType === "touch"` (lint `input-mode/no-raw-pointer-type`) |

## A gesture of your own: `onFingerPress`

A custom gesture must answer a real finger and a mouse acting as one, and
taking a press over swallows a different stream for each: the touch events
for a touch (cancelled — no scroll, no compatibility mouse events, no click),
the mouse events and the click / dblclick the browser derives for a mouse;
and the long-press menu and its hold ring must stand down. Written by hand, one
half goes missing — the map's one-finger zoom first read
`pointerType === "touch"` and did nothing in desktop Mobile view. So
`onFingerPress(el, onPress)` hands `onPress` every finger press starting on
`el` (`isFingerPointer`, a mouse's main button only), and the gesture
decides, inside the callback:

- `press.watch({ onMove, onEnd })` — follow it, stopping nothing (a first tap
  that may become a double tap).
- `press.own({ onMove, onEnd })` — take it whole: its pointer events stop at
  `el`'s capture listener (moves and release followed on the window), the
  touch its `pointerdown` announced is cancelled, a finger-mouse's mouse
  events are eaten while it is down and its mouseup / click / dblclick after
  the release (until the next press, 600ms at most), and the long-press
  installer stands down with no ring (`yieldPress`, internal — `claimPress`
  says a drag took the press and retimes the ring to the drag's). The returned `release()` hands it back (a second finger
  turned it into the platform's pinch).

`onEnd`'s event is `pointerup` (lifted) or `pointercancel`. Calling `watch` /
`own` twice, or after `onPress` returned, throws.

## Long-press is a `contextmenu`

There is one context-menu path: the `contextmenu` event. A mouse fires it on
right-click; Android fires it on a long-press; iOS never does. So
`LongPressMenuRoot` (a `Core.Root`, installed once) watches touch presses on
the window, and a press held `LONG_PRESS_MS` (450) within
`PRESS_SLOP` (8px) dispatches a `contextmenu` `PointerEvent` at its target —
at the finger's point, `pointerType: "touch"`. Every `onContextMenu` in the
app, today's and tomorrow's, opens by touch with nothing to wire, and there
is no second spelling to forget.

Exactly one `contextmenu` reaches the handlers per press:

- **The browser's comes first** (Android): it is the menu; the timer stands down.
- **Ours comes first and a handler took it** (`preventDefault`): the
  browser's, if it follows, is swallowed before any handler sees it, as is
  the click of that release (matched by pointer where the click names one;
  any new press forgets it). Until the release the pressed element neither
  selects text nor shows the OS callout (iOS would otherwise select the word
  over the menu) — an inline style on that element, never on `<html>`.
- **Ours comes and nobody took it**: the browser's own long-press (text
  selection, a link preview) is left alone.

Not watched: a pen (Windows and Android open the menu on a pen hold
themselves, and dnd-kit cancels every `contextmenu` while a pen press on a
draggable is pending, which would read as a menu opened), a press in text
entry (a field, or an editable region unless its nearest `contenteditable` is
"false" — the long-press there selects), a second finger (it ends the press),
a finger that drifts past the slop (a scroll), and a press another gesture
took: `claimPress(start)` marks the press's `touchstart` (or a finger-mouse's
`pointerdown`), and the installer stands down when it reaches the window. The touch drag sensor
claims every press on something draggable (dnd-kit runs its activation hook
on the `touchstart`, before the hold): the long-press timer stands down
there, the hold's pick-up opens the menu instead (below), and Android's own
menu is swallowed for the length of it. This relies on the
browser dispatching a touch's `pointerdown` before its `touchstart`, as
Chrome and Safari do.

**A draggable item's hold opens its menu at the pick-up.** As an Android
launcher's icon does: the moment the drag sensor picks the item up
(`pickUpByTouch`, 250ms), the installer dispatches the press's `contextmenu`
with the finger still down, and the menu opens under it (with the ring's
pulse and the pick-up's one tick). Then:

- **Moving past the slop** — the hold is a drag: every popup that opened for
  it closes and the drag goes on. ui-kit's popup roots (menu, popover,
  dialog, bottom sheet) call `closeWhenHoldDrags(close)` as they open, so a
  menu needs nothing of its own; a popup opened any other way is held to
  nothing.
- **Letting go in place** — the menu stays open; the release's click and its
  `touchend` are eaten, as a claimed long-press's are.
- **Nobody took it** — the hold is the drag's alone. Let go in place, the
  `contextmenu` is dispatched again once the release has gone through (the
  drag sensor ended its drop). A handler whose answer a drag must not leave
  behind declines the held one (`isHeldPickUp(e)`) and answers that later
  one: multi-select's `useTouchSelection`, in selection mode (where the hold
  is the drag's), selects on the release in place, not at the pick-up.

Whether a handler took it is read as the event reaches the document:
past it, an active dnd-kit drag `preventDefault`s every `contextmenu` at the
window, which would read as a menu opened. So a window listener cannot take
a long-press (row-actions' listener is on the document).

"Claimed" means a handler called `preventDefault` — including one that only
blocks the browser's menu (Keyboard Party's stage, the browser app's remote
tab): there, a long-press also eats its release's click. Neither acts on a
click.

The pure decisions (the timings, the slop, which native event to swallow) are
in `core/long-press.ts`; the installer is `web/internal/long-press-menu.ts`.

## Hold feedback

A held finger is told its hold took, as Android does
(`web/internal/hold-feedback.ts`), for every long-press and every touch drag
with nothing to wire:

- **During the hold** — a ring at the finger (`--primary`), shown once the
  press outlasts a tap (`HOLD_RING_SHOW_MS`, 150ms) and filling toward the
  moment the hold takes: 450ms for a long-press, 250ms once the drag sensor
  claimed the press. A drift past the slop, a second finger or a release
  fades it.
- **When it takes** — the ring pulses out and a haptic tick plays
  (`navigator.vibrate(20)`): a menu opened by our `contextmenu` or by the
  browser's own one (Android's, which can beat our timer — a handler took
  it once the event went through every listener), or an item picked up.
  Nobody took the long-press: the ring fades, no tick.
- **A drag picked up** — the touch drag sensor calls
  `pickUpByTouch(start, node)` with the press start it claimed: the tick,
  the ring's pulse, the item's menu (above), and the item pops (scale 1 → 1.03 → 1, 220ms). A pop,
  not a lift held for the drag: a list dragging a copy (rank-reorder's
  `DragOverlay`) leaves its source row in place, which must not look picked
  up, and dnd-kit measures nodes without undoing a `scale`.

Reduced motion keeps the ring (opacity only) and drops the pulse and pop.
Only a finger is fed back: the installer watches touch pointers and the drag
sensor answers touch events, so a mouse never sees a ring nor feels a tick
(an Android stylus sends touch events, and counts as a finger here).

Where a tick cannot play:

- **Before the page's first activation**, Chrome refuses `vibrate` (and logs
  an intervention): the first hold on a fresh page has the ring only.
- **iOS** has no `navigator.vibrate`. Its one haptic a page can cause — the
  `<input type=checkbox switch>` toggle clicked through its label (iOS 18) —
  requires a user activation since WebKit 288403@main (bug 285120), and a
  held finger is none (a `touchstart` does not activate; the hold takes on a
  timer). So iOS gets the visual cue only.

## Touch drag

The activation timings are `DRAG_ACTIVATION` here; the sensors are
`sortable-list`'s `useDragSensors()` (dnd-kit stays inside the drag
primitives): a mouse or pen after 4px, a finger after a 250ms hold — a finger
that moves at once scrolls. The touch sensor is mounted only where
`useIsTouch()` holds: it keeps a non-passive window `touchmove` listener
(iOS needs one in place for the drag to stop the scroll), which makes the
browser wait for the page before starting any touch scroll — a cost a mouse
device never pays.

**A hold another gesture owns.** The drag wins any hold on time (250ms <
450ms), so an item whose long-press does something else (multi-select's
selection at rest) wears `holdOwnerProps(true)`, and the touch sensor stands
down for a press on it (`isHoldOwned(target, draggable)`: the nearest owner
above the press is the draggable or inside it — the innermost gesture wins,
so a draggable chip inside a selectable row still drags). The item drops the
mark when its hold is free (selection mode), and the hold drags again.

## Swipe

`useSwipe(ref, options)` — one finger, touch events, so the element keeps its
`touch-action` and scrolls as before across the swipe. Moves heading along
the swipe are cancelled from the first one (inside the slop too: once a
browser lets one through and starts scrolling, the rest are uncancellable);
the swipe locks once the finger passes the slop along its axis, and then
cancels every move (no scroll, no bounce under it); across the axis it lets
go for good. So the swipe's own axis does not scroll inside the element.
Safari's left-edge Back cannot be cancelled: in a Safari tab an edge swipe
competes with it (P8 decides where to enable one). `edge` makes it an edge swipe: only a touch starting within `edgeWidth`
(24px) of that edge, and only travel into the element (a stack's Back, P8).
A release commits past 30% of the element's extent or on a 0.4px/ms flick in
the direction travelled; a flick back cancels however far it went; a
`touchcancel` or a second finger cancels.

**Over a list that scrolls** (a sheet's body), `afterScroll: true`: the
finger's first move along the axis decides whose it is — heading where the
content under it (from the touch's target up to the swiped element, each box
whose `overflow` is auto or scroll) can still scroll, it is the scroll's and
the swipe lets go; where that content is already at its end, it is the
swipe's. So a list at its top drags its sheet down, and a list scrolled down
scrolls back up first. The choice holds for the whole touch: once the browser
has scrolled, it lets no move be cancelled, so a scroll that reaches the top
does not hand over mid-touch (lift and drag again).

**A drag's pick-up wins.** Once sortable-list's touch drag picks an item up
under the press (`pickUpByTouch`), a swipe still waiting on that press lets
it go: the finger moves the item, never the sheet around it as well.

A surface with several resting places (a sheet's detents) passes
`onRelease({ offset, velocity })` instead of `onSwipe`: the release is handed
over whole (where the finger let go, px; its speed over the last 100ms,
px/ms), and the surface settles itself — `settleIndex(rests, at, velocity)`
(core, pure) picks the rest nearest to where the release, carried on for
220ms, would land. The two are exclusive (tsc).

One touch is one swipe, held by **the first swipe to lock onto its axis** —
never at the touch's start, when nobody knows yet which way the finger goes.
Every swipe that took the touch's start (an edge swipe only from its edge)
follows it until then; once one locks, the others stand down for that touch.
Moves reach the swipes from the target outwards, so of two that lock on the
same move (nested swipes on one axis) the innermost holds it: an app
embedded in a pane runs its own Back, never both. Swipes on different axes
each get the touches that go their way: over a sheet's grabber or body (a
vertical drag), a left-edge Back around it still runs when the finger goes
sideways. A touch an `afterScroll` swipe left to the browser's scroll is
held by that scroll: no swipe around takes it either.

A swipe never takes a touch that starts on something keeping its drags:

- **a control a finger drags** — `input[type=range]`, `[role=slider]`,
  `[role=scrollbar]` — whatever its `touch-action` (a range input declares
  none, so the sheet's drag took a vertical volume slider's);
- **content keeping the drags along the swipe's axis** — its `touch-action`
  (`touchActionAllows(value, axis)`, core), read from the touch's target up
  to (not including) the swiped element. A map (Google's `greedy` gesture
  layer is `touch-action: none`) or a canvas at a pane's edge keeps its drag.
  A grabber that IS the swiped element may be `touch-none` itself, and an
  outer swipe skips the elements of the swipes that took this touch's start:
  their `touch-action` is for their own swipe, which competes by axis as
  above. (`touchMayPan(start, axis, within?)` is the same reading for what
  the browser pans, without those two swipe rules: the overscroll hint's.)
- **a scrollbar, pressed by a finger-mouse** (Touch mode on a laptop): its
  thumb drags the scroll. An overlay scrollbar takes no room and cannot be
  told apart from the content under it.

`afterScroll`'s "can the content still scroll" walk stops at a box whose
`touch-action` keeps the axis: the browser pans nothing above it for that
touch, so a sheet's `touch-none` grabber inside its scrolled panel drags the
sheet rather than being handed to the panel's scroll.

**Cost of the non-passive `touchmove`** (a swipe needs one to cancel the
moves it takes, so a sheet panel carries one): measured on Places at the
Phone size (`e2e/sheet-swipes.ts` lists every blocking touch listener), the
page already carries dnd-kit's touch sensor's non-passive `touchmove` on
the window (its iOS no-op, see sortable-list), so every touch already waits
for the page; the panel's adds no wait there.

The recogniser is pure (`core/swipe.ts`, `createSwipeTracker`) and
unit-tested.

## Pinch and pan

`createPanZoom(handlers)` turns a surface's pointer events into `onTap`,
`onPan*` and `onPinch*` (the fingers' distance ratio around their midpoint).
It says which gesture is happening; the view math stays the caller's. Lifted
from the image viewer, which now drives its zoom and pan through it. The
surface claims its touches (`touch-action: none`) and captures each pointer
on down. Not built yet: double-tap to zoom (the viewer's tap already closes
it, so a double-tap would delay every close) — add it here when a surface
wants it.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The touch gestures every app shares. Long-press is a contextmenu: one Core.Root installer turns a touch press held 450ms within an 8px slop into a `contextmenu` PointerEvent at the finger, so every onContextMenu handler opens its menu by touch with nothing to wire (Android's own long-press menu is deduplicated, a claimed press eats its release's click and holds off text selection until it lifts, text entry and pens keep the platform's long-press; claimPress(start) stands it down on a press a touch drag takes). A finger is input-mode's isFingerPointer: a touch, or a mouse while Touch mode forces touch, so a laptop long-presses, holds-to-drag and swipes with its mouse. Hold feedback: a ring at the finger fills toward the moment a hold takes and pulses with a haptic tick (navigator.vibrate; none on iOS) when a menu opens or a drag picks up; pickUpByTouch(start, node) — the drag sensor's pick-up: the tick, a brief pop of the item, and its long-press menu dispatched with the finger still down (isHeldPickUp(e) tells that contextmenu apart); moving past the slop closes every popup that opened for it (closeWhenHoldDrags(close), called by ui-kit's popup roots) and the drag goes on, letting go in place leaves the menu open. isFingerContextMenu(e): a contextmenu is a finger's long-press (ours, or Android's own), not a right-click. onFingerPress(el, onPress) — a custom gesture's finger presses (a touch, or a mouse acting as a finger), each to watch or own: an owned press's pointer events stop at el, its touch events are cancelled (no scroll, no click) and claimed from the long-press menu, and a mouse-finger's mouse events, click and dblclick are eaten, so no gesture hand-rolls either half. holdOwnerProps(owned) / isHoldOwned(target, draggable): an item whose hold is its own (a long-press that selects) marks itself, and the touch drag sensor stands down for a press on it — the innermost gesture wins. onOneFingerZoom(el, target) — one-finger zoom as on the phone map apps (tap, then press again and drag: down zooms in, up out, around the first tap; a released drag coasts and slows to a stop; a second tap without a drag is the target's doubleTap), for any camera that says its zoom in levels and moves (begin / zoomTo / settle / doubleTap) — the Google map and Isle's canvas share it. useSwipe(ref, { axis | edge, onMove, onSwipe, onCancel }) — a one-finger swipe by touch events (and by pointer events for a mouse acting as a finger) that holds the moves heading its way and locks onto its axis past the slop, letting a scroll across it go; `edge` makes it the edge swipe a stack goes Back with. Core: createSwipeTracker (pure swipe recognition: lock, commit past 30% or on a 0.4px/ms flick, reversed flick cancels), createPanZoom (tap / pan / two-finger pinch recognised from pointer events, lifted from the image viewer; the view math stays the caller's), and DRAG_ACTIVATION (mouse and pen 4px, touch 250ms hold) read by sortable-list's one drag-sensor set.
- Web:
  - Contributes: `Core.Root` → `LongPressMenuRoot`
  - Uses:
    - `primitives/css/motion.prefersReducedMotion`
    - `primitives/dom/input-mode.isFingerPointer`
    - `primitives/dom/input-mode.isPhysicalTouch`
    - `primitives/latest-ref.useLatestRef`
  - Exports (types):
    - `FingerPress`
    - `FingerPressHandlers`
    - `HoldOwnerProps`
    - `OneFingerZoomTarget`
    - `OwnedFingerPress`
    - `UseSwipeOptions`
    - `ZoomAnchor`
  - Exports (values):
    - `claimPress`
    - `closeWhenHoldDrags`
    - `holdOwnerProps`
    - `isFingerContextMenu`
    - `isHeldPickUp`
    - `isHoldOwned`
    - `onFingerPress`
    - `onOneFingerZoom`
    - `pickUpByTouch`
    - `touchMayPan`
    - `useSwipe`
- Cross-plugin:
  - Uses tokens: `ui/tokens/color-palette --primary`
  - Imported by:
    - `apps/isle/renderer`
    - `layouts/full-pane`
    - `map/google`
    - `map/world-atlas`
    - `primitives/css/ui-kit`
    - `primitives/diff-view/swipe-compare`
    - `primitives/dom/auto-scroll/reader-input`
    - `primitives/dom/overscroll-hint`
    - `primitives/multi-select`
    - `primitives/overlay/image-viewer`
    - `primitives/sortable-list`
- Core:
  - Exports (types):
    - `ClientPoint`
    - `PanZoom`
    - `PanZoomHandlers`
    - `PanZoomPointer`
    - `PressPhase`
    - `SwipeBox`
    - `SwipeDirection`
    - `SwipeEdge`
    - `SwipeEnd`
    - `SwipeMove`
    - `SwipeOptions`
    - `SwipePoint`
    - `SwipeRelease`
    - `SwipeTracker`
    - `Tap`
    - `WheelInput`
    - `ZoomSample`
  - Exports (values):
    - `COAST_LANDED`
    - `coastLeft`
    - `coastOffset`
    - `createPanZoom`
    - `createSwipeTracker`
    - `DRAG_ACTIVATION`
    - `dragZoomLevels`
    - `driftedPastSlop`
    - `isSecondTap`
    - `LONG_PRESS_MS`
    - `nativeMenuAction`
    - `PAN_THRESHOLD`
    - `PRESS_SLOP`
    - `releaseVelocity`
    - `SECOND_TAP_MS`
    - `SETTLE_PROJECTION_MS`
    - `settleIndex`
    - `SWIPE_COMMIT_FRACTION`
    - `SWIPE_COMMIT_VELOCITY`
    - `swipeAxisOf`
    - `TAP_MS`
    - `TAP_SLOP`
    - `touchActionAllows`
    - `wheelZoomFactor`

<!-- AUTOGENERATED:END -->
