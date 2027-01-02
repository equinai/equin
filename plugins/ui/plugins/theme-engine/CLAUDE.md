# theme-engine

A **theme** is a named set of token values (colors, type, spacing, shape,
shadows, fonts) across the token groups in `plugins/ui/plugins/tokens`. This
plugin decides which theme each part of the screen shows, and paints it.

## One theme per scope

A scope is the desktop or one app. Each scope stores ONE choice: which theme
paints it (`themeSelectionConfig`). The desktop's choice is the base document;
an app's is its own `config/ui/theme-engine/@app/<id>/theme.jsonc`. The base
document also holds the GLOBAL `colorMode`; an app's light/dark is its own
(below), and a `colorMode` in an app's theme document is never read.

## Light/dark: one scheme per region

Every app wears its OWN scheme, on its own boundary — whichever app is
focused, in every surface mode. A **scheme carrier** is an element stamped
`data-color-scheme="light|dark"` (ui-kit core's `theme-scope.ts`):

- `<html>` carries the desktop's — the global setting, never an app's;
- every app's `<Theme name="app:<id>">` boundary (tab containers, a pane's
  `PaneBox`) carries its app's effective scheme;
- every fixed theme's boundary carries the fixed theme's `scheme`;
- a popup is re-stamped with the scheme of the region it opened from (the
  portal forward), a `<ColorSchemeRegion scheme>` forces one (the image viewer).

An element wears its NEAREST carrier's scheme, self included: `color-scheme`
by inheritance; the token blocks' dark halves and Tailwind's `dark:` variant
inside `@scope ([data-color-scheme="dark"]) to ([data-color-scheme="light"])`
(ui-kit core's `DARK_SCHEME_SCOPE`: a dark carrier is the scope root, a light one
its limit — at any nesting depth, with no negated selector). Every carrier also re-declares
the desktop's base tokens in its scheme (`ROOT_SCHEME_SELECTORS`), so an app
without a theme of its own wears the desktop's theme in its own scheme. Because
no focus or surface-mode change alters any region's scheme, neither restyles
anything for light/dark: only the canvas (below) follows the focused app.

`ColorSchemePublisher` (a root host of every scope) publishes each scope's
scheme into theme-boundary's store — which the boundaries read and stamp — and,
on the page, puts the desktop's on `<html>`. What a scope wears is
`effectiveColorMode` (`core/config.ts`), the one resolution both runtimes call:

1. the user's per-app override, `appColorModeConfig` (`color-mode`, its own
   descriptor so a scheme never forks the app's theme) at `app:<id>` —
   `default` (the base document's value) means "no override";
2. else the app's declared default, `defineApp({ colorMode })`
   (`global` | `system` | `light` | `dark`, omitted = `global`);
3. `global` = the base document's `colorMode` (dark by default).

**An app that draws one scheme** declares `defineApp({ colorMode: { only:
"dark" } })` (Mail, Deploy: their themes have no light palette and spell the
dark one with `both(…)`). It wears that scheme over everything above and over
the forced flag and a customizer preview below: a light stamp would only mix
native controls drawn light with dark tokens. The controls offer it no choice
(`ColorModeSetting.app.only`; `useColorModeSetting().setColorMode` is
`null`), and a stored override is ignored, not erased. A `light` / `dark`
default is different: the user may switch it, so the app's theme must carry
both palettes.

`system` follows `prefers-color-scheme` live.

**A page opened with `?color-scheme=light|dark`** (`primitives/dom/document-scheme`)
wears that scheme in the desktop and every app, over all three steps above —
for that page only, no setting written — except a single-scheme app's; the publisher, the canvas and the
first-frame `<html>` script all read it, and `embedUrl` carries it into the
page's frames. It is how a capture checks a scheme the user has not picked
(`e2e-harness`'s `appColorScheme`). Fixed themes and single-scheme apps keep
their own scheme; otherwise a mounted customizer preview still wins for its
scope. (The customizer edits a single-scheme app's tokens for both schemes at
once and offers no light / dark token picker.)

Readers: `useColorMode()` — the
scheme of the REGION a component renders in (theme-boundary's
`useColorScheme`), for prop-themed widgets (sonner, charts, code highlighting);
`useColorModeSetting` — the setting the light/dark controls show and write: the
focused full-surface app's (its override), else the global one, with what it
resolves to now; a state, `{ known: false }` until the surface says which app
fills it, so no control shows or writes the desktop's setting meanwhile;
`useColorModeSettingFor(appId)` (a named app — the customizer). Other writers:
`useSetAppColorMode(appId)`, `useSetGlobalColorMode`. The customizer previews a
mode with `usePreviewColorScheme(appId, mode)` — the scope wears it while
mounted, the setting untouched. The controls are `ui/theme-toggle`'s
(quick-theme switches, the customizer's Color mode section). Plain CSS that
differs by scheme uses `light-dark()`, which resolves against the nearest
`color-scheme`; there is no `.dark` class anywhere.

An app without its own document shows the desktop's theme, whole. Nothing is
stored per token group, so an app cannot own part of a look and inherit the
rest. "Customize for <App>" in the customizer gives an app its own document; a
committed `theme.jsonc` does it in git (the website's: `{ "theme": "equin" }`).

## Where themes come from

- **Code themes**: `defineTheme(…)`, contributed through `ThemeEngine.Theme`.
  Default (the schema defaults, plus its own dark `primaryText`) is contributed
  by `tokens/color-palette`, so its fragment is typed; the website contributes `equin`.
- **Theme sources** (`ThemeEngine.ThemeSource`; theme-engine names none):
  - `resident`: themes that can be painted now. `saved-themes` is the only one:
    tweakcn imports and custom themes, hydrated before the first paint.
  - `browse`: a catalog (tweakcn's community themes). An entry becomes a theme
    once its adopt (`useAdopt()`, bound to the subtree's transport) saves it
    into a resident source.

Each source's hook (`useThemes` / `useEntries`) returns a `ResourceResult`
(`useLive` over the source's live value), so a failed read is its own
state, never a forever-loading or empty list.

`useThemes()` = code themes + every resident source, pending while any resident
source loads. A resident source whose read FAILED never holds it pending — the
app would blank: its last-known themes (`stale`) still count, and it is listed
in `failures`, which the gallery renders with Retry. A selection absent while a
source failed paints Default without being reported `missing` (whether it
exists is unknown). The gallery's browse listings follow the same rule. A code theme's id is a bare word and a stored one's is
`<source>:<key>`, so they cannot collide; a duplicate id throws.

## How a theme resolves (`core/resolve-theme.ts`)

Every registered group starts at its schema defaults (`darkDefault` in dark
mode). The theme's `extends` chain is then applied from the root down, so the
theme's own values win; an empty value never blanks an inherited one. The color
adjustment is the nearest one set along the chain. A group the chain never
mentions keeps its schema defaults — never another scope's choice — so a
partial theme is safe. A cycle or a missing `extends` target throws; the write
path refuses both, so a throw is a bug.

The theme's contrast floors are then enforced (below).

## Contrast floors: a colour drawn on a surface reads in every scheme

A colour that sits ON a surface (text, a chart's mark) cannot share one value
across schemes and stay readable, and a `var()` of a fill (`primaryText:
var(--primary)`, the button colour) reads on whatever surface the theme
paints, or not. So a token may declare `contrastFloor: { role }`
(`defineTokenGroup`): `text` 4.5:1 or `mark` 3:1 (WCAG 2; a data mark, a
chart's series). It names no surface: a token that IS one says so
(`surface`, in any group), and every floor is measured on all of them that its
role is drawn on (`SURFACE_FLOORS`):

| `surface` | what is drawn on it | text | mark |
|---|---|---|---|
| `panel` | anything, charts included (page, card, popover) | 4.5 | 3 |
| `well` | words, never a chart (`muted`: a code chip; the sidebar) | 4.5 | not measured |
| `highlight` | a hovered or selected row's fill, over a surface its words already read on | 3 | not measured |

**A new fill that colours are drawn bare on declares its `surface`**; nothing
catches one left out. A translucent one is read over `--background`. A well or
highlight the theme's own `--foreground` is lost on (under 3:1) is skipped: it
carries an ink of its own (Chord's gold hover, the light sidebar default under
a dark-only theme's unused light scheme). Panels are never skipped.

Two trade-offs: accent text on a selected row, which stays on screen, is held
to 3:1 like a hovered one; and a chart's series is not measured on a highlight,
where a small one can sit (the spend bar in a hovered row).

`resolveTheme` enforces it on the merged values, per scheme
(`applyContrastFloors`; the colour arithmetic is `core/color.ts`, so the
server's first frame and the browser agree):

- **A value the theme did not set** (the schema default, or a `var()` of a
  token the theme did set) that misses: the group's unset floored tokens first
  take the schema's set for the OTHER scheme when that one misses on fewer —
  a theme painting dark surfaces in its light scheme wears the dark ramp, all
  of it, rather than its light steps squeezed together. What still misses is
  moved in lightness, hue kept, by the least amount that reads on all its
  surfaces, written as `oklch(…)`; where no lightness reads on all of them,
  on the page, then on each surface that can join (panels, wells, highlights:
  once one is left out, no lesser kind is served). A value that already reads
  is painted as written (`var(--primary)` stays a `var()`).
- **A value the theme set itself** is kept as written; under its floor it is
  a miss. A theme whose accent text is only its `primary` made readable sets
  no `primaryText`: the derived value is the nearest one that reads.
- Misses are `belowFloor` on the resolution: set below, unreachable, or
  unmeasurable (`currentColor`; a translucent surface whose page is itself
  unreadable is not measured at all). For a CODE theme they
  fail the `theme-engine:contrast-floors` check, which resolves every
  contributed theme and fixed theme over every contributed token group; a
  theme kept under its floor for now is a `debt` exemption in its plugin's
  `exempt/index.ts`. A stored theme's are the user's choice.

**A literal colour declares its dark value.** A field whose `default` is a
literal colour needs a `darkDefault` (the same value written again when it
truly is the same: a scrim, ink on a photo) or a `contrastFloor` (which
derives the dark value from the default): a type error for the literal
spellings (`#…`, `oklch(…`, `rgb…`, …), a throw in `defineTokenGroup` for any
other colour `parseColor` reads. `transparent` and a `var()` / mix of tokens
are already per scheme.

Not covered: a tint of a colour under its own words (a `primary` Badge's
15% wash) is not a surface; only a pair of tokens with `over` is measured on
one (`pressedMarked`). A sub-theme's values are painted as written (no resolution, no
surfaces), and a theme's color adjustment is applied after the floors.

**A code theme carries its groups.** The groups a scope paints and resolves
over are its registered ones (`ThemeEngine.TokenGroup`) plus every group a
contributed theme, sub-theme or fixed theme names (`paintedTokenGroups`, read
by the painters through `usePaintedTokenGroups`): a code fragment is built by
its group's `fragment()`, so the group's definition (`defineTokenGroup`, which
records it) evaluated with the theme. A code theme naming an unregistered group
therefore has no spelling — when the group's plugin failed to load, the page
still paints it, and the load failure is reported on its own. Only a stored
theme can name a group no code defines; that is what `unregistered-group`
reports.

## Touch floors: what a finger needs is a minimum over every theme

A token may declare `touchMin` beside `default` / `darkDefault`
(`defineTokenGroup`): its least value while the page is touch (input-mode's
`touch` — a finger, or Touch mode on). Every painted block that declares the
token re-declares it `!important` under that condition as
`max(<the block's value>, <touchMin>)` (`touchRule`, input-mode core; a
CSS-wide keyword value such as `initial` paints the floor alone), so it holds
over the selected theme, an app's, a sub-theme and a fixed theme alike: a
preset or a saved theme cannot opt a phone out, and a theme that is already
larger keeps its size. A scope that leaves the token out inherits its parent's
raised value. The density group uses it for its control and row heights
(32–44px controls, 44px rows); a token without one keeps its theme value on
touch. Nothing changes for a mouse.

Before 2026-12-01 it was the touch value outright, which shrank what a theme
had set larger: equin.ai's 72px header (`chromePaneH`) drew 44px on phones.

## Editing makes a copy

Code themes and tweakcn imports are read-only. The first edit a scope makes on
one of them creates "<name> copy" (a custom theme that `extends` it) and selects
it for that scope; later edits change the copy. Every editor goes through
saved-themes' `useEditTheme`.

## A missing theme is never silent

A scope whose selected theme does not exist paints Default, files a
`missing-theme` report (`themeResolutionReportSink`), and the theme picker says
so. Only a hand-edited file gets there: deleting a theme first moves every scope
selecting it to Default. Stored values the resolver drops (a retired group or
token) are reported the same way.

## Sub-themes: a region that wears a few values on top

A **sub-theme** (`defineSubTheme`, contributed through `ThemeEngine.SubTheme`)
is a handful of token values one region of the screen wears over whatever
theme surrounds it. The website is the case: the app's theme (`equin`) is its
palette and font at standard UI sizes, and every page wears the
`equin-document` sub-theme, which only sets the page's type scale, spacing and
radius.

```tsx
<Theme name={subThemeScope(equinDocumentTheme)} surface="canvas">…</Theme>
```

It is also how ONE instance of a token-driven primitive looks different without
retheming its app or overriding a className: Home's New app screen wraps its
single `ComposerField` in `newAppPromptTheme` (`apps/home/new-app`), which sets
only `radiusCard`, `padComposerText`, `padComposerActions` and the `composer`
fill (`var(--card)`, so it still follows Home's palette); every other card and
composer in Home keeps the standard box.

Declaring it is not enough — it must also be contributed through
`ThemeEngine.SubTheme`, or the region carries its scope attribute but nothing
is painted for it. The `theme-engine:sub-themes-contributed` check fails on a
`defineSubTheme` no contribution registers.

It differs from a theme in three ways:

- **Silence means "the surrounding theme", not "the schema default".**
  `SubThemeStyles` paints each fragment as a block holding ONLY the tokens it
  names, on `[data-theme-scope="sub:<id>"]`; everything else reaches the region
  by plain CSS inheritance. So a sizes-only sub-theme keeps the app's colours,
  even after the app's theme is switched. Its values are painted as written —
  the surrounding color adjustment does not apply to them.
- **What derives from a token it names follows it.** A derived default
  (`chromePaneCardPadStart: var(--chrome-pad-x)`) is computed where it is declared
  and inherited computed, so re-valuing only the base would not reach it. The
  block therefore also re-declares every token of the same group whose default
  reads a named one, transitively (`subThemeBlockValues`). Inside the region,
  that token is its default over the sub-theme's value, even where the
  surrounding theme gave it a value of its own. To keep a different value, the
  sub-theme names it. Derivations that cross groups are not followed.
- **It is never selected.** No scope picks it, the theme picker never lists it;
  a region opts in by wrapping itself in `<Theme>`.
- **Popups leave it.** The boundary forwards its token as region-only
  (`PortalForwardProvider regionOnly`, see ui-kit): a popover, menu, dialog or
  tooltip opened from inside wears the surrounding theme, while content that is
  portaled but still part of the region (an adaptive bar's items) keeps it.

Each fragment must name the same tokens in light and dark (`both(…)` does it):
the light block also matches in dark mode, so a light-only token would leak.
Sub-themes are painted for as long as they are contributed, not when a region
mounts — in the browser's first commit (they are code, never pending), so a
region never repaints. The server's first-frame head does not carry them.

## Fixed themes: a region that always wears one whole theme

A **fixed theme** (`defineFixedTheme`, contributed through
`ThemeEngine.FixedTheme`) is a whole theme one region always wears, whatever
its scope selects. The app chrome is the case (`apps-core/chrome-theme`): the
rail, tab bar, action bar and toasts stay graphite while the focused app —
and its theme — changes underneath them.

```tsx
<Theme name={fixedThemeScope(chromeTheme)} surface="chrome">…</Theme>
```

- **Resolved like a theme, worn like a sub-theme.** It resolves over every
  group's schema defaults, so nothing from the surrounding app's theme leaks in;
  but no scope selects it and the picker never lists it.
- **One scheme in both modes.** `scheme: "dark"` paints the dark half of the
  resolution under both the light and the dark selector — the frame does not
  flip with the light/dark switch. Tailwind `dark:` variants inside still follow
  the global class (per-scope color mode is deferred).
- **Popups keep it** — the forward is not region-only: a menu opened from the
  chrome is more of the chrome.
- Painted for as long as it is contributed and never pending, so the browser
  paints it in its first commit; the server's first-frame head does not carry it.

## Painting

**`:root` wears ONE stable theme — the desktop's — and never follows
navigation or the surface mode.** A change of inherited custom properties at
the root restyles the whole document (~18k elements, ~670 inherited custom
properties each: 350–480 ms per change in Chromium), which is what switching
the surface between the desktop and full screen used to pay when `:root` was
re-rooted on the focused full-surface app. Only an edit of the desktop's theme
rewrites `:root`.

- `ThemeInjector` paints the desktop's theme on `:root` and every scheme
  carrier, light and dark halves (`ROOT_SCHEME_SELECTORS`, zero specificity, so
  an app's own blocks on the same element win).
- `AppScopeThemes` paints a `[data-theme-scope="app:<id>"]` block for EVERY app
  with its own theme document — focused or not, visible or not, in every
  surface mode. Every tab container is a `<Theme name="app:<id>"
  surface="canvas">` (`apps-core/surface`), which also forwards the scope to
  popups portaled out of it, so an app looks the same docked, solo or in a
  desktop window, and a focus or mode change writes no token block. An app
  without its own document wears the desktop's base blocks, re-declared on its
  boundary in its own scheme.
- Each group's `<style>` element (painted by the browser; the server's
  first-frame copy carries neither) is stamped with the theme painting it and
  the group's tokens that theme's `extends` chain names (`THEME_ID_ATTR`,
  `THEME_SET_TOKENS_ATTR`, from `resolveTheme`'s `setTokens`): empty means the
  group paints its schema defaults. A published DOM contract — the prototype
  compare reads it to flag a token group a view draws with that its app's
  theme never set.
- `SubThemeStyles` paints one sparse `[data-theme-scope="sub:<id>"]` block per
  sub-theme fragment, `FixedThemeStyles` a complete
  `[data-theme-scope="fixed:<id>"]` block per fixed theme.
- **The document canvas** (`DocumentCanvas`, `CANVAS_STYLE_ID`) is `<body>`'s
  background, in the focused full-surface app's `--background` and scheme (the
  desktop's when no single app fills the surface; the scheme is baked into the
  block, `system` as a `prefers-color-scheme` query, since `<html>` carries the
  desktop's) — what shows before the app mounts,
  so a page load never flashes the desktop's canvas under a themed app. One
  non-inherited property on one element, so following the focused app restyles
  `<body>` alone. It is held (adopting the server's element, writing nothing)
  until the surface has registered its placements (`useRootThemeScopeState` →
  `{ known: false }`).

So what sits outside every app boundary — `<body>`, a Core.Root overlay
portaled with no forwarded scope — wears the desktop's theme. A surface that
should wear an app's theme is inside that app's `<Theme>` boundary, or opened
from inside it (the portal forward).

Nothing is injected while a resident source loads, so the CSS the server
painted into the HTML stays up (`:root`, the canvas and the opened app's
scope — see below). A painted element is adopted by id and only
removed when its painter unmounts — never as part of a content update.

### Inside a plugin scope

The four painters are root hosts of every scope (`scope: "each"`, web-sdk's
`RootScope`): each `<PluginScope>` (the demo) mounts its own, reading the
scope's token groups, apps, sub/fixed themes and config. Every theme-scope
token stamped inside a scope is qualified by the scope's id
(`qualifyThemeScope`: `<scope>/app:sonata`), by `<Theme>` and the portal
forward alike, so a block the page paints never matches there and the scope's
never matches the page. Inside a scope the painters never touch `:root` or
`<html>`'s scheme: `ThemeInjector` paints the scope's base theme on its root
boundary (`PLUGIN_SCOPE_ROOT_THEME`, drawn by `DemoScope`), complete over
every group the scope registers, and `AppScopeThemes` paints a complete block
for EVERY scope app (its own theme, else the base) — a popup portaled out of
the scope's DOM re-stamps only its app's token. The scope's own
`ColorSchemePublisher` publishes the scope's schemes (its root boundary wears
the scope's global setting).

Picking a theme is `theme-gallery`'s job.

## The first frame is painted by the server

Every block above is rendered by ONE set of functions in `core/paint.ts`, which
`ThemeInjector` and the server both call. The server (`server/internal/`)
renders, per app path, the few elements a page needs before the browser's
painter runs (below) and hands
them to `shell/document-head`, which writes them where the gateway splices them
into `index.html` — so the first frame is themed with no browser storage, and
the browser adopts the elements by id. What the server reads:

- token groups and code themes: the facts of this plugin's two web lists in
  the list catalog (`webListFacts`, server-core; written at build by
  `framework/list-catalog`, `list-catalog-in-sync`) — the server cannot see
  web slots;
- the apps' base paths from `declaredApps` (`apps-core/server`, the facts of
  `Apps.App` in the same catalog);
- stored themes from the server `ThemeEngine.Source` contribution (saved-themes);
- the selections, the global `colorMode` and each app's override from config,
  resolved with each app's declared default (`declaredApps`) by
  `effectiveColorMode`.

It re-renders on any config-dir change and on each source's change signal.

**The head carries what the page shows before the browser's painter runs, and
what stays up while it is held — not every block the browser paints.** Before
React's first commit the body is empty, so only the canvas is on screen. In
that first commit `ThemeInjector` and its siblings paint every block, in
insertion effects (before any layout or paint), from inputs the boot snapshot
hydrated (selections, saved themes — `boot-and-keep`) or from code (sub-themes,
fixed themes). So an entry holds:

- `:root` in the desktop's theme (every entry);
- the canvas, in the theme and scheme of the app a page load opens there;
- that app's own scoped blocks when it has a theme document — what it wears if
  its theme is still pending at the first commit (a resident theme source not
  hydrated while the selections are: the painter then leaves the served CSS
  up; another visible app wears `:root` until the source arrives). A boot
  snapshot that failed whole leaves app membership unknown, so no app block is
  claimed and the prune drops them. The `""` entry holds the themed
  surface-mode apps' (the desktop's);
- the script putting the desktop's scheme on `<html>` (`system` as a
  `matchMedia` test).

Every other app's blocks, and the sub-themes' and fixed themes', are the
browser's alone (the head once carried them all: ~850 KB of CSS on every page
load). A tab app gets an entry at its base path when it has its own theme
document OR its effective scheme is not the global one; every other path is
the `""` entry.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Paints each scope's selected theme: the token-group, theme and theme-source slots, the theme selection config, the injector that resolves one theme per scope into CSS variables, and light/dark per region: every app wears its own effective color mode (the app's declared default from defineApp, the user's per-app override, else the global setting) on its own boundary, published for theme-boundary to stamp (ColorSchemePublisher), each fixed theme its own scheme, and <html> the desktop's — so a focus or surface-mode change flips no scheme. The light/dark controls read and write the focused full-surface app's setting through useColorModeSetting (a state: not known until the surface says which app fills it); useColorMode is the scheme of the region a component renders in. :root always wears the desktop's theme; each app's theme is painted on its own scope. Registers the theme selection and per-app color-mode configs, and paints the first frame: renders the page's first-frame theme CSS (:root, the canvas and the opened app's scope) into the SPA shell's head (DocumentHead.Fragment) from the generated theme declarations, the ThemeEngine.Source themes, the selections and each app's effective light/dark (its declared default and the user's override), re-rendered when any of them changes.
- Web:
  - Slots:
    - `ThemeEngine.VariantGroup`
    - `ThemeEngine.TokenGroup`
    - `ThemeEngine.Theme`
    - `ThemeEngine.SubTheme`
    - `ThemeEngine.FixedTheme`
    - `ThemeEngine.ThemeSource`
  - Slot contributors: 74 contributors — full list in [REFERENCE.md](./REFERENCE.md)
    - `ThemeEngine.TokenGroup` ×24
    - `ThemeEngine.Theme` ×19
    - `ThemeEngine.SubTheme` ×18
    - `ThemeEngine.VariantGroup` ×6
    - `ThemeEngine.FixedTheme` ×5
    - `ThemeEngine.ThemeSource` ×2
  - Contributes:
    - `Core.Root` → `ColorSchemePublisher`
    - `Core.Root` → `ThemeInjector`
    - `Core.Root` → `AppScopeThemes`
    - `Core.Root` → `SubThemeStyles`
    - `Core.Root` → `FixedThemeStyles`
    - `Core.Root` → `ThemeSelectionsCollector`
    - `ConfigV2.WebRegister` "color-mode"
    - `ConfigV2.WebRegister` "theme"
    - `DynamicEnum.Options` "Theme"
  - Uses:
    - `apps-core.useApps`
    - `apps-core/theme-scope.RootThemeScopeState`
    - `apps-core/theme-scope.useRootThemeScopeState`
    - `config_v2.ConfigV2`
    - `config_v2.useConfig`
    - `config_v2.useConfigResult`
    - `config_v2.useScopeMembership`
    - `config_v2.useSetConfig`
    - `fields/dynamic-enum/config.DynamicEnum`
    - `network/live/live-state.foldResource`
    - `primitives/css/theme-boundary.useColorScheme`
    - `primitives/css/theme-boundary.usePublishColorScheme`
    - `primitives/dom/document-scheme.documentColorScheme`
    - `primitives/dom/render-mode.useMediaQuery`
    - `primitives/dom/web-storage.defineStore`
    - `primitives/slot-render.defineRenderSlot`
  - Exports (types):
    - `ColorMode`
    - `ColorModeSetting`
    - `ConfiguredColorMode`
    - `ResolvedThemeState`
    - `RootColorModeSetting`
    - `ThemeResolutionFault`
    - `ThemeSelection`
    - `ThemeSelectionsState`
    - `ThemeSourceContribution`
    - `ThemeSourceEntry`
    - `ThemeSourceFailure`
    - `ThemesState`
    - `TokenGroupContribution`
    - `VariantGroupContribution`
  - Exports (values):
    - `ScopedAppTheme`
    - `ThemeEngine`
    - `themeResolutionReportSink`
    - `ThemeScope`
    - `ThemeScopeProvider`
    - `useColorMode`
    - `useColorModeSetting`
    - `useColorModeSettingFor`
    - `usePreviewColorScheme`
    - `useResolvedTheme`
    - `useSetAppColorMode`
    - `useSetGlobalColorMode`
    - `useThemes`
    - `useThemeScopeId`
    - `useThemeSelections`
    - `whenNoScopeSelects`
- Server:
  - Contributes:
    - `ConfigV2.Register` "color-mode"
    - `ConfigV2.Register` "theme"
    - `DocumentHead.Fragment` "theme-engine"
  - Uses:
    - `apps-core.declaredApps`
    - `config_v2.ConfigV2`
    - `config_v2.getConfig`
    - `config_v2.getConfigScopeIds`
    - `config_v2.onConfigDirChange`
    - `shell/document-head.DocumentHead`
    - `shell/document-head.HeadFragments`
  - Exports (types): `ServerThemeSource`
  - Exports (values): `ThemeEngine`
- Core:
  - Uses:
    - `config_v2.defineConfig`
    - `fields/dynamic-enum/config.dynamicEnumField`
    - `fields/enum/config.enumField`
    - `packages/list-bound.wholeList`
    - `packages/list-bound.wholeRecord`
    - `primitives/css/ui-kit.appThemeScope`
    - `primitives/css/ui-kit.ROOT_SCHEME_SELECTORS`
    - `primitives/css/ui-kit.SchemeSelectors`
    - `primitives/css/ui-kit.subThemeScope`
    - `primitives/css/ui-kit.themeScopeSelectors`
    - `primitives/dom/input-mode.touchRule`
    - `primitives/pane.APP_COLOR_MODES`
    - `primitives/pane.AppDeclaredColorMode`
    - `ui/theme-engine/token-var-name.tokenVarName`
  - Exports (types):
    - `AppColorModeOverride`
    - `ColorAdjustment`
    - `ConfiguredColorMode`
    - `ContrastFloor`
    - `ContrastMiss`
    - `FixedTheme`
    - `GroupValues`
    - `ResolvedTheme`
    - `SkippedThemeValue`
    - `SubTheme`
    - `SurfaceUse`
    - `Theme`
    - `ThemeId`
    - `ThemePaintSelection`
    - `ThemePaintSources`
    - `ThemeResolution`
    - `ThemeSource`
    - `TokenGroupContribution`
    - `TokenGroupDescriptor`
    - `TokenGroupField`
    - `TokenGroupFragment`
    - `TokenGroupSchema`
    - `TokenGroupSpec`
    - `TokenValues`
    - `TokenVarOf`
  - Exports (values):
    - `appColorModeConfig`
    - `applyContrastFloors`
    - `assertUniqueFixedThemes`
    - `both`
    - `CANVAS_STYLE_ID`
    - `ColorAdjustmentSchema`
    - `CONTRAST_FLOOR_RATIO`
    - `DEFAULT_THEME_ID`
    - `defineFixedTheme`
    - `defineSubTheme`
    - `defineTheme`
    - `defineTokenGroup`
    - `effectiveColorMode`
    - `extendFixedTheme`
    - `fixedThemeGroupValues`
    - `isBuiltInThemeId`
    - `mergeGroupValues`
    - `NEUTRAL_COLOR_ADJUSTMENT`
    - `paintedTokenGroups`
    - `paintThemeStyles`
    - `parseAppColorModeOverride`
    - `parseConfiguredColorMode`
    - `renderCanvasBlock`
    - `renderSubThemeBlock`
    - `renderThemeGroupBlock`
    - `resolveFixedTheme`
    - `resolveTheme`
    - `subThemeBlocks`
    - `subThemeBlockValues`
    - `THEME_ID_ATTR`
    - `THEME_SET_TOKENS_ATTR`
    - `THEME_STYLE_ID_PREFIXES`
    - `themePainter`
    - `themeSelectionConfig`
    - `themeStyleId`
    - `TokenGroupFragmentSchema`
    - `TokenGroupFragmentsSchema`
    - `tokenGroupMatchesSearch`
    - `transformValues`
- Cross-plugin:
  - Imported by: 100 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `ui` ×59
    - `apps` ×32
    - `apps-core` ×2
    - `companions/panel`
    - `conversations/conversation-view/op-status`
    - `hints`
    - `map`
    - `media/player`
    - `primitives/data-view`
    - `reports/theme-resolution`
- Exemptions:
  - Exempts itself from: `check-thread-safety/no-blocking-check-work` — `check/index.ts` (debt)
- Test helpers:
  - Core: `@plugins/ui/plugins/theme-engine/core/testing`
    - `deltaEOk` — How far apart two colours look: Euclidean distance in Oklab (ΔE OK; ~0.02 is a just-noticeable step).
    - `parseColor` — Parse a CSS colour value; `undefined` when it is not a colour this module reads.
    - Types: `Rgba`
- Sub-plugins:
  - **`quick-theme`** — Quick-switch theme popover on the global action bar: contributed quick sections (the theme picker, the light/dark switch), every component variant picker, and a hand-off to the full customizer pane…
  - **`saved-themes`** [exempt] — Saved themes (tweakcn imports and custom themes) as a resident theme source read live (saved-themes.list, hydrated before first paint), plus useEditTheme — the one place theme edits land, copying a…
  - **`theme-customizer`** — Extensible theme customization pane: per-app theme toggle, component variant pickers, search, and contributed sections, plus the token-group editor kit (useTokenGroupEditor, TokenRows, FillFromMenu)…
  - **`theme-gallery`** [exempt] [1 sub-plugin] — The Theme DataView: every selectable theme plus every catalog's unsaved entries, with My themes / Community / Curated views. Picking one selects it for the current scope (saving a catalog entry…
  - **`token-var-name`** — The CSS custom property a token-group schema key paints (tokenVarName: `--` + its kebab case). A leaf with no imports, so the static token-group reader (token-usage, run by the cross-refs facet)…

<!-- AUTOGENERATED:END -->
