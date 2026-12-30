# viewport-insets

What covers the edges of a phone's screen, as one concept: the **safe
areas** (the notch / Dynamic Island and rounded corners at the top and sides,
the home bar at the bottom) and the **on-screen keyboard**. The keyboard and
the home bar share the bottom edge, so they are one bottom inset.
Design: P5 of `research/2026-11-30-global-phone-primitives-fable.md` (B5) /
P6 of the Opus variant (T6).

## The variables

Declared in ui-kit's `app.css` (`:root`), which CSS cannot import from here;
ui-kit's `web/__tests__/viewport-inset-vars.test.ts` keeps the two in step (in
ui-kit, which depends on this plugin: its sheets read the insets — so nothing
here imports ui-kit).

| Variable | Is | For |
|---|---|---|
| `--safe-top` / `--safe-right` / `--safe-left` | the safe-area `env()` insets | something placed at that edge |
| `--safe-bottom` | the home bar | rarely: prefer the two below |
| `--keyboard-inset` | the keyboard's height, 0 while it is down | lifting a fixed element onto the keyboard |
| `--inset-bottom` | the larger of the home bar and the keyboard | a **fixed** element anchored to the viewport's bottom (toasts) |
| `--dock-bottom` | the home bar while the keyboard is down, 0 while it is up | a bar at the bottom **of the app frame** (`KeyboardDock`) |

The safe areas are non-zero only under `viewport-fit=cover` (web-core's
`index.html`); they never change, so they sit on `:root` and inherit.

**The keyboard-dependent three do not inherit.** They are registered
`@property … { inherits: false }` and read only on `#root` and on an element
wearing `VIEWPORT_INSETS_CLASS` (`reads-viewport-insets`). This plugin's
`Core.Root` (`KeyboardInsetVar`) overrides `--keyboard-inset` on exactly those
selectors through an adopted stylesheet. Never on `<html>`: an inherited
custom property changed there restyles every element of the page (300–450 ms
measured on an 18k-element page) each time the keyboard opens or closes
(`dom-access-safety/no-root-style-write`). So a fixed element that lays
itself out by them adds the class (`KeyboardDock` wears it; the toast stack
and ui-kit's bottom sheets add it). app.css gives `--keyboard-inset`
`0px` until the root mounts, and in a static render.

## The frame

`#root` (app.css) is padded by the safe areas at the top and sides and is
`calc(100% - var(--keyboard-inset))` tall. So:

- **In-flow content at the bottom of a column** (a composer under a
  transcript) sits above the keyboard with no code: the frame ends at the
  keyboard's top edge.
- **The bottom is not padded by the home bar**: a bar at the bottom keeps that
  room itself, so its own background reaches the screen's edge. Wrap it in
  `KeyboardDock`.
- **A box fixed to the viewport that IS the frame** — solo mode's full-window
  tab (`apps-core/surface`'s `viewport` frame), the phone's default — escapes
  `#root`'s box. It wears `VIEWPORT_FRAME_CLASS` (`.viewport-frame` in
  app.css): fixed, inset by the safe areas at the top and sides and by
  `--keyboard-inset` at the bottom, exactly as `#root` is padded and sized.
- **Fixed elements** (popups, overlays) are outside the frame: add
  `VIEWPORT_INSETS_CLASS` and anchor them with `--inset-bottom`, or lift a
  sheet by `--keyboard-inset` and end its body with a `KeyboardDock` so its
  background reaches the edge (ui-kit's `BottomSheet` and the sheet form of
  every popover, menu and dialog on a phone: they sit on `--keyboard-inset`
  and run a `--dock-bottom` border under the home bar).

## The keyboard

One `visualViewport` subscription (`resize` / `scroll`), opened by the first
reader. `keyboardInsetOf` (core):

- **Is a keyboard up?** In screen space: layout viewport height − visual
  height × scale ≥ `MIN_KEYBOARD_HEIGHT` (40px). So pinch zoom alone, and a
  rounding gap, are not a keyboard; an iPad's shortcut bar is.
- **How much does the frame give up?** What lies below the visible band:
  layout height − (`offsetTop` + visual height). iOS may pan the visual
  viewport down to the focused field; the frame then ends at the keyboard's
  top edge as the user sees it.

Per browser:

- **iOS Safari** keeps the layout viewport whole and shrinks the visual one:
  the inset is the keyboard, and `#root` shrinks by it.
- **Chrome Android** honours `interactive-widget=resizes-content` (our meta):
  the browser shrinks the layout viewport itself, the inset is 0, and
  `#root`'s `100%` already ends at the keyboard.

`useKeyboardInset()` is for the rare JS reader. It says "the frame must make
room", not "a keyboard is up": on Chrome Android it stays 0 while the
keyboard is up. phone-actions hides its button while it is > 0 (on Android
the button is kept on screen by its own viewport clamp instead).

## `KeyboardDock`

`<KeyboardDock placement="flow" | "float">` places a bar; its content and
background are the caller's.

- `flow` (default): the last block of a column — the conversation composer.
  Rigid, with `--dock-bottom` under it.
- `float`: fixed across the viewport's bottom on the keyboard's top edge — a
  toolbar not in any column (Pages' format toolbar, in its own task).

## What stands on, or floats over, the bottom edge

Two kinds of things cover the viewport's bottom edge without being an inset
of the screen, and what must clear them reads the largest reservation
without naming anyone. `useReserveBottom(kind, px)` reserves the bottom `px`
of the viewport (from its bottom edge, the home bar included) while mounted
(`0`: nothing); `useBottomReserve(scope)` reads the largest one. A page-wide
module store (a JS value, not a CSS variable: its readers position fixed
elements by it).

| `kind` | Is | Who |
|---|---|---|
| `surface` | a panel standing on the bottom edge, part of the page | ui-kit's `DetentSheet` at rest (when its box ends at the viewport's bottom), a non-modal `BottomSheet` while open |
| `control` | a control floating over the edge | the phone action button (`apps-core/phone-actions`), while it rests in the bottom half |

| `scope` | Clears | Who reads it |
|---|---|---|
| `surface` | the surfaces alone | a floating control: the ⋯ rests above a sheet's first row, or as its edge tab over a sheet at full |
| `all` | both | a stack anchored to the bottom: the toasts |

## Simulated keyboard

A laptop and headless Chromium have no on-screen keyboard. The **Simulated
keyboard** switch (developer view option, `plugins/view-option`;
`setKeyboardSimulation` / `useKeyboardSimulation`) stands in for one: while
it is on, the page is drawn as a phone's (input-mode's `readIsPhone`: a tab
in Mobile view) and a text field (input,
textarea, contenteditable) has focus, the inset is `SIMULATED_KEYBOARD_HEIGHT`
(336px, an iPhone's). It follows `focusin` / `focusout`: a focused field
removed from the page keeps it up until focus next moves, and a field inside a
shadow root or an iframe does not raise it. Per browser (a
page-wide `local` store, `s:viewport-insets.keyboard-simulation:`). `e2e/keyboard-dock.ts` drives it.

**Not verified on a real device** (only emulated): the real iOS / Android
keyboard heights and events, iOS panning the visual viewport to the focused
field (compensated by `offsetTop`, unchecked), and the notch / home bar
values. Checked on the real-device pass (B11).

**Not covered yet:** fixed layers outside `#root` (dialogs, side sheets, the
floating action bar) do not pad the notch in landscape; P7's overlay task.

## The lint

`viewport-insets/no-raw-viewport-inset` refuses `visualViewport` and the
safe-area `env()` names in strings outside this plugin. CSS files are not
linted; none outside app.css uses `env(safe-area-…)` (the media player's and
the privacy page's stylesheets read the variables).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Viewport insets as one concept: the safe areas (notch, rounded corners, home bar — the safe-area env() insets under viewport-fit=cover) and the on-screen keyboard (one visualViewport subscription, published as --keyboard-inset through an adopted stylesheet on #root and on elements wearing VIEWPORT_INSETS_CLASS, never on <html>), as CSS variables (--safe-top/right/bottom/left, --keyboard-inset, --inset-bottom, --dock-bottom; declared in ui-kit's app.css) so #root pads the safe areas and ends at the keyboard's top edge. KeyboardDock keeps a composer or toolbar just above the keyboard and clear of the home bar (in a column's flow, or floating); useKeyboardInset() for a JS reader. useReserveBottom(kind, px) / useBottomReserve(scope): a surface standing on the bottom edge (a bottom sheet) or a control floating over it (the phone action button) reserves what it covers; a floating control rests above the surfaces, and a bottom-anchored stack (the toasts) above both, without naming them. A simulated keyboard (useKeyboardSimulation / setKeyboardSimulation, per browser) stands in for one on a laptop or in headless tests. The viewport-insets/no-raw-viewport-inset lint sends visualViewport and the safe-area env() insets here.
- Web:
  - Contributes: `Core.Root` → `KeyboardInsetVar`
  - Uses:
    - `primitives/dom/input-mode.readIsPhone`
    - `primitives/dom/render-mode.useBrowserValue`
    - `primitives/dom/web-storage.defineStore`
  - Exports (types):
    - `BottomReserver`
    - `BottomReserveScope`
    - `KeyboardDockProps`
  - Exports (values):
    - `KeyboardDock`
    - `setKeyboardSimulation`
    - `useBottomReserve`
    - `useKeyboardInset`
    - `useKeyboardSimulation`
    - `useReserveBottom`
    - `VIEWPORT_FRAME_CLASS`
    - `VIEWPORT_INSETS_CLASS`
- Cross-plugin:
  - Imported by:
    - `apps-core/phone-actions`
    - `apps-core/surface`
    - `apps/website/pages/privacy`
    - `conversations/conversation-view`
    - `primitives/css/ui-kit`
    - `primitives/data-view`
    - `primitives/dom/auto-scroll`
    - `primitives/dom/viewport-insets/view-option`
    - `primitives/multi-select`
    - `shell/toast`
- Exemptions:
  - Exempts itself from: `viewport-insets/no-raw-viewport-inset` — `web/internal/keyboard-inset.ts` (sanctioned)
  - Exempted by: `primitives/dom/viewport-insets` (0 debt)
- Core:
  - Exports (values):
    - `KEYBOARD_INSET_VAR`
    - `keyboardInsetOf`
    - `keyboardInsetRule`
    - `MIN_KEYBOARD_HEIGHT`
    - `SIMULATED_KEYBOARD_HEIGHT`
    - `VIEWPORT_FRAME_CLASS`
    - `VIEWPORT_INSETS_CLASS`
- Test helpers:
  - Core: `@plugins/primitives/plugins/dom/plugins/viewport-insets/core/testing`
    - `VIEWPORT_INSET_VARS` — Every variable the insets publish, for the app.css agreement test.
- Sub-plugins:
  - **`view-option`** — Simulated keyboard in the action bar's view-options popover (developer-only): while on, focusing a text field takes a phone keyboard's height off the bottom of the page, as the real one would — to…

<!-- AUTOGENERATED:END -->
