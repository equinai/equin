# shortcuts

## Who gets a key

One window `keydown` listener (`ShortcutManager`) dispatches every registered
shortcut. Before matching, it yields the key to whoever already owns it:

- **An element that handled it** — an event already `defaultPrevented` (a tree
  or list walking its rows with the arrows, a row activated by Space) fires no
  shortcut. The window listener runs after React's root-delegated handlers, so
  their `preventDefault` is visible.
- **A text field / control acting on it natively** (`targetClaimsKey`) — plain
  keys only; modifier combos still fire, and a shortcut may opt in with
  `enableInInputs`.
- **Another surface** — a shortcut registered with `useSurfaceShortcuts` is
  eligible only while its surface is the focused one.

- **Another region** — a shortcut registered with a `region` (its root
  element, `ShortcutRegion`) belongs to one part of its surface, for a key
  several instances of one component bind there (two lists' j / k, two
  Submit bars' ⌘↵). Among the regioned shortcuts matching a keystroke, the
  one whose root holds focus (the key's target — or the last-pressed element
  when the target is a container around it: the body after a click on
  unfocusable text, a page block's caret host) fires; else, for a region
  declaring `pointer`, the one under the pointer; else the one regioned
  shortcut alone on its key. A region nested in another holding the key wins
  over it. Two left, or none, fire nothing — a key is never handed to a
  region by guess, so a ⌘↵ declaring focus only never sends another panel's
  drafts (`internal/region.ts`). The region is decided before `when` runs:
  the owner's `when` saying no (an empty Submit) fires nothing, never its
  twin elsewhere.
  The same place is handed to every `when` (`(event, place)`) and, with the
  event, to `handler` (`{ event, place }`, absent when a command list runs it):
  select-scope's Ctrl/Cmd+A selects in the scope around it, so a scope
  needs no focus.

- **Precedence** — among the eligible shortcuts matching one keystroke, the
  highest `precedence` fires alone. A shortcut that must yield to every other
  binding of its key takes a negative one: a maximized demo's Esc to restore
  (`usePageShortcuts`, page-wide, precedence -1) fires only when nothing inside
  the demo wants Esc — no field, no open menu or dialog (Radix layers
  `preventDefault` the Esc they close on), no inner Esc shortcut (exit full
  screen, leave the desktop overview, end a tour).

Not every `keydown` is a `KeyboardEvent`: Chrome's autofill and password
managers dispatch plain `Event`s named `keydown`, with no `key` (the DOM
typings say otherwise). The listener takes an `Event` and narrows with
`instanceof KeyboardEvent`; such an event names no key, so no shortcut fires.

A raw key listener that bypasses the registry (allowed only with a lint
exemption, e.g. Sonata's hold-to-scrub seek) must apply the same three rules.

## Registering from a component

`useSurfaceShortcuts` / `usePageShortcuts` register by what the shortcuts ARE
(id, keys, label, group, precedence, `enableInInputs`, whether a `when` is
given) — never by the array's identity — and call `handler` / `when` from the
latest render (`internal/use-registered-shortcuts.ts`). So an array rebuilt
on every render needs no memo: a surface re-rendering per frame used to
re-register per frame, each one a `ShortcutManager` commit (the demo's Places
during a window resize, 41/s).

## Space = play / pause

Every player binds Space through `usePlayPauseShortcut(toggle)` — never its own
`"space"` descriptor — so all players agree on when the key is theirs: on top
of the three rules, it yields to a native `<video>`/`<audio>`'s own controls,
but not to a button merely left focused (the link that opened the player).

## Paste = the surface's, not the focused element's

A paste event starts at the focused element. After a navigation unmounts it
(opening a folder replaces the row that had focus), that is the body, which no
element-level `onPaste` hears. So ⌘V is not a shortcut either: only the paste
event carries the system clipboard's files. `useSurfacePaste({ region, when,
handler })` registers one with the manager's window `paste` listener, under
the same rules as a key: a text field (input, textarea, contenteditable) keeps
its own paste, an element that `preventDefault`ed owns it, the focused surface
only, then the region holding focus (or the pressed element), else under the
pointer (`pointer: true`), else — only while the focus is nowhere (the body) —
the one region alone on the surface. Focus placed elsewhere (a transcript
beside a file listing) gives the paste to nobody. Files' listing is the
reference (`apps/file-explorer/browser`).

## The focused surface, and surface signals

Exactly one surface is focused per page (`setFocusedSurfaceId`, written by the
tab sets). It is page-global — the keydown dispatch reads it with
`getFocusedSurfaceId()` — so it can be a surface inside a `<PluginScope>` (the
demo's embedded app) while page chrome renders.

What a surface says about itself for global chrome to read ("the task this
conversation is about", for Wish) is a **surface signal**, never a module map
keyed by surface id:

```ts
const relateTask = defineSurfaceSignal<string>("tasks.relate-task");
useSurfaceSignal(relateTask, taskId);    // in the surface; null publishes nothing
useFocusedSurfaceSignal(relateTask);     // in chrome: the focused surface's value, or null
```

Both hooks read the plugin scope from where they render (`usePluginScopeId()`):
a value published inside a scope reaches only a reader in the same scope, so
page chrome never picks up an id that lives behind the demo's host and resolves
it through the page's transport. Neither takes a scope, and the focused surface
has no other reactive read. Design: `research/2026-11-05-global-ambient-signals-scoped.md`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Central keyboard shortcut registry. Plugins contribute shortcuts via defineShortcut(); a single keydown listener dispatches to the active handler. Owns the page's focused surface and the paste that reaches it (useSurfacePaste: ⌘V on a surface wherever on it the focus is, a text field keeping its own), and surface signals keyed by it (defineSurfaceSignal: a surface publishes a value, global chrome reads the focused surface's, another part of the same surface its own — only when both render in the same plugin scope).
- Load-bearing: yes
- Web:
  - Slots: `Shortcuts.Shortcut`
  - Slot contributors:
    - `Shortcuts.Shortcut` ← `apps.desktop.launcher`
    - `Shortcuts.Shortcut` ← `apps.desktop.switcher`
    - `Shortcuts.Shortcut` ← `apps.desktop.windows`
    - `Shortcuts.Shortcut` ← `hints`
    - `Shortcuts.Shortcut` ← `primitives.select-scope`
  - Contributes: `Core.Root` → `ShortcutManager`
  - Uses:
    - `primitives/latest-ref.useLatestRef`
    - `primitives/scope/surface-id.useSurfaceTabId`
  - Exports (types):
    - `Keystroke`
    - `ShortcutDescriptor`
    - `ShortcutRegion`
    - `SurfacePaste`
    - `SurfacePasteEvent`
    - `SurfaceSignal`
  - Exports (values):
    - `defineShortcut`
    - `defineSurfaceSignal`
    - `formatShortcutLabel`
    - `getFocusedSurfaceId`
    - `isModHeld`
    - `setFocusedSurfaceId`
    - `Shortcuts`
    - `targetClaimsKey`
    - `useFocusedSurfaceSignal`
    - `useOwnSurfaceSignal`
    - `usePageShortcuts`
    - `usePlayPauseShortcut`
    - `useSurfacePaste`
    - `useSurfaceShortcuts`
    - `useSurfaceSignal`
- Cross-plugin:
  - Imported by: 46 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `apps` ×21
    - `primitives` ×14
    - `tasks` ×4
    - `apps-core` ×2
    - `companions/browser-extension`
    - `hints`
    - `layouts/miller`
    - `media/player`
    - `search/find-in-surface`
- Exemptions:
  - Exempts itself from:
    - `shortcuts/no-window-key-listener` — `web/internal/shortcut-manager.tsx` (sanctioned)
    - `react-compiler:no-silent-skips` — `web/internal/use-registered-shortcuts.ts` (debt)
  - Exempted by: `primitives/shortcuts` (0 debt)
- Test helpers:
  - Web: `@plugins/primitives/plugins/shortcuts/web/testing`
    - `WithShortcuts` — The shortcut registry, live, around `children`: the one window keydown listener that dispatches every `useSurfaceShortcuts` / `usePlayPauseShortcut` registration.

<!-- AUTOGENERATED:END -->
