# Pane

Rationale (why each rule is so, rejected alternatives): [DESIGN.md](DESIGN.md) — read before changing or removing a rule.

One pane = one URL segment + one component.

- The runtime source of truth is the **route store**
  (`currentRoute: PaneSlot[]`), not the URL: the URL is derived, and the route
  is persisted in `history.state`.
- The route is layout-agnostic — a layout renderer (Miller, Full-pane) maps it
  to an arrangement.
- Each pane is self-contained: it gets `options` / a `hint` from its opener and
  self-fetches its data.

Core design: `research/2026-04-23-global-unified-pane-manager-v2.md`.

## Define a pane

```ts
// web/panes.tsx — each route sits immediately above the pane it names
const tasksRootRoute = defineRoute({ id: "tasks-root", segment: "tasks" });

const taskDetailRoute = defineRoute({
  id: "task-detail",
  segment: "t/:taskId",
  parent: tasksRootRoute,
});

export const taskDetailPane = Pane.define({
  route: taskDetailRoute,
  app: agentManagerApp, // mandatory — see "A pane's home app"
  component: TaskDetail,
  // required: the route's own segment has a `:param`
  useResolve: useResolveTask,
});
```

- **Register it**: `Pane.define` is a pure factory (`.useParams()`, `.link()`,
  `.useToggle()`, `.Actions`, …). A pane routes only once a
  `Pane.Register({ pane })` is in the plugin's `contributions` — unregistered
  compiles fine and never matches.
- **Where routes live**: same file by default.
  - Move one to `core/` only when something outside `web/` must build the link
    (a server `linkTo`, another plugin naming it as `parent`); that forces
    every ancestor route into `core/` too.
  - Never `export const xRoute = defineRoute(…)` in an `index.ts` (barrel
    purity).
- **`parent`** puts the ancestor's segment in the URL, types params as the
  **chained** set, and is the from-scratch ancestry.
  - It does NOT constrain where the pane can appear.
  - It is NOT a runtime dependency: a pane reads its own params, never its
    ancestor column's. A pane whose params only make sense relative to the
    column left of it (a path relative to a folder) breaks as soon as the
    columns are reordered or it stands alone — give it its whole address.
  - A pane with no real ancestor gets a parentless route — an invented parent
    adds a URL segment and a Miller column.
- **`segment`**: own URL fragment, no leading slash.
  - `:param`, `:rest*`, optional `:param?`; `""` = no segment of its own.
  - A bare leading `:param` throws (add a static prefix).
  - Uniqueness: no two segments may match one URL (`segmentCollision`,
    enforced by the `pane:segments-unique` check and at registration). Param
    names don't disambiguate, and a wildcard `p/:rest*` collides with every
    segment that fits under `p/` (`at/:url*` vs `at/:dir`).
  - A URL is matched against every app's panes, but a chain headed by the
    app its base path names wins over one headed by another app's pane
    (`parseUrl(path, basePath)`) — so another app's pane only heads a URL its
    own app cannot parse (a stale link, then moved to that app by the tabs).
- **Optional `:param?`** must be the segment's last part (throws otherwise).
  - It addresses a VIEW of the entity (tab, stage): `proto/:name/:stage?`.
  - The parser takes the longer match, falls back to the shorter — but a next
    URL part belonging to a not-yet-loaded pane reads as the optional value.
  - Change it with `pane.useSetParams()`, not a `swap`.
- **Keyed params `;name`** (after the positional parts:
  `song/:songId/:bar?;lens;zoom`) — the unbounded form, for several views of
  one entity.
  - Optional keys, written as matrix params on the pane's LAST URL part
    (`/song/abc/12;lens=notation`), in declaration order, only when supplied.
  - Matrix, not `?query`, so each key is scoped to its pane in a multi-pane
    URL.
  - Undeclared keys are dropped; a pane with no keyed params reads a raw `;` as
    text.
  - They don't change collision shape and don't count as "paramful" for
    `useResolve`.
  - An app's index pane may declare them with no positional part
    (`segment: ";page"`) — see "The index pane carries them" below.
- **Surface view keys `;view.<surface>`** — every pane carries them undeclared
  (`surfaceViewKey(surface)`, core; grammar `[A-Za-z0-9._-]+`): which view of
  one surface (e.g. a DataView, keyed by its id) is on screen.
  - Example: `/tasks;view.tasks-list=open`. Written after declared keys,
    sorted.
  - `defineRoute` throws on a declared `;view` or `:view`.
  - They are NOT typed params: `useParams()`, `useResolve`,
    `MatchEntry.params` / `fullParams` never carry them (the entry's `views`
    does); opens never supply them; `RouteDef.path` never writes them;
    `useSetParams` preserves them.
  - Only `fillSegment(…, { ownSlot: true })` writes them.
  - A pane with no keyed params strips only a trailing run of
    `;view.<surface>=…` (and a retired bare `;view=…`).
- **The index pane carries them on the base path** — surface view keys and
  its own declared keyed params: `segment: ";page"` (no positional part) gives
  `/places;page=x`, `/sonata;view.sonata.library=all`. It is not a slot, so its
  keyed params live beside the route in the store (`getIndexParams()`):
  - parsed off a leading `;…` (`parseUrl` → `index`, every identifier and view
    key — the parse knows no base path; the index match keeps only the
    declared names, so `useParams()` is `{ page?: string }`);
  - written declared names first (declaration order), then views, sorted;
  - saved in `history.state` and the persisted tab as `index`;
  - carried by `navigate()` / boot;
  - dropped by a navigation that doesn't pass them
    (`setRoute(route, replace, index)`).

  Link: `route.link(app, { page })` → `/places;page=x` (`{}` → `/places/`).
  Change: `pane.useSetParams()({ page })` — a history push; the route and the
  mounted pane untouched (no remount; views kept). Open:
  `openPane(indexPane, { page }, { mode: "root" })` lands on the bare root with
  them (`clearRoute({ index })`) — any root open of an index pane does; other
  modes throw for one with keyed params.

  Only an `appIndex` pane may have a keyed-only segment (`Pane.define`
  throws), and such a route cannot have child routes (`defineRoute` throws: as
  a mid-route ancestor its keys would have no part to ride).
- **`useResolve`** is required exactly when the route's own segment has a
  `:param`, forbidden otherwise; opt out with `useResolve: false`.
  - It is a hook (`Hook<…>` brand, `primitives/hook-value`) returning a
    `ResolveResult`: `pending` / `error` (optional `retry`) / `missing` /
    `found`.
  - Over a live read use `resolveFrom(result, isFound)`, over a row read
    (`useLive(c, { id })`) `resolveRow(row)`.
    The body then reads the same row with live/web's `rowOrStale(row)`
    (`undefined` = loading: the guard has answered absence).
  - The guard paints Loading / error with Retry / Not Found; once `found` it
    stays mounted through later `pending`/`error` (only `missing` unmounts).
  - Never answer `found` or `pending` for a failed read.
- **`width`** — the Miller column's own width (px, default 400); the last column
  also grows to fill the row's spare room (never below it).

### `usePaneViewParam` — the view on screen, in the URL

`usePaneViewParam(surface)` → `{ value, set }` for the enclosing pane's
`;view.<surface>` (index pane included), or `null` outside a pane / where no
address can hold it.

- `indexPane.useIndexViewParam(surface)` — the same binding for an app's
  INDEX pane, read and written from anywhere in its surface (an app sidebar
  listing the views the index pane draws: data-view's `DataViewViews`). A
  tsc error on any other pane (`NotAnIndexPane`): only the index pane's
  address rides the base path, whatever the route holds.
- `set` **replaces** the history entry (a view switch is not a navigation).
- `set(undefined)` removes the key.
- DataView binds it automatically (data-view CLAUDE.md, "Addressable views").
- `usePaneViews()` → `{ values, set(views, history?), href(views) }` is the
  several-surfaces form: one history write for several keys, and the URL
  such a write would produce (a link, a new tab).
- **The embed tail.** One surface is reserved for an embedded app's place
  (`EMBED_PLACE_SURFACE` `embed`, bound by `apps-core/app-embed`). On the
  route's last instance (its last slot, or the landing pane with none) it is
  spelled as the URL's tail — `<the page's URL>/at/<location parts>`
  (`splitEmbedTail`), each part encoded — instead of a `;view.…` pair;
  anywhere else (or on a last segment ending open), plainly. A tail part
  holding a raw `;` is the embedded app's own spelling, typed or pasted
  (`/at/sonata/song/x;lens=notation`), read as it stands — not decoded, so an
  encoded `/` in a value stays in it; a part that is no valid
  percent-encoding is no tail. `parseUrl` tries the
  plain chain first and reads a tail only when that fails, so a route with a
  real `at` segment keeps matching. `embedTailPath(location)` spells one for
  a script addressing an embed from outside.

## Read params

`pane.useParams()` is **own-only** — only this pane's `segment` params. A pane
reads only its own params: never another column's, whatever stands to its
left. Everything it is about is in its own address (a satellite carries its
conversation, a preview its whole path); what the column to its left already
says is shortened in the URL only — see "Implied params".

## Implied params

Some own params are what the column to the LEFT already says: a satellite is
usually about the conversation beside it, a preview usually in the folder
beside it. The slot still holds the whole value — `history.state`, persisted
tabs and `useParams()` see it complete, so the pane keeps meaning the same
thing when reordered, shown alone or put beside a second instance of its
"parent" — and only the URL omits or shortens it:

```ts
const summaryPane = Pane.define({
  route: defineRoute({ id: "conv-summary", segment: "summary;conv" }),
  …,
  implied: { conv: impliedBy(conversationRoute, sameAs("convId")) },
});
// [conv A, summary{conv:A}] → /c/A/summary
// [conv B, summary{conv:A}] → /c/B/summary;conv=A
// [summary{conv:A}]         → /summary;conv=A

const previewPane = Pane.define({
  route: defineRoute({ id: "preview", segment: "preview/:path" }),
  …,
  implied: { path: impliedBy(folderRoute, relativeTo("dir", paths)) },
});
// [folder ~/p, preview ~/p/README.md] → /browse/~%2Fp/preview/README.md
// [folder ~/p, preview /etc/hosts]    → …/preview/%2Fetc%2Fhosts (whole)
```

- **One symmetric rule.** `impliedBy(fromRoute, codec, { optional? })`: the
  nearest column of `fromRoute`'s pane to the left implies the param. The
  writer (`buildRouteUrl`) spells it with `codec.shorten(value, fromParams)`
  (`undefined` omits it), whole when no such column stands to the left; the
  reader (`parseUrl`) fills it with `codec.expand(written, fromParams)` from
  the same column. A candidate whose required implied param cannot be
  determined (no `;conv` and no conversation to its left; a relative path with
  no folder) does not match, and the parser backtracks.
- **The writer asserts the round trip**: every URL it writes checks
  `expand(spelled) === value`, and throws naming the pane, the param and the
  values when not — a codec cannot write a URL that reads back as something
  else. So an absent optional param beside a column that would imply one
  (`sameAs`) has no spelling, and throws.
- **Codecs** (`@plugins/primitives/plugins/pane/web`, domain-free):
  - `sameAs(fromParam)` — omitted when equal to the from-column's param, filled
    from it when absent. It omits, so only on a keyed `;name` or optional
    `:name?` (`Pane.define` throws on a required positional one).
  - `relativeTo(fromParam, { within, join, isWhole })` — relative when the
    value is inside the from-column's (`within(value, base)` → the relative
    spelling, or `undefined`), whole otherwise. A whole spelling is recognised
    by itself (`isWhole` — for paths: starts with `/`, is `~`, starts with
    `~/`), so the URL needs no marker. Never omits.
  - Any `ImpliedCodec` (`fromParams`, `omits`, `shorten`, `expand`).
- **Typing**: an implied KEYED param is required in the pane's params
  (`useParams()`, every open, `paneColumn`) unless `{ optional: true }` — a
  satellite always says what it is about. tsc checks the codec's from-param
  against `fromRoute`'s own segment; the registry sync checks it again
  (skipped while the from pane is not registered yet).
- `RouteDef.path` / `pane.link()` fill segments without position, so they
  write implied params whole — longer, still read back the same.

## Query the route from outside a pane

The match belongs to the **surface**: `PaneSurfaceProvider` resolves it once,
so sidebar, toolbar and body read the same match.

- `pane.useRouteEntry()` (first or `null`) / `pane.useRouteEntries()`
  (multi-instance panes) → `{ instanceId, params, fullParams }`; pass
  `instanceId` to `pane.close()`. Don't reach into `_internal` /
  `usePaneMatch()`.
- `pane.useOpenedHere()` — **which instance did I open?** (first entry for this
  pane after the caller's own pane).
  - Use it for opener toggles; "last entry" heuristics are wrong.
  - `useRouteEntries()` only when the question is about the whole chain.
- A pane never reads another column's params to learn what it is about: that
  is its own param (an implied one when position usually says it — "Implied
  params"). Reading the column to its left broke it the moment it was
  reordered, alone, or beside a second instance of that pane.
- **Outside every surface** (global chrome: `Core.Root` action bar,
  `Apps.TabBarActions`, their popovers) the route-read hooks **throw** — `null`
  is only the in-surface "not in the route". Use `useTabs()` / `navigate()`
  from `@plugins/apps-core/plugins/tabs/web` there.
- Exceptions legal everywhere:
  - `useOpenPane` (below);
  - `useOpenedHere()`, which returns `null` outside a surface (nothing opened
    there is "here"), so reusable opener widgets work in popovers too.

## Non-URL state: `options` and `hint`

Exactly two kinds, decided by: **does the value have a canonical server-side
owner?**

|                    | `options`                                 | `hint`                  |
| ------------------ | ----------------------------------------- | ----------------------- |
| Canonical owner    | none — the pane owns it                   | a live-state resource   |
| Absence means      | the declared default                      | wait for canonical      |
| Persisted          | yes (`history.state`, tabs, pane-restore) | **never**               |
| Read as            | `useOptions()` → **total** `Options`      | `useHint()` → `Hint<T>` |
| Safe to write back | UI config; nothing writes it              | **never**               |

A value already in the URL (incl. ancestor params) is read from the route, not
either.

**`options`** — declare the defaults (= the deep-link value); callers pass a
partial override.

- `useOptions()` is total (nothing to `??`).
- A pane with no `options` rejects them at the call site.

```ts
Pane.define({
  route: fileRoute,
  app,
  component: FileBody,
  options: { compact: false },
  useResolve: useResolveFile,
});

openPane(filePane, { path }, { mode: "push", options: { compact: true } });
```

**`hint`** — optimistic pre-paint of server-owned state.

- Absent on every rebuilt route (deep link, reload, back/forward), possibly
  stale.
- `Hint` holds no data: `pick(key, canonical)` is the only accessor and
  requires the canonical value.

```ts
Pane.define({
  …,
  hint: type<{ title: string }>(),
  title: { useText: useSongTitle },
});

openPane(
  sonataPlayerPane,
  { songId },
  { mode: "root", hint: { title: song.title } },
);

function useSongTitle(params, hint) {
  // …
  return hint.pick("title", canonical); // canonical wins
}
```

- `lint/no-hint-fabrication` bans `pick(…) ?? "Untitled"` and
  `pick("title", undefined)`; `?? null` or `?? <Placeholder>…</…>` are fine.
- If an option's default would be a lie about server state
  (`options: { title: "Untitled" }`), it is a hint, not an option.

Why: `research/2026-07-10-global-pane-input-hint-vs-options.md`.

## Navigate

No `pane.open()`, and no module-level `openPane`: one form, **`useOpenPane()`**,
taking the **full ancestor + own** params — caller-aware, all modes. **Legal
everywhere**: resolves, at click time, the surface's store, else the focused
store of the tab set it renders in (`TabSetStoreContext`, provided by an
embedded tab set — a dialog raised inside an `AppEmbed` opens in the embed),
else the page's **focused tab's** store.

Code outside React that opens a pane is handed the bound opener by the
component that owns it (Sonata's `SourceContext.openSong`), as with
`openDialog`. A free open could only reach the page's tab set: inside the
website's live demo it opened the demo's pane in the page around it, whose
`navigate()` has no such app (report-1795037821-n9tglr).

Also on `PaneObject`:

- `link(app, params)` (URL, no navigation), `useToggle(params, opts)`.
- `close(instanceId)` (to parent), `unwrap` (remove, keep children), `promote`
  (make root), `back()` / `forward()`, hook forms `useClose()` /
  `usePromote()`.
- `useSetParams()` rewrites THIS instance's own params in place (no remount;
  keeps collapse/options/right-hand panes) — pass the whole own set; for
  `:param?` / `;name` view switches. A different entity is a `swap` (fresh
  instance).

**A control that opens a pane spreads `openPane.link(pane, params, opts)`**,
not an `onClick` (`link-gesture/no-click-navigate` enforces; also
`openPane.to(…)`):

```tsx
<Button {...openPane.link(traceDetailPane, { id }, { mode: "push" })}>
  Open trace
</Button>
```

- Plain click opens; ⌘/Ctrl/middle-click opens the URL plain click *would*
  produce in a new browser tab.
- **⌥/Alt-click keeps the others** — the `Gesture` link-gesture reads off the
  click and passes to `LinkTarget.open(gesture)` (required, so no wrapper can
  drop it):
  - an open, whatever its mode, INSERTS the target right after the caller
    (after the last pane with no caller) — `A | B | C | D` opened from B gives
    `A | B | E | C | D`; falls back to the mode's own open when the kept prefix
    cannot host the address;
  - a close (the × button, a toggle closing its pane) removes only that pane
    — `A | B | D` for C — plus any pane right of it chained through it.
  - `pane.useToggle()`'s `toggle` is a `LinkTarget` (spread
    `linkProps(toggle)`), and so is every way OUT of a pane — `useClose()`,
    `useBack()`, `useReturnToNavigator()` (spread `linkProps(close)`): a
    close lands somewhere (the route without the pane, `store.closeUrl`), so
    ⌘/middle-click on the header's Back or × opens that place in a new
    browser tab. `store.close(internal, id, gesture)` takes the gesture; an
    imperative open or close with no input to read passes `PLAIN_GESTURE`
    (`close.open(PLAIN_GESTURE)`).
- Both run one pure
  `computeOpen(currentRoute, callerInstanceId, target, params, opts)` — the
  only implementation of the modes (shared with `store.openPaneImpl` and
  `promote`).
- `store.routeUrl(route)` is a route's base-path-prefixed URL.
- `hint` and `options` don't survive a new tab — link state belongs in a URL
  param.

Modes:

- `"root"` — replace the route with a fresh one rooted at the target (rebuilt
  from its parent chain).
- `"push"`:
  - `side: "right"` (default) appends after the caller, truncating to its
    right;
  - `side: "left"` inserts before the caller — **unless the target is already
    an ancestor**, then it falls through to a right-push (duplicates it on the
    right).
- `"swap"` — replace the caller's slot (same pane type), truncating children.
  A destination of several columns (a folder and its preview) is
  `openPane.columns` (below), not a swap.
- `"append"` — after the route's LAST pane, replacing it when it's the same
  pane type. The positional open for global chrome (no caller).

`inPlace: true` (any mode) is a move WITHIN what is on screen: every slot of
the computed route standing where a slot of the same pane stands now keeps
that instance (no remount — only its address changes, as with
`useSetParams`); added slots are fresh, dropped ones close. Files' folder
moves use it, so the header and the file preview beside the folder stay
mounted. Back / forward likewise keep the instance of every restored slot
whose uuid is on screen.

`replace: true` writes the open as a history replace rather than a push — a
redirect: a legacy URL's pane forwarding to its successor, so Back skips the
address that only ever forwarded.

**Several columns at once** — `openPane.columns(cols, opts)` → `LinkTarget`
(`openPane.columnsLink(cols, opts)` → the spreadable props), each column a
`paneColumn(pane, ownParams, { options?, hint? })` typed against the pane's
OWN params (the list is the route — no ancestor chain is consulted):

```tsx
openPane.columns(
  [paneColumn(folderPane, { dir }), paneColumn(previewPane, { path })],
  { mode: "swap", inPlace: true },
);
```

- `mode: "root"` — the route IS the list; `mode: "swap"` — the caller's
  column and everything right of it become the list (no caller in the route:
  `root`).
- `inPlace` / `replace` as for one pane (replace also when the LAST column
  keeps no history); ⌥-click inserts the list right after the caller; the
  list already on screen is no change; a list headed by another app's pane is
  handed to that app — exactly as `to()`.
- One pure `computeColumnsOpen(…)`, shared by the click and the href.

With no caller pane, `push` / `swap` are **not** `root`: they first look for
the target in the route —

1. same params+options ⇒ no-op;
2. else replace that slot and truncate after it;
3. only if absent rebuild from the parent chain.

## Chrome

**Every pane wraps its body in `<PaneChrome pane={…} layout={…}>`** — no
opt-out.

- It always renders a header `Bar` (or the same row as a card,
  `header="card"`) plus exactly one body scroll: the `Part.Pane` it renders
  for `layout`, or `PaneScroll` for the two header exceptions
  (`floatingHeader`, `header="card"`), which have no `layout`. A bare
  `<PaneChrome pane={p}>` is a type error.
- The header is ONE overflow-collapsing slot (`pane.Actions`), then promote and
  × close (only at `depth > 0`).
- A rich header is just more items in that slot.

### The title (`Pane.define({ title })`)

Declared once on the definition — the single source for tab label, document
title and the header title item. `PaneChrome` takes no title or header content.

```tsx
Pane.define({ …, title: "Settings" }); // = { useText: "Settings" }

Pane.define({
  …,
  title: {
    // string | (params, hint, options) => string | undefined
    useText: usePageTitle,
    // string | (params) => string, while useText is undefined
    fallback: (p) => p.pageId,
    component: PageTitleTrail, // optional rich HEADER-only title
  },
});
```

- **`useText`** hook runs **outside** the app's providers (at the tab surface,
  also for background tabs):
  - read only its args (chained params, hint, options) and global hooks (live
    resources), never app-local context;
  - return `undefined` while unknown.
- **`fallback`**: generic noun or URL-derived — never a fabricated entity name.
- **`component`**: mounted inside the pane (may use `pane.useParams()`, app
  context, be interactive); tab/document titles still use
  `useText`/`fallback`, so declare both.
- Resolution is `usePaneTitle` (`useText` → `fallback` → nothing), shared by
  tab reporter, collapsed Miller column and header.

#### No side door into the header row

The header row is ONE slot, `pane.Actions`; the title is one item. No prop
passes header content (`title` / `extra` / `headerSpill` are gone).

- A `title.component` may not render a render slot: a slot list middleware
  **throws** ("A render slot mounted inside the pane title…") into the title
  item's error boundary.
- Plain and dispatch slots inside a title (a breadcrumb separator) are allowed.

#### Tab / document title ownership (`titleOwner`)

The tab/document title comes from the route's **title owner**: the FIRST pane
declaring `titleOwner: true` — a main surface whose entity is the page's
identity (conversation, task, page, song), not a nav list or aux tool pane.

- No owner ⇒ leaf pane, then app index pane, then app name.
- A `titleOwner` needs a resolving title (`useText` or `fallback`), or the tab
  pins to the app name.

#### Title typography is container-owned

The title item wraps string or `component` in `<Text variant="label">`
(`pane-title.tsx`). A title component **must not set its own text size**
(weight/color may compose). Enforced by `lint/no-adhoc-pane-title`.

### `PaneScroll` — the sanctioned pane-body scroll viewport

**A pane body is exactly one scroller; every header inside it is a
`<Sticky>`** (`@plugins/primitives/plugins/css/plugins/sticky/web`). With
`layout` it is the part's scroller, and the pane never writes a `PaneScroll`.
PaneChrome uses `PaneScroll` itself for the two header exceptions, and a
chromeless pane body (Mail's threads list) writes it itself. Either way, don't
put `overflow-*` on the body root:

- Simple content → nothing to do.
- Header + scrollable body → root `flex h-full flex-col`, inner region a
  `<PaneScroll>`.
- Custom viewport (terminal, canvas) → root `h-full` (`overflow-hidden` OK).
  A custom viewport that scrolls (`<Scroll className="h-full">` filling the
  body) must name itself — `<Scroll keep="<name>">` — or a reload opens it at
  its top: only `PaneScroll` and what names itself under the pane's content
  (auto-scroll's `KeptScrollContent`, named by `PaneBox`, so a body with no
  `PaneScroll` has one too) are kept across a reload — as view state of the
  pane instance's `KeepScope`, dropped when the pane is closed. For a developer, the dev loss detector files a main
  scroller that does neither as a `reload-loss`; one whose offset is
  throwaway by design says `keep={transient("<why>")}`.

`PaneScroll` forwards `ref` and `Scroll`'s props (`hideScrollbar`, `isolate`,
`as`, `className`).

### `PaneChrome` props

- **`overlay={…}`** — non-scrolling widgets (outline rail, progress card).
  With `layout` it is the part's own overlay layer (`Part.Pane`'s `overlay`:
  over the body, between the part's bars); otherwise a sibling of the scroll
  in a `relative isolate` host.
  - Don't wrap `PaneChrome` in your own `relative` host — it spans the header
    and corner overlays land on its actions.
- **`ground={…}`** — non-scrolling backdrop filling the body box (behind the
  scroll); owns its look and `aria-hidden`.
- **`floatingHeader`** — header moves inside the scroll, pinned: see-through at
  top, masked once content scrolls under.
  - Only for pages designed to show through the header.
  - `overlay` then spans the header too.
  - Goes with `headerTheme` (a `subThemeScope(…)`, may change on scroll; mask
    republished as `--chrome-mask`) and `headerGlass` (frosted mask).
- **The pane edge** — every pane's header pads by ONE token, density
  `documentPadX` (16px by default), whatever its body: its title (or its
  leading glyph) never moves when a screen slot switches between two kinds
  of pane. A leading icon control (the sidebar toggle, Back) hangs into that
  inset by its own (`[data-pane-lead]`, pulled by the `sm` icon button's
  inset), so its glyph — not its box — stands on the edge; a lead drawing a
  larger glyph (the app launcher's 20px mark) grows its box to keep that
  inset. What follows the lead (the title) stands density `chromePaneLeadGap`
  after its glyph (default the `sm` icon inset plus the bar's `sm` gap). Every pane root
  publishes the same edge as `--pane-inset`, the floor every `part-at-text`
  band in its body follows (a DataView's toolbar, list rows, a table's rows),
  so with nothing said a body's bands stand on the header's edge too. There
  is no per-pane or per-header inset to set; a theme moves every pane's edge
  at once by setting `documentPadX`.
- **`layout="flow" | "page" | "fill"`** (with `toolbar`, `footer`) —
  required on every pane but the two header exceptions: how the body meets
  the pane edge, on the surface parts
  ([`surface-parts`](../css/plugins/surface-parts/CLAUDE.md)). `PaneChrome`
  renders the body as a `Part.Pane` itself, which is the pane's scroller (no
  `PaneScroll`; kept across a reload under the same name) and owns the body's
  bars and inset. The children are the body's content: never write a
  `<Part.Pane>` in a pane. A state in place of the whole body (loading,
  failed, missing) is a `<Part.StandIn>` as the body's direct child: it gets a
  `fill` body whatever `layout` says, so the pane states its content's layout
  once. **This is how a pane's body is written**: `flow` (cards, a form, a
  detail: 16px on all sides by default, content inside declares no padding),
  `page` (one centred column, its max width and insets the app theme's),
  `fill` (one DataView, a canvas, an editor). Excludes `floatingHeader` and
  `header="card"` (type errors): a `Part.Pane` does not hold the header.
- **`header="card"`** — same header row as a floating card (below). Excludes
  `floatingHeader` / `headerTheme` / `headerGlass` (type error).
- **`titleOnly`** — only the title cell; the host paints its actions in its
  content.

### The content inset is the theme's

There is no inset prop. An app's theme moves the edge of every `fill` pane's
body (a DataView's toolbar and content) through two density tokens, set
together (Prototypes, Sonata):

- `contentInset`: `parts.css` gives every `.part-pane[data-layout="fill"]`
  `--pane-inset: var(--content-inset, <the pane edge>)`, and every
  `part-at-text` band in the body pays it: the pane's floor
  (`part-owed-floor`) owes `--pane-inset`
  ([`surface-parts`](../css/plugins/surface-parts/CLAUDE.md), "The edge
  protocol"). Unset ⇒ the pane edge.
- `contentInsetContainer` (`normal` | `inline-size`): makes each such pane an
  inline-size container, so a `cqi` in `contentInset` is a fraction of the
  pane.
- The header stays on the pane edge, like every pane's.

Why the container is opt-in: a container is the containing block for
un-portaled `position: fixed` descendants (clipped — `findViewportBlocker`
names it) and the nearest container for unnamed `@container` / `cq*`.

Tokens and parts:

- `chromePaneH` / `chromePaneRule` are per theme scope (affect every header of
  the app); card rows use `chromePaneCardH` /
  `chromePaneCardPadStart`/`End`.
- Header row is `data-part="pane.header"`, title box `data-part="pane.title"`.

### `header="card"`

Draws the same row (leading control, Back, the `Actions` slot, promote, close)
as a content-sized `<Surface level="float">` pinned top-left over the body; the
body gets the whole height (edge-to-edge canvases, e.g. the prototype viewer).

- Not an `AdaptiveBar`: no `⋯`, each item its own box
  (`SlotItemLayout orientation="host-owned"`).
- Only the title (`cell: "yield"`) gives (ellipsizes at the cap = pane width
  less inset).
- An item that should vanish on narrow windows hides itself.

### The header slot (`Actions`)

Each pane auto-creates an `Actions` slot
(`taskDetailPane.Actions({ id, component })`) — the WHOLE header row, title
included: one `defineRenderSlot<PaneHeaderItem>`, one reorder directive, one
`⋯`.

- A `PaneHeaderItem` has exactly one renderable form: `component`, or
  `onClick` + `label`/`icon`.
  - No `position`: order/hiding/grouping is the reorder config.
  - A leading/trailing split is a `{ "type": "spacer" }` node (without one,
    items pack trailing).
- **`id` is required and stable** (kebab-case, `"view-mode"`) — it keys the
  [`AdaptiveBar`](../adaptive-bar/CLAUDE.md) width ledger; a churning id throws
  away every measurement.
- Ghost icon button: `<PaneIconAction label icon onClick>` (forwards refs).
- A popover trigger:
  `<PopoverTrigger className={buttonVariants({ variant: "ghost", size: "icon" })}>`
  (Base UI triggers take no `asChild`).
- **Nobody re-contributes a title**: `pane` contributes one `title` item
  (`primitives.pane:title`) into every header, minted per declared header slot
  by the slot-declaration pass (`web/header-slot.ts`).
  - It sits in the **yielding cell** (`cell: "yield"`: unmeasured, `min-w-0`,
    takes leftover space).
  - `cell` is generic, at most one per header (the bar throws on a second).
  - Hiding the title item leaves the tab title alone.
- Overflow: items are `AdaptiveBar` occupants — asked for a smaller form, then
  **moved** (same live element) behind `⋯`.
  - No `position: sticky` inside an item.
  - An item holding an `<iframe>` refuses to relocate.
- Hand-rolling a `border-b` header bar in a pane body is banned
  (`no-adhoc-pane-toolbar`) — contribute to the header.

### A pane's own header band (`PaneHeaderBand`)

A pane whose header cannot be `PaneChrome`'s single-line row — a subject
wrapping over several lines (Mail's reader), a band floating over its content
(Sonata's player and song peek) — draws it as a `<PaneHeaderBand>`, with
`PaneLeadControls` / `PaneEndControls` for its way back and its Expand / ×.

- At the surface's top-right corner (`useReservesFloatingBar`) the band
  reserves the floating action bar's room (`pr-floating-bar-room`, added to
  the band content's own end inset) and is the bar's anchor; elsewhere it adds
  nothing. A band on several lines marks the line its tools sit on with
  `PaneHeaderBandLine`, so the bar centres on that line.
- `PaneEndControls` throws outside a `PaneHeaderBand` (PaneChrome's own rows
  draw their end controls themselves): a hand-rolled band left Mail's × under
  the floating bar.
- A band drawing `PaneEndControls` draws `PaneLeadControls` too, or the band
  throws: drawn alone, the × is not drawn and the lead's Back is the pane's
  way out (Sonata's song peek had none on a phone).

### Hiding the close / promote buttons

- `chrome: { close: false }` when close has no meaningful destination.
- `chrome: { promote: false }` for compact side-panels with their own expand
  action.

### A header shared by several panes (`Pane.define({ actions })`)

```ts
export const WebsiteHeader = definePaneHeaderSlot(); // in the owning plugin

slots: { ...Website, header: WebsiteHeader } // declared ONCE, own key

WebsiteHeader({ id: "download", component: DownloadNavItem });

// pane.Actions IS that slot
export const downloadsPane = Pane.define({ …, actions: WebsiteHeader });
```

- No borrowing pane (not even the owner's) is listed in a `slots:` record — the
  declaration pass rejects "one slot is declared under two keys".
- One title item, painting whichever pane's `PaneChrome` renders it.
- `definePaneHeaderSlot()` owns `docLabel` and optional `controlSize`;
  `Pane.define` mints through it too.

## Router

Navigation (`useOpenPane()`, `restoreRoute`):

1. mutates the route store;
2. derives the URL (`buildRouteUrl()`);
3. emits a `{ url, state, mode }` intent through the installed
   `HistoryAdapter` (`history-sink.ts`) — the store never touches
   `window.history`.

`state` is the serialized route (paneId, params, options — never `hint`) or
`{ pending }`. The shell mounts one layout renderer, which reads `useRoute()`;
the lookup table rebuilds from `Pane.Register` via `useSyncPaneRegistry()`.

### The `HistoryAdapter` seam

- `commit(change)` writes URL + history entry and announces `shell:navigate`
  (never a synthetic `popstate`).
- `restore()` runs only on real back/forward (the one `popstate` listener).
- Programmatic ⇒ `shell:navigate`; traversal ⇒ `popstate` — a hard contract,
  not comparison.
- The adapter lives in an
  [`install-sink`](../scope/plugins/install-sink/CLAUDE.md) defaulting to
  `defaultHistoryAdapter` (standalone/tests; `setHistoryAdapter` returns a
  disposer restoring it).
- The tabs layer installs an app-aware adapter storing
  `{ tabId, appId, appInstance, route | pending }` snapshots (see tabs
  `CLAUDE.md`); `handleLocationChange` reads only `route`/`pending`, so the
  pane store never learns about tabs.
- `parseUrl` is only the fallback for initial load, shared deep links, and
  entries with no snapshot.

### A saved route is validated, not trusted

`history.state` and a persisted tab hold the route verbatim, as the build that
wrote it knew it — a later build may have removed the pane, or made a param
required. `validRestoredRoute(slots)` (`pane/web`) answers `{ ok: true }` or
`{ ok: false, reason: "unregistered", paneId }` /
`{ ok: false, reason: "missing-param", paneId, param }`: a slot is valid when
its pane is registered and it carries every required param of its segment
(required positional ones and required implied ones).

- `handleLocationChange` restores `history.state.route` only when valid;
  otherwise it re-parses the URL (an old short URL re-reads through the
  implied fill).
- `unregistered` while the deferred tier is still loading
  (`getDeferredLoadState().deferredComplete` false) keeps the saved route: the
  pane may still register, and the registry sync re-runs then.
- Tabs validates its persisted routes with the same function.
- `store.restoreRoute(slots)` / `store.restoredRouteUrl(slots)` take untyped
  slots (a persisted layout — the sidebar's per-conversation one), so they
  check them too: a slot of a registered pane lacking a required param is
  refused (`{ ok: false, reason: "missing-param", … }`, nothing changed) and
  the caller shows something else (a fresh open). Every other way onto the
  route is typed or parsed. `setRoute` builds the URL before it swaps the
  route in, so a URL the writer refuses never leaves the store holding a
  route no URL names (report-1795534089-iyie4i).

### The address bar is untrusted input

Read the route path only via **`currentRoutePath()`** (`pane/web`), which
canonicalizes through `normalizeRoutePath()` (`pane/core`: collapse `/` runs,
one leading `/`).

A raw `//agents/c/x`:

- is scheme-relative as a history URL (`replaceState` throws `SecurityError` —
  a boot crash);
- misses as a match key (falls back to the default app).

Enforced by `pane/no-raw-location-path`.

## Testing

Run with `./equin test plugins/primitives/plugins/pane` (jsdom suites in
`web/__tests__/`). **Mount a surface with `TestSurface`** from
`@plugins/primitives/plugins/pane/web/testing` — never hand-pick contexts:

```tsx
const store = createTestSurfaceStore(); // in beforeEach

render(
  <TestSurface store={store} plugins={[testPlugin]}>
    <ComponentUnderTest />
  </TestSurface>,
);
```

- A store is not optional: `PaneStoreContext` has no default, so any route hook
  (incl. Loading/Not-Found chrome via `useClose()`/`usePromote()`) throws
  without one.
- `live: true` (default) for URL-derived cases — `handleLocationChange` ignores
  a background store. Pass `{ live: false }` when restoring a route by hand
  that must not be re-parsed from the URL.
- Suites that only drive a `PaneStore` object need no surface.

## A pane's home app, and what Expand means

`Pane.define({ app })` names the app a pane **belongs to**, not where it
renders.

- **Mandatory, no opt-out** (the theme customizer's home is still
  `settingsApp`).
- Write it right after `route:`, importing the `AppRef` from the app shell's
  **core** barrel (`@plugins/apps/plugins/<app>/plugins/shell/core`, a
  cycle-free leaf).
- Test fixtures `defineApp` a local app (no dependency on `plugins/apps`).
- `AppRef.name` is the single source of the app's display name (rail tooltip,
  tab fallback, Expand).

Expand (`usePromote()`) returns a discriminated `PromoteAction`:

- `{ kind: "cross-app"; app; open; href }` — hosted by another app: hand its
  app-rooted URL to the tab manager. Offered even at position 0. Label
  "Open in <App>".
- `{ kind: "re-root"; open; href }` — own app: drop ancestors, re-root here
  (below root only). Label "Expand pane".
- `null` — no button.

The button spreads `linkProps(promote)`.

Cross-app needs an installed navigator and a buildable URL (a paramful
ancestor missing from the route ⇒ none); either missing degrades silently to
the same-app branch.

**`Pane.define({ expand: { app, useTarget } })`** — when the pane's subject has
a fuller view in ANOTHER app (a peeked file → its folder in Files, the file
previewed), Expand goes there instead, wherever the pane sits (its home app
included). `useTarget(ownParams)` is a hook answering a `PaneExpandTarget`:
`ready` (a `LinkTarget`), `pending` (button shown disabled) or `none` (falls
back to the default promote). Label "Open in <app>". All chrome draws the
button through one `PromoteControl` (`web/components/promote-control.tsx`).

### A route belongs to its root pane's app

A guest is hosted **beside** a host pane, never as the head of the host's
route. `routeHomeApp(route)` = the root pane's home; every way onto a surface
enforces it:

- **Opening** — when the computed route's head belongs to another app,
  `useOpenPane()` hands the same route, rooted at that app, to
  the cross-app navigator (an embed's `AppNavBoundary` first); the link's href
  is that URL.
  - So `openPane.link(settingsPane, {}, { mode: "root" })` is right from any
    app.
  - No navigator installed ⇒ throws.
- **Arriving by URL** — the tab manager moves the focused tab to the route's
  app, replacing the entry (`apps-core/tabs`).

The one exception: a route that still holds one of the current app's own
panes stays (`routeHomeApp(route, isHere)` answers the current app). A guest
heads it only because the user put it there — a Miller column dragged in
front of its host — and moving the tab would close the host's surface.

Expand's re-root obeys it too (in place only for this app's panes).

**Navigation sink**: `apps-core/tabs` imports this primitive, so it installs
its `navigate` into `appNavSink` (`app-nav-sink.ts`), an
[`install-sink`](../scope/plugins/install-sink/CLAUDE.md). Read it with
`appNavSink.useInstalled()` in render; `peek…` only in handlers/effects.

### A pane wears its home app's theme

`PaneBox` stamps `data-theme-scope="app:<home app id>"` (forwarded across
portals; collapsed Miller columns too).

- Only the tag lives here: an app with a forked theme emits a matching block
  (theme-engine); an unforked app emits none, so its guest panes inherit
  `:root` (the host's look).
- Light/dark is one `<html>.dark` per document, so a pane's scope never
  switches color mode — a surface needing its own scheme is an app, not a
  pane.

### The app's index pane (`appIndex`)

`appIndex: true` marks the app's landing pane — what the bare base path shows
with an empty route.

- Its route has `segment: ""` — or keyed params only (`";page"`, written on
  the base path, see "Keyed params"); registry sync throws on an index pane
  with a positional part or a second index per app.
- No global fallback: no index pane ⇒ empty main area (legitimate: `home`,
  `studio`).
- `useIndexMatch(basePath)` resolves it; the main renderer paints it only for
  an empty route, overlay hosts ignore it.
- **It is never a route slot.** It has no URL part of its own, so a column of
  it would be one the URL does not name (gone on reload, share, Back). Its
  `useToggle` is a tsc error (`IndexPaneHasNoColumn`), an open's `mode` is
  `"root"` only (tsc; `computeOpen` throws on the erased path), `paneTarget`
  refuses it, and a from-scratch open skips it as a declared ancestor. To show
  it beside another surface, define a pane of its own with a segment rendering
  the same body (`pagesTreePane`, `prototypesGalleryColumnPane`).
- **Its column (`columnOf`).** An index that opens panes beside itself (the
  agent manager's Home: a task chip) declares a column pane — same body, a
  param-less root segment of its own — with `Pane.define({ columnOf: index })`.
  A right-push (⌥-insert included, peeks excepted) from the index at the bare
  root is then made from that column as the route's head: `/agents` + a chip →
  `/agents/home/t/<id>`, Home still on the left. A route left holding only the
  column is the bare root again (`setRoute`), so the index alone never has a
  URL part. At most one column per index, same app (registry sync). Without
  one, a push from the index replaces it (a landing pane).

### An app family's members index (`Pane.defineMembersIndex`)

An app family's members (apps-core `Apps.AppFamily`: apps that are data,
`/projects/<id>`) are known only at run time, so no `Pane.define({ app })` can
name one. `Pane.defineMembersIndex({ route, app: host, members: "project", … })`
is the index pane of every app one segment under `host`
(`memberBasePath(host, key)`, pane/core — the same derivation apps-core gives
a member's base path):

- each member's bare root resolves to it, handed the key as its one param
  (`useParams()` → `{ project }`; `title.useText` and `useResolve` get it
  too) — so a member's page is a real pane: header, title, tab title;
- the host keeps an `appIndex` pane of its own for its bare root (the two
  are told apart by registry sync);
- the host's surface on a member's path (the tab of a member not read yet,
  or gone, waits on its host with the URL pending) draws the same pane, so
  the page says what is missing; the URL stays pending, so the tab moves to
  the member once it is known;
- its route has no URL part at all (`segment: ""`, no keyed params, no
  parent); a root open names the member and lands on its base path.
- `link(host, { project })` is the member's base path; `useSetParams` throws
  (the param is the address — open the other member); a host at `/` is
  refused at registry sync (every app would be a member);
- it wears the surface app's theme scope (the member's), not its host's.

### Pinned index (`pinned`) and peeks (`peek`)

Whether the index pane stands to the left of the route's head is ONE rule,
`indexBeside(head, index)`, read by the match (`usePaneRoute`), the store's
close and `useClose` alike — so what is drawn and what a close keeps cannot
disagree. The index stands beside the head when:

- **the index is `pinned: true`** (index panes only — tsc, and a throw on the
  erased path): its app's MASTER COLUMN. Mail's list stays beside the thread,
  beside a file opened from a row, beside whatever an ⌥-close leaves. Declared
  ONCE by the app; the panes opened beside it declare nothing, so a new detail
  pane cannot forget the list. An unpinned index is a LANDING pane: any route
  replaces it (a drill-down screen stack — the default).
- **the head is a `peek: true`** pane: a GUEST beside whatever surface opened
  it (an attachment preview, a folder named in a message), in any app's
  surface. It also names no app (`routeHomeApp`), so the route stays in the
  host, and the tab keeps the index's title.

Either way the URL is unchanged (the index has none), `useClose()` on the head
empties the route (back to the index alone), and deeper in a route both are
ordinary panes.

### Navigator columns (`opensInPlace`)

`opensInPlace: true` = a list borrowed as a column (the pages tree, the
prototype gallery beside a conversation) whose job is to pick something and get
out of the way: **what it opens takes its column**.

- A plain right-push from it is a `swap` (`computeOpen`), so the list never
  stands beside what it opened — the way an app's own navigator (its sidebar,
  its index pane) never does. Callers keep writing `mode: "push"`.
- ⌥-click still inserts beside it; a left-push, `root` and `append` are
  untouched.
- Explicit, never inferred: a list that is a master column (Tasks, a Debug
  list) keeps its detail beside it, and a list that previews in its own pane
  (the file browser's `;open`) never pushes at all.
- It is its app's **navigator column** — at most one per app (registry sync
  throws on a second). The way back is derived from it: a pane of that app
  standing as the app's first column in another app's surface, with no
  navigator column in the route, leads its header with the same **Back** a
  full-pane child shows (`useReturnToNavigator`), swapping the navigator back.
  Drawn alone (a phone's stack, a narrow row) the swap is not offered: the
  direct way up is the Back (the swap does not know the pane came from the
  navigator — a chip opens it there too — and there is no column beside the
  host to restore); the browser's Back and Open in <App> remain. No app
  hand-builds its own back button.
- It is also how the app opens **beside** another: ⌥-clicking the app in any
  app switcher (`apps-core/tabs`' `useActivateApp` — the launcher grid, the
  rail, Home) inserts it as a column after the caller, read at click time
  with `peekNavigatorColumn(appId)` (`null`: none declared, or it needs
  params — the pick then switches apps as a plain click does). So an app gets
  "open beside" by declaring its navigator column, and no button per app.

## Not yet implemented (deferred)

- `keepalive` for heavy panes — switching slots remounts.
- Layout tree (drag-and-drop, tabs, overlays).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Unified pane primitive: Pane.define and chrome components.
- Load-bearing: yes
- Web:
  - Slots: `Pane.Register`
  - Slot contributors: 121 contributors — full list in [REFERENCE.md](./REFERENCE.md)
    - `Pane.Register` ×121
  - Contributes: 164 contributions — full list in [REFERENCE.md](./REFERENCE.md)
    - `FileBrowserHeader` "title" → `PaneTitleItem`
    - `FilePreviewHeader` "title" → `PaneTitleItem`
    - `SlotRender.ListMiddleware`
    - `WebsiteHeader` "title" → `PaneTitleItem`
    - `accountPane.Actions` "title" → `PaneTitleItem`
    - `accountsPane.Actions` "title" → `PaneTitleItem`
    - `agentDetailPane.Actions` "title" → `PaneTitleItem`
    - `agentReportPane.Actions` "title" → `PaneTitleItem`
    - `agentSidePane.Actions` "title" → `PaneTitleItem`
    - `agentsRootPane.Actions` "title" → `PaneTitleItem`
    - `allConversationsPane.Actions` "title" → `PaneTitleItem`
    - `app-preview.actions` "title" → `PaneTitleItem`
    - `attemptPane.Actions` "title" → `PaneTitleItem`
    - `automation-detail.actions` "title" → `PaneTitleItem`
    - `automations.actions` "title" → `PaneTitleItem`
    - `background.actions` "title" → `PaneTitleItem`
    - `backgroundEntryPane.Actions` "title" → `PaneTitleItem`
    - `backupPane.Actions` "title" → `PaneTitleItem`
    - `backupRunPane.Actions` "title" → `PaneTitleItem`
    - `beforeAfterPane.Actions` "title" → `PaneTitleItem`
    - `billing.actions` "title" → `PaneTitleItem`
    - `blockDetailPane.Actions` "title" → `PaneTitleItem`
    - `broadcastsPane.Actions` "title" → `PaneTitleItem`
    - `buildDetailPane.Actions` "title" → `PaneTitleItem`
    - `buildPane.Actions` "title" → `PaneTitleItem`
    - `buildProfileDetailPane.Actions` "title" → `PaneTitleItem`
    - `canvasPane.Actions` "title" → `PaneTitleItem`
    - `cardsPane.Actions` "title" → `PaneTitleItem`
    - `chord-trainer.actions` "title" → `PaneTitleItem`
    - `claudeCliCallDetailPane.Actions` "title" → `PaneTitleItem`
    - `claudeCliCallsPane.Actions` "title" → `PaneTitleItem`
    - `commitDetailPane.Actions` "title" → `PaneTitleItem`
    - `comparePane.Actions` "title" → `PaneTitleItem`
    - `compositionDetailPane.Actions` "title" → `PaneTitleItem`
    - `compositionsPane.Actions` "title" → `PaneTitleItem`
    - `configDetailPane.Actions` "title" → `PaneTitleItem`
    - `configNavPane.Actions` "title" → `PaneTitleItem`
    - `configOrphansPane.Actions` "title" → `PaneTitleItem`
    - `contributions.actions` "title" → `PaneTitleItem`
    - `conv-commits-graph.actions` "title" → `PaneTitleItem`
    - `conv-decisions.actions` "title" → `PaneTitleItem`
    - `conv-push-profiling.actions` "title" → `PaneTitleItem`
    - `conv-summary.actions` "title" → `PaneTitleItem`
    - `convReviewPane.Actions` "title" → `PaneTitleItem`
    - `conversationPane.Actions` "title" → `PaneTitleItem`
    - `debug-boot-profile-detail.actions` "title" → `PaneTitleItem`
    - `debug-boot-profile.actions` "title" → `PaneTitleItem`
    - `debug-boot-profiles-list.actions` "title" → `PaneTitleItem`
    - `decisionDetailPane.Actions` "title" → `PaneTitleItem`
    - `decisionsPane.Actions` "title" → `PaneTitleItem`
    - `demoPane.Actions` "title" → `PaneTitleItem`
    - `dependencies.actions` "title" → `PaneTitleItem`
    - `deploy-activity.actions` "title" → `PaneTitleItem`
    - `deploy-deployment-detail.actions` "title" → `PaneTitleItem`
    - `deploy-feeds.actions` "title" → `PaneTitleItem`
    - `deploy-session-replay.actions` "title" → `PaneTitleItem`
    - `eventListPane.Actions` "title" → `PaneTitleItem`
    - `eventSourceDetailPane.Actions` "title" → `PaneTitleItem`
    - `eventSourceRunPane.Actions` "title" → `PaneTitleItem`
    - `eventSourcesPane.Actions` "title" → `PaneTitleItem`
    - `events-root.actions` "title" → `PaneTitleItem`
    - `eventsTestPane.Actions` "title" → `PaneTitleItem`
    - `exhibit-stage.actions` "title" → `PaneTitleItem`
    - `exhibit.actions` "title" → `PaneTitleItem`
    - `exhibits.actions` "title" → `PaneTitleItem`
    - `explorerPane.Actions` "title" → `PaneTitleItem`
    - `filePeekPane.Actions` "title" → `PaneTitleItem`
    - `filesHomePane.Actions` "title" → `PaneTitleItem`
    - `flashcards-home.actions` "title" → `PaneTitleItem`
    - `galleryPane.Actions` "title" → `PaneTitleItem`
    - `graphCanvasPane.Actions` "title" → `PaneTitleItem`
    - `healthMonitorPane.Actions` "title" → `PaneTitleItem`
    - `heapSnapshotPane.Actions` "title" → `PaneTitleItem`
    - `homeRootPane.Actions` "title" → `PaneTitleItem`
    - `icons.actions` "title" → `PaneTitleItem`
    - `imagePeekPane.Actions` "title" → `PaneTitleItem`
    - `isle.actions` "title" → `PaneTitleItem`
    - `jukebox-artist.actions` "title" → `PaneTitleItem`
    - `jukebox-explore.actions` "title" → `PaneTitleItem`
    - `jukebox-home.actions` "title" → `PaneTitleItem`
    - `jukebox-inbox.actions` "title" → `PaneTitleItem`
    - `jukebox-search.actions` "title" → `PaneTitleItem`
    - `jukebox-songs.actions` "title" → `PaneTitleItem`
    - `jukebox-tag.actions` "title" → `PaneTitleItem`
    - `liveStateEmitPane.Actions` "title" → `PaneTitleItem`
    - `liveStateHealthPane.Actions` "title" → `PaneTitleItem`
    - `logChannelPane.Actions` "title" → `PaneTitleItem`
    - `logsPane.Actions` "title" → `PaneTitleItem`
    - `mail-attachment.actions` "title" → `PaneTitleItem`
    - `mail.actions` "title" → `PaneTitleItem`
    - `mailThreadPane.Actions` "title" → `PaneTitleItem`
    - `mcp-tool.actions` "title" → `PaneTitleItem`
    - `mcp-tools.actions` "title" → `PaneTitleItem`
    - `memoryPane.Actions` "title" → `PaneTitleItem`
    - `meter.actions` "title" → `PaneTitleItem`
    - `newAppPane.Actions` "title" → `PaneTitleItem`
    - `notifications.actions` "title" → `PaneTitleItem`
    - `opDetailPane.Actions` "title" → `PaneTitleItem`
    - `pageDetailPane.Actions` "title" → `PaneTitleItem`
    - `pages-root.actions` "title" → `PaneTitleItem`
    - `pagesTreePane.Actions` "title" → `PaneTitleItem`
    - `piano-session.actions` "title" → `PaneTitleItem`
    - `piano-sessions.actions` "title" → `PaneTitleItem`
    - `places-map.actions` "title" → `PaneTitleItem`
    - `plugin-conv-side.actions` "title" → `PaneTitleItem`
    - `pluginViewPane.Actions` "title" → `PaneTitleItem`
    - `privileged-access-pane.actions` "title" → `PaneTitleItem`
    - `privilegedGrantPane.Actions` "title" → `PaneTitleItem`
    - `profilingPane.Actions` "title" → `PaneTitleItem`
    - `project-app.actions` "title" → `PaneTitleItem`
    - `project-debug.actions` "title" → `PaneTitleItem`
    - `projects-debug.actions` "title" → `PaneTitleItem`
    - `projects-home.actions` "title" → `PaneTitleItem`
    - `prototypeDetailPane.Actions` "title" → `PaneTitleItem`
    - `prototypes-present.actions` "title" → `PaneTitleItem`
    - `prototypesGalleryColumnPane.Actions` "title" → `PaneTitleItem`
    - `prototypesGalleryPane.Actions` "title" → `PaneTitleItem`
    - `queue-dead.actions` "title" → `PaneTitleItem`
    - `queue-emission.actions` "title" → `PaneTitleItem`
    - `queue-job.actions` "title" → `PaneTitleItem`
    - `queue-trigger.actions` "title" → `PaneTitleItem`
    - `queuePane.Actions` "title" → `PaneTitleItem`
    - `readSetPane.Actions` "title" → `PaneTitleItem`
    - `recoveryPane.Actions` "title" → `PaneTitleItem`
    - `releaseDetailPane.Actions` "title" → `PaneTitleItem`
    - `renderProfilerPane.Actions` "title" → `PaneTitleItem`
    - `reportDetailPane.Actions` "title" → `PaneTitleItem`
    - `reportsPane.Actions` "title" → `PaneTitleItem`
    - `roundPane.Actions` "title" → `PaneTitleItem`
    - `savedViewPane.Actions` "title" → `PaneTitleItem`
    - `scoreboardPane.Actions` "title" → `PaneTitleItem`
    - `screenshotPane.Actions` "title" → `PaneTitleItem`
    - `serverDetailPane.Actions` "title" → `PaneTitleItem`
    - `serversRootPane.Actions` "title" → `PaneTitleItem`
    - `settings-config-index.actions` "title" → `PaneTitleItem`
    - `shellOutputPane.Actions` "title" → `PaneTitleItem`
    - `sitePane.Actions` "title" → `PaneTitleItem`
    - `sitesIndexPane.Actions` "title" → `PaneTitleItem`
    - `slow-op-detail.actions` "title" → `PaneTitleItem`
    - `slowEventsPane.Actions` "title" → `PaneTitleItem`
    - `sonataLibraryPane.Actions` "title" → `PaneTitleItem`
    - `sonataPlayerPane.Actions` "title" → `PaneTitleItem`
    - `songPeekPane.Actions` "title" → `PaneTitleItem`
    - `sorting-check-message.actions` "title" → `PaneTitleItem`
    - `sorting-check.actions` "title" → `PaneTitleItem`
    - `statsPane.Actions` "title" → `PaneTitleItem`
    - `supervisor-role.actions` "title" → `PaneTitleItem`
    - `supervisors-shared.actions` "title" → `PaneTitleItem`
    - `supervisors-spend.actions` "title" → `PaneTitleItem`
    - `supervisors.actions` "title" → `PaneTitleItem`
    - `systemAgentDetailPane.Actions` "title" → `PaneTitleItem`
    - `tabMemoryPane.Actions` "title" → `PaneTitleItem`
    - `tableDetailPane.Actions` "title" → `PaneTitleItem`
    - `taskDetailPane.Actions` "title" → `PaneTitleItem`
    - `tasksRootPane.Actions` "title" → `PaneTitleItem`
    - `test-file.actions` "title" → `PaneTitleItem`
    - `test-health.actions` "title" → `PaneTitleItem`
    - `tests.actions` "title" → `PaneTitleItem`
    - `themeCustomizerPane.Actions` "title" → `PaneTitleItem`
    - `traceDetailPane.Actions` "title" → `PaneTitleItem`
    - `webPagePane.Actions` "title" → `PaneTitleItem`
    - `welcomeColumnPane.Actions` "title" → `PaneTitleItem`
    - `workflow-node.actions` "title" → `PaneTitleItem`
    - `worktreeCleanupPane.Actions` "title" → `PaneTitleItem`
  - Uses: 53 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/css/ui-kit` ×4
    - `primitives/slot-render` ×4
    - `network/live/live-state` ×3
    - `primitives/css/surface-parts` ×3
    - `primitives/link-gesture` ×3
    - `primitives/css/scroll` ×2
    - `primitives/icon-button` ×2
    - `primitives/kept-state` ×2
    - `primitives/adaptive-bar.AdaptiveBar`
    - `primitives/bar.Bar`
    - `primitives/css/center.Center`
    - `primitives/css/column.Column`
    - `primitives/css/line.Line`
    - `primitives/css/overlay.Overlay`
    - `primitives/css/pin.Pin`
    - `primitives/css/placeholder.Placeholder`
    - `primitives/css/script-var.defineScriptVar`
    - `primitives/css/spacing.Stack`
    - `primitives/css/sticky.Sticky`
    - `primitives/css/surface.Surface`
    - `primitives/css/text.Text`
    - `primitives/css/theme-boundary.Theme`
    - `primitives/css/yield.yieldClass`
    - `primitives/dom/auto-scroll.KeptScrollContent`
    - `primitives/dom/element-size.useElementSize`
    - `primitives/dom/gesture-origin.isChromeGesture`
    - `primitives/dom/in-view.useInView`
    - `primitives/hover-reveal.hoverRevealGroup`
    - `primitives/latest-ref.useLatestRef`
    - `primitives/lazy-component.HoldLazyMount`
    - `primitives/loading.Loading`
    - `primitives/overlay/tooltip.TooltipDoc`
    - `primitives/pane/back-claim.backClaims`
    - `primitives/pane/route-prefix.splitRoutePrefix`
    - `primitives/scope/install-sink.defineInstallSink`
    - `primitives/scope/surface-id.SurfaceIdContext`
    - `primitives/select-scope.ContentScope`
    - `ui/icons.Icon`
  - Exports (types):
    - `AnyPane`
    - `AppNavigator`
    - `Hint`
    - `HistoryAdapter`
    - `HistoryMode`
    - `HistoryWrite`
    - `ImpliedParam`
    - `LocationChange`
    - `MatchEntry`
    - `MissingParamRoute`
    - `NotAnIndexPane`
    - `OpenColumnsOpts`
    - `OpenPaneFn`
    - `PaneChromeConfig`
    - `PaneColumn`
    - `PaneExpand`
    - `PaneExpandAction`
    - `PaneExpandTarget`
    - `PaneHeaderAction`
    - `PaneHeaderComponent`
    - `PaneHeaderItem`
    - `PaneHeaderSlot`
    - `PaneHeaderSlotOptions`
    - `PaneHistoryState`
    - `PaneInternal`
    - `PaneMatch`
    - `PaneMorph`
    - `PaneObject`
    - `PaneOpenMode`
    - `PaneOptions`
    - `PaneRouteEntry`
    - `PaneScrollProps`
    - `PaneSlot`
    - `PaneStore`
    - `PaneTarget`
    - `PaneTitleHook`
    - `PaneTitleSpec`
    - `PaneToggleOpts`
    - `PaneViewParam`
    - `ParsedRoute`
    - `PromoteAction`
    - `RelativeSpelling`
    - `ResolveHook`
    - `ResolveResult`
    - `RestoredRouteHref`
    - `RestoredRouteValidity`
    - `RestoreOutcome`
    - `RouteState`
    - `SerializedSlot`
    - `SetParamsOptions`
    - `SurfaceChrome`
    - `TypeMarker`
  - Exports (values):
    - `AppNavBoundary`
    - `appNavSink`
    - `clearRoute`
    - `createPaneStore`
    - `currentRoutePath`
    - `currentRoutePrefix`
    - `definePaneHeaderSlot`
    - `defineRoute`
    - `impliedBy`
    - `morphOriginProps`
    - `Pane`
    - `PaneBasePathContext`
    - `PaneBox`
    - `PaneChrome`
    - `paneColumn`
    - `PaneEndControls`
    - `PaneHeaderBand`
    - `PaneHeaderBandLine`
    - `PaneHeaderCell`
    - `PaneIconAction`
    - `PaneInstance`
    - `PaneInstanceContext`
    - `PaneLayoutContext`
    - `PaneLeadControls`
    - `PaneLoadScopeContext`
    - `PaneMatchContext`
    - `PaneMessage`
    - `paneMorphSink`
    - `paneOwnerFor`
    - `PaneScroll`
    - `PaneStoreContext`
    - `PaneSurfaceAppContext`
    - `PaneSurfaceProvider`
    - `paneTarget`
    - `paneThemeScope`
    - `parseUrl`
    - `peekBasePath`
    - `peekNavigatorColumn`
    - `peekRoute`
    - `peekRoutePattern`
    - `relativeTo`
    - `reorderRoute`
    - `resolveFrom`
    - `resolveRow`
    - `restoreRoute`
    - `routeHomeApp`
    - `sameAs`
    - `setBasePath`
    - `setHistoryAdapter`
    - `setLiveStore`
    - `stripBasePath`
    - `SurfaceChromeContext`
    - `TabSetStoreContext`
    - `TopChromeTaken`
    - `type`
    - `useAppNavBoundary`
    - `useCurrentPane`
    - `useIndexMatch`
    - `useMorphFromElement`
    - `useOpenPane`
    - `usePaneMatch`
    - `usePaneStore`
    - `usePaneTitle`
    - `usePaneToggle`
    - `usePaneViewParam`
    - `usePaneViews`
    - `usePathname`
    - `useRenderSync`
    - `useReservesFloatingBar`
    - `useRoute`
    - `useRouteState`
    - `useSurfaceAppId`
    - `useSurfaceLead`
    - `useSyncPaneRegistry`
    - `validRestoredRoute`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --background`
    - `ui/tokens/color-palette --pane-title-foreground`
    - `ui/tokens/color-palette --toolbar-foreground`
    - `ui/tokens/density --chrome-pad-x`
    - `ui/tokens/density --chrome-pane-card-h`
    - `ui/tokens/density --chrome-pane-card-pad-end`
    - `ui/tokens/density --chrome-pane-card-pad-start`
    - `ui/tokens/density --document-pad-x`
    - `ui/tokens/density --space-2xs`
    - `ui/tokens/density --space-md`
    - `ui/tokens/density --space-sm`
    - `ui/tokens/shape --spacing`
  - Imported by: 248 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `apps` ×98
    - `conversations` ×33
    - `debug` ×32
    - `active-data` ×14
    - `tasks` ×13
    - `primitives` ×11
    - `apps-core` ×7
    - `plugin-meta` ×6
    - `companions` ×4
    - `layouts` ×4
    - `infra` ×3
    - `stats` ×3
    - `auth` ×2
    - `page` ×2
    - `reports` ×2
    - `shell` ×2
    - `ui` ×2
    - `backup`
    - `build`
    - `code-explorer/commit-detail`
    - `config_v2/settings`
    - `framework/web-core`
    - `hints/ask`
    - `integrations/google-maps`
    - `review`
    - `runs`
    - `screenshot`
- Exemptions:
  - Exempts itself from:
    - `pane/no-core-define-route-in-web` — `.` (sanctioned)
    - `pane/no-pane-header-bar` — `.` (sanctioned)
    - `check-thread-safety/no-blocking-check-work` — `check/identity-manifest.ts`, `check/index.ts` (debt)
    - `repo-walk-safety/no-adhoc-repo-listing` — `check/write-identity-snapshot.ts` (sanctioned)
    - `react-compiler:no-silent-skips` — `web/components/pane-chrome.tsx`, `web/components/pane-resolve-guard.tsx`, `web/components/promote-control.tsx`, `web/pane.ts`, `web/use-render-sync.ts` (debt)
  - Exempted by:
    - `apps/browser/bookmarks` (0 debt)
    - `primitives/bar` (0 debt)
    - `primitives/embed/frame/agent` (0 debt)
    - `primitives/pane` (0 debt)
- Core:
  - Exports (types):
    - `AppCategoryPath`
    - `AppColorMode`
    - `AppDeclaredColorMode`
    - `AppRef`
    - `AppSchemeOnly`
    - `PositionalRouteParams`
    - `RouteDef`
    - `RouteParams`
  - Exports (values):
    - `APP_COLOR_MODES`
    - `appOnlyScheme`
    - `defineApp`
    - `defineRoute`
    - `EMBED_PLACE_SURFACE`
    - `embedTailPath`
    - `embedTailStarts`
    - `fillSegment`
    - `indexKeyedSuffix`
    - `isKeyedOnlySegment`
    - `joinBasePath`
    - `joinUrlParts`
    - `memberBasePath`
    - `MissingRouteParamError`
    - `movedAppPath`
    - `normalizeRoutePath`
    - `onlySurfaceViews`
    - `parseSegmentParts`
    - `pathWithoutSurfaceViews`
    - `positionalOf`
    - `readEmbedTail`
    - `readIndexKeyedParams`
    - `readKeyedParams`
    - `segmentCollision`
    - `segmentKeyedParamNames`
    - `segmentParamNames`
    - `segmentRequiredParamNames`
    - `splitEmbedTail`
    - `splitKeyedPart`
    - `splitSurfaceViewPart`
    - `surfaceViewKey`
    - `surfaceViewsOf`
    - `withoutSurfaceViews`
- Test helpers:
  - Web: `@plugins/primitives/plugins/pane/web/testing`
    - `createTestSurfaceStore` — A surface store, bound as the live store so the imperative free functions and the module-level history listener agree with it.
    - `defaultStore`
    - `TestSurface` — A pane surface: `PluginProvider` + the real `PaneSurfaceProvider`.
- Sub-plugins:
  - **`back-claim`** [exempt] — Back claims: useClaimBack(active, onBack) — while active, the next press of Back (Android's system Back, the browser's Back) runs onBack instead of navigating, the way an Android app closes its…
  - **`pane-chip`** — PaneChip — the chip that opens a pane beside the text holding it: LinkChip's props with a PaneTarget (paneTarget(pane, params)) instead of an activation, opened through usePaneToggle, so every such…
  - **`route-prefix`** [test helpers] — Route prefixes: a leading address-bar segment owned by a surface mode rather than an app (the desktop's /desktop, written before the focused window's URL). The known prefixes every read strips…

<!-- AUTOGENERATED:END -->
