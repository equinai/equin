# input-mode

A phone raises two questions. This plugin answers each one once, so feature
code never writes a media query.

| Question | Answer | Read with | Style with |
|---|---|---|---|
| **How is the user pointing?** | `touch`: a finger. The primary pointer is coarse and cannot hover (`TOUCH_QUERY`), or Touch mode forces it | `useIsTouch()` | `touch:` |
| **Is the page drawn as a phone's?** | `phone`: a real phone's window — narrower than 768px, where Tailwind's `md:` starts, on a device with no mouse (`PHONE_QUERY`) — or this tab's **Mobile view** | `useIsPhone()` | `phone:` |

The two are independent. A tablet is touch and not phone. A touch laptop is
neither: its primary pointer, the trackpad, hovers.

**A desktop window narrowed by hand stays a desktop's.** On a device with a
mouse the phone layout is never a side effect of the window's width (the ⋯
phone button appearing on a desktop read as a bug): it is Mobile view, chosen.

- **`touch`** is for what a finger changes: target sizes, controls a mouse
  reveals on hover, drag activation, keyboard hints.
- **`phone`** is for frame-level choices only: the phone action button, one
  pane at a time, the sidebar as a drawer. A component sizing *itself* reads
  its own box: a container query, or `element-size`'s `useElementSize`.
- **Prefer the variant to the hook.** `touch:` and `phone:` need no React and
  cannot be wrong in the first frame.
- In a static render (HTML for robots) both hooks answer `false`.

## Mobile view

A per-tab switch (`useMobileView()` / `setMobileView(on)`; a page-wide
`web-storage` store in `sessionStorage`, so a reload keeps it and every other
tab stays desktop) that draws this tab as a phone's at any window width, and
touch under Touch mode Auto. `InputModeAttributes` (a `Core.Root`) stamps it on
`<html>` as `data-mobile-view` (`on` / `off`, present once the page booted),
which the `phone:` variant reads, so it always agrees with `useIsPhone()`.

Two switches set it:

- **The view-options popover** (developer, `plugins/view-option`): the mode
  only. A page cannot resize its own window.
- **The browser extension's popup** (`companions/browser-extension/plugins/mobile-view`):
  sizes the window so the page is the Phone device size, then sets the mode;
  off puts the window back. It reaches the page through `MOBILE_VIEW_EVENT`
  (`equin:mobile-view`, a `CustomEvent` on `window` with `detail` `"on"` /
  `"off"`), dispatched by a script in the page — the page's own store stays
  the one owner — and reads the state off the attribute.

`readIsPhone()` is `useIsPhone()` read once, for event-listener code (the
simulated keyboard).

The variants are declared in ui-kit's `app.css`, next to `dark:` and `rail:`.
CSS cannot import the queries, so they are written out there.
`ui-kit/web/__tests__/input-mode-variants.test.ts` fails if the two differ.

## Page view: the moment, recorded

`readPageView()` (web, not a hook) reads how this page is drawn right now as
data, `PageView` (core, a zod schema): `phone` (`useIsPhone()`), `mobileView`,
`touch` (`useIsTouch()`), `mouse` (`useHasMouse()`) and the viewport's
`width` / `height`. `describePageView(view)` (core) puts it in a few words — "a
real phone (viewport 390×844)", "a desktop browser in Mobile view (viewport
390×844)", "a tablet (…)", "a desktop browser (…)". A filed task
records it with its page (`tasks/task-draft-form`'s `FiledPage`) so its agent
knows whether the user was on a phone.

## Has a mouse

`useHasMouse()` (`MOUSE_QUERY`: the primary pointer is fine and hovers)
answers whether the device is driven by a mouse or a trackpad — a device
fact, blind to the window's width and to Touch mode (which changes what the
app draws, never what the browser reports). A phone's primary pointer stays
the finger with a stylus or a paired mouse, so it answers false there.
A laptop testing the phone layout (a tab in Mobile view, Touch mode On) still has one; a real phone has none. It keeps
desktop tools on such a laptop: the global action bar's floating dot (Wish,
the element picker) is drawn beside the phone action button whenever it is
true.

## Installed window

`useIsInstalledWindow()` (`INSTALLED_WINDOW_QUERY`: `display-mode`
standalone or fullscreen) answers whether the page runs as an installed app,
in its own window with no browser chrome. Such a window has no browser Back
button and no browser edge swipe, so the page must offer them itself:
`full-pane`'s stack turns its edge swipe on only there.

## Touch sizes

What `touch` changes in sizes is not written per component:

- **Token heights**: the density group's control and row heights carry a
  `touch` value the theme engine paints over every theme (`touchRule` here
  spells the condition for CSS written as text).
- **Hit area**: on touch every `control-*` / `control-icon-*` element and every
  element marked `hit-area` (ui-kit app.css) takes a 44px tap (`--hit-min`)
  through an invisible `::after`, its look unchanged. The slider grows its
  input instead (only the input takes the touch).
- **Text fields**: text inside an `input`, `textarea`, `select` or
  contenteditable is at least 16px on touch (`--text-floor`, read by every
  role utility), or iOS zooms the page on focus.

## Touch mode

Auto / On / Off, per browser (a page-wide `web-storage` store in
`localStorage`, so every window of the browser shares it). It is a
developer-only row in the action bar's view options (`plugins/view-option`).

- **Auto** (no entry): the device decides. A tab in Mobile view is touch: it
  stands in for a phone. (A `phone` entry, Phone-sized — written before
  Mobile view — reads as Auto.)
- **On**: draws every window as for a finger on a laptop, to test the touch
  layout without a phone.
- **Off**: draws the app as for a mouse on a touch device (Mobile view
  included). Nothing hovers
  there, so a control revealed only on hover stays hidden: Off is for
  checking the mouse layout, not for using the app.

`useTouchMode()` / `setTouchMode(mode)` read and write it. What a window forces
is one function, `forcedTouchMode({ mode, mobileView })` (core):
`useIsTouch()`, the stamp and `isFingerPointer` all derive from it.
`InputModeAttributes` (a `Core.Root`) stamps it on `<html>` as `data-touch-mode`
(`on` / `off`, or absent when the media query decides). `touch:` reads that
attribute, so it always agrees with `useIsTouch()`.

**A mouse acts as a finger while touch is forced.** `isFingerPointer(pointerType)`
answers, at the press, whether it counts as a finger's: a touch, or a mouse
while this window forces touch. The gestures read it (`gestures`'s long-press,
swipe, and `sortable-list`'s drag sensors), so a mouse long-presses, holds to
drag and swipes in Touch mode.

**Every `pointerType` reader says which question it asks.** `isFingerPointer`
is how the app answers a finger (no hover intent, hold to drag, a tap that
reveals); `isPhysicalTouch(pointerType)` is a real touchscreen only — for what
the browser itself does with a touch and never with a mouse (touch events,
`touch-action` panning, implicit capture, no mouse moves while it slides).
The lint rule `input-mode/no-raw-pointer-type` refuses comparing a
`pointerType` to `"touch"` or `"mouse"` anywhere else: the raw comparison
answers the second question and was nearly always meant as the first (the
map's one-finger zoom ignored a mouse in desktop Mobile view). A gesture that
takes a press over uses gestures' `onFingerPress`.

**Otherwise Touch mode changes what the app draws, not the browser.** The mouse
still hovers and clicks, and Tailwind's own `hover:` still fires. So:

## `hover:` and touch (finding for the hover-reveal task)

Checked against the installed Tailwind (4.3.5, `dist/lib.js`): `hover:`
compiles to `&:hover { @media (hover: hover) { … } }`. `group-hover:` and
`peer-hover:` are wrapped in the same `@media (hover: hover)`.

- **On a real phone** (`hover: none`) no `hover:` rule ever applies, sticky or
  not. A control shown only by `hover:` / `group-hover:` can be reached by
  keyboard focus alone.
- **Under Touch mode On on a laptop** (`hover: hover`), `hover:` still applies.
  So a touch path must be written with `touch:` (shown at rest on touch). It
  must never rely on `hover:` going quiet: that path would pass on a phone and
  look wrong under Touch mode, or the other way round.

The reveal primitives carry it (P4): `hover-reveal`'s targets are shown at
rest on touch, `RowActions` opens by its row's long-press (nothing at rest), tooltips and hover
cards open by long-press, `Kbd` and menu shortcuts are hidden, and
`hover-reveal-safety/no-hover-only-reveal` refuses a hand-written reveal with
no `touch:` path.

## The lint

`input-mode/no-raw-input-query` rejects any string or template that holds a
pointer / hover media feature (`(pointer:`, `(hover:`, `any-*`) or a
viewport-size one (`(max-width:`, `(width <` …), Tailwind arbitrary variants
included. Other media features (reduced motion, colour scheme, display mode)
and container queries are left alone. A page whose own stylesheet picks breakpoints (the public website's
scenes) exempts itself in its `exempt/index.ts`.

Not covered: Tailwind breakpoint variants (`md:`, `max-md:`) and `@media` in
plugin CSS. These are layout breakpoints, mostly on the website.

## Not here

Safe-area insets, `viewport-fit=cover` and the on-screen keyboard:
[`viewport-insets`](../viewport-insets/CLAUDE.md).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: How the user points and how much room the window has, each answered once: useIsTouch() (a finger — coarse pointer, no hover — or Touch mode forcing it: On, or Auto in Mobile view), isFingerPointer(pointerType) (a touch, or a mouse while Touch mode forces touch: gestures read it at the press, so a laptop long-presses, holds-to-drag and swipes with the mouse), isPhysicalTouch(pointerType) (a real touchscreen only — for what the browser itself does with a touch: touch events, touch-action panning, implicit capture), useIsPhone() (the page drawn as a phone's: a real phone's window — under 768px with no mouse — or this tab's Mobile view; a desktop window narrowed by hand stays a desktop's), useMobileView() / setMobileView(on) (this tab's Mobile view, per tab in sessionStorage, stamped on <html> as data-mobile-view and settable from outside the page's code by the equin:mobile-view event — the browser extension's switch, which also sizes the window), useHasMouse() (the device's primary pointer is a mouse or trackpad — fine and hovering — whatever the width and Touch mode: a laptop in Mobile view has one, a real phone none), useIsInstalledWindow() (an installed app's own window: no browser Back, no browser edge swipe), with the matching Tailwind variants touch: and phone: in ui-kit's app.css. Touch mode (Auto / On / Off, per browser: useTouchMode / setTouchMode) is stamped on <html> as data-touch-mode so the touch: variant follows it. The input-mode/no-raw-input-query lint rule sends every pointer / hover / viewport-width media query here, and input-mode/no-raw-pointer-type every `pointerType === "touch"` / `"mouse"` comparison.
- Web:
  - Contributes: `Core.Root` → `InputModeAttributes`
  - Uses:
    - `primitives/dom/render-mode.useBrowserValue`
    - `primitives/dom/render-mode.useMediaQuery`
    - `primitives/dom/web-storage.defineStore`
  - Exports (values):
    - `isFingerPointer`
    - `isPhysicalTouch`
    - `readIsPhone`
    - `readPageView`
    - `setMobileView`
    - `setTouchMode`
    - `useHasMouse`
    - `useIsInstalledWindow`
    - `useIsPhone`
    - `useIsTouch`
    - `useMobileView`
    - `useTouchMode`
- Cross-plugin:
  - Imported by: 38 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives` ×13
    - `apps` ×8
    - `map` ×3
    - `tasks` ×3
    - `apps-core` ×2
    - `layouts` ×2
    - `shell` ×2
    - `hints`
    - `media/player`
    - `page/formatting/link`
    - `ui/theme-engine`
    - `wish`
- Exemptions:
  - Exempts itself from:
    - `input-mode/no-raw-input-query` — `core/input-mode.ts` (sanctioned)
    - `input-mode/no-raw-pointer-type` — `web/internal/input-mode.ts` (sanctioned)
  - Exempted by:
    - `apps/website/pages/plugin-system` (0 debt)
    - `primitives/dom/input-mode` (0 debt)
- Core:
  - Exports (types):
    - `PageView`
    - `TouchMode`
  - Exports (values):
    - `describePageView`
    - `forcedTouchMode`
    - `INSTALLED_WINDOW_QUERY`
    - `MOBILE_VIEW_ATTRIBUTE`
    - `MOBILE_VIEW_EVENT`
    - `MOUSE_QUERY`
    - `PageViewSchema`
    - `PHONE_QUERY`
    - `PHONE_WIDTH`
    - `resolveTouch`
    - `TOUCH_MODE_ATTRIBUTE`
    - `TOUCH_MODES`
    - `TOUCH_QUERY`
    - `touchRule`
- Sub-plugins:
  - **`view-option`** — Mobile view and Touch mode in the action bar's view-options popover (developer-only). Mobile view: a switch drawing this tab as a phone's (the phone layout, and touch under Touch mode Auto) at any…

<!-- AUTOGENERATED:END -->
