# compare

Bringing an app to its mock is a whole path (theme, shared parts, every
view in each scheme, reading the area verdicts and crops, a decision for
every difference left, done when the gate passes): [§ Matching an app to its
prototype](../../../../../../prototypes/CLAUDE.md#matching-an-app-to-its-prototype).
`compare-diff.ts` (below) is its measuring step; this doc is how it works.

The prototype canvas's **Real app** frame: the real thing a prototype says it
mocks, live and interactive, beside the mock at the canvas's size. It is a
`FrameSource` contribution to the `canvas` plugin (id `REAL_APP_SOURCE`,
`"real-app"`, in `core/`; add label "Real app"), so it arrives through the
canvas's add rail (Compare with Real app) (and stays across a reload, since the canvas is remembered for the tab's session). The size, zoom,
side-by-side and swipe are the canvas's — this plugin paints no layout.

It owns two things and names no kind of counterpart:

1. **Reading the declaration.** A prototype names its counterpart in its own
   document, as `<meta name="mocks" content="<kind>:<ref>">`. The `files`
   plugin parses that on the wire (`parseMocks` → `none` / `malformed` /
   `declared { tag, ref }`), so this plugin never sees a raw string.
2. **Dispatching on the kind** (`RealAppSource`, `web/components/real-app-source.tsx`).
   `Counterpart.Kind` (`web/slots.tsx`) is a dispatch slot keyed on the tag. A
   kind is a child plugin under `plugins/` contributing `{ match: "<tag>",
   label, example, component }`. Shipped kinds: `exhibit` (one real component
   from the exhibit catalog, `plugin-meta/exhibits`, rendered inline in the app)
   and `route` / `app` (the running app at a path —
   the screen alone, or the whole app with its rail and tab bar; one plugin,
   two contributions). Another kind is a new folder here and no edit to this
   plugin.

## The contract: a kind resolves, the canvas renders

A kind contributes a **component whose only output is `children(resolution)`**
(`CounterpartKindProps` / `CounterpartResolution`, `web/types.ts`). It is a
real component — it may run hooks (the exhibit kind loads a catalog, the route
kind reads the app registry) and it mounts inside the dispatch middleware's
error boundary — but it paints no layout of its own, so the frame is always
the canvas's size.

The resolution has three arms, and every one is a state the frame renders:

- `loading` — the kind does not know yet. Never the "no counterpart" copy,
  which would be a claim about the user's file that reverses itself.
- `unresolved { title, detail }` — the kind understands the tag but cannot
  resolve the ref here (no such exhibit on this branch; no pane at that path).
- `found { title, subtitle?, badge?, href?, render(width, height) }` — how to
  paint it at the canvas's logical size, what the frame's tag says ("/agents ·
  App screen"), and, for a counterpart that is a page, the URL that opens it on
  its own (Present's new browser tab).

`RealAppSource` maps that onto the canvas's `FrameResolution` (the tag is
`badge ?? title` plus `subtitle`). The kind's `target` prop is everything after
the first colon; it is not named `ref` because that collides with React's
`RefAttributes` on a `ComponentType`.

## The four visible states

| State | Decided by | What the reader sees in the frame |
| --- | --- | --- |
| no tag | the parser | "does not say what it is a mockup of" + every declarable kind's example line |
| malformed | the parser (also a `problems[]` entry on the card and the pane's banner) | the raw line, the reason, the syntax, the known kinds |
| unknown kind | the dispatch fallback (`UnknownKind`, in `slots.tsx`) | "nothing in this worktree shows a `<tag>:` counterpart" + the known kinds |
| unresolvable ref | the kind itself | the kind's own sentence (exhibit: missing / ambiguous; route: no app / no pane) |

The example lines come from the registry (`useCounterpartKinds()`), never from
a hardcoded pair, so a new kind documents its own syntax by existing. The
fallback lives in `slots.tsx` rather than its own file because it reads the
registry it falls back from — a fallback file importing the slot while the slot
imports the fallback would be an import cycle.

A missing or malformed declaration also carries a `launch` (the canvas's
`FrameLaunch`, built in `web/components/declare-launch.ts`): on such a
prototype the rail's Compare with Real app opens a launch popover whose agent
finds the real counterpart and declares it (adding an exhibit first when the
component has none).

The declaration is one-directional — the prototype names its counterpart.
Prototypes are host-global and outside git while kinds and their catalogs are
per-worktree, so the lookup can only ever happen at runtime, and "this worktree
has no such thing" is an ordinary answer, not a fault.

## Diffing the mock and the app from outside: `e2e/compare-diff.ts`

The canvas puts the mock and the real thing side by side for a person. The
`compare-diff` script does the same for an agent, and then subtracts one from
the other:

```bash
./equin run plugins/apps/plugins/prototypes/plugins/compare/e2e/compare-diff.ts \
  --name proto-1786877040-3k6f [--width 1440] [--options theme=launch,palette=azure] \
  [--scene menu] [--out "$EQUIN_SCRATCH/mist"] [--fail-above 5]
```

It opens the prototype's canvas on the deploy this checkout built, adds the
Real app frame (Compare with Real app), waits for it to resolve, sets the canvas to 100% through the size & zoom chip
(so a pixel of the mock is a pixel of the app), and photographs both frames at
the one canvas size. `--width` takes any width: a size preset's width picks
that preset, any other (700) is Responsive with the browser window sized
until the frames come out that wide, at the declared size's height; without it the canvas stays at the size the
prototype declares — `window` (the default) is photographed at Laptop, since
a headless run has no viewer's window — or, for a `responsive` prototype,
Responsive with the browser window sized until the frames come out at
Laptop's size. It writes
`<out>-mock.png`, `<out>-app.png`, `<out>-diff.png` and
`<out>-side-by-side.png`, logging the differing-pixel ratio and a per-cell
heatmap. `--fail-above <pct>` turns the ratio into a verdict; without it the
run is a transcript tool.

The mock is photographed at its authored defaults unless `--options` names
the variant. The values are judged against the page's declarations by the
same rule the server applies to a frame URL (an undeclared name or value
refuses the run). **The picks belong to the run**: the canvas is opened with
frame A on them as its own picks — the pane URL's `;variant=` (canvas
`openCanvas(page, name, { picks })`), every option not named on its default —
so the prototype's ONE shared picks record (what the user, or another run,
picked) never reaches frame A and is never written. Two runs on one mock at
once, from any worktree, each measure their own variant. The mock's document is then
checked on its `<html data-*>` (and each color option's `--<name>`) before
anything is measured: an option showing another value than the run's pick or
default fails the state (`FAIL [<state>] the mock shows the picked options —
theme=dark, wanted light`) instead of measuring it under a label it did not
measure. A measured state prints `options shown:`, read off the mock's
document.

**A run measures every declared state of the mock.** Without `--scene` it
opens the start (the page with no fragment) and then each scene the document
declares (`<meta name="prototype-scene">`: a view, a menu open, a step of a
flow), each in a fresh canvas session, and runs the whole comparison on each
— setup, metrics, coverage, pictures — writing `<out>-<state>-*` and naming
each verdict line `[<state>]`. A mock that draws several views (a sidebar of
Listen / Inbox / Explore) is measured on each, never on its default alone.
A mapping that does not measure some declared states names each either in
`measuredElsewhere` (`{ "scenes": [...], "mapping": "<repo path>" }`: another
mapping of the same prototype measures them — one mock, two panes; the run
checks that mapping exists, maps this prototype and neither hands them off
nor decides them away) or in a decision on the view (`on: "view"`, below).
They are not opened, and each is printed as `not opened here` with why.
Every `scene` in a mapping (a part's, `appSetup`'s, `sampleContent`'s, a
decision's)
names a declared state the same way: a scene's name, or `start` for the page
with no scene — so a part only the start draws is `"scene": "start"`. A declared scene no `appSetup` step
applies to is compared in the state the app opens in, and the run says so.
A state the run cannot measure (the mock not on its scene, a setup step that
does not reach its state, a seed that throws, the counterpart not resolving)
fails under its own `[<state>]` line and the run goes on to the next state:
the verdict stays red, and every other state is still measured. A setup step
is the state's to fail, never the run's: `runAppSetup` answers a typed
outcome (`done`, or `failed` naming the step and why), whatever stopped the
step — a selector matching no one element, a goto refused, a click timing out
on an element another one covers. A Playwright timeout is told by the last
thing its call log says kept it from acting (`FAIL [home-ml] every app setup
step reaches its state — app setup click <sel>: locator.click: Timeout 5000ms
exceeded. — <div class="fc-deck-modes">…</div> intercepts pointer events`);
any other error keeps its stack.

**Every state starts from the same data.** A setup click can save the user's
durable data — a DataView's Properties, layout or quick filter are written to
its config at once. Before each state after the first, the run restores every
write its earlier states made (`Harness.restoreWrites`, the agent-write ledger
the run's start and end already revert; `e2e/state-runs.ts`), so a state's
`appSetup` reaches its state from the app's defaults (turning fields on for
one scene never reaches the next), and a `--scene` run starts from the same
data as a full run. A setup step never has to undo another state's.

`--scene <name>` (or `--scene start`, the page with no scene) opens that one state only — frame A's `;scene=` — for
iterating on it; it checks the mock's `location.hash` is that scene's
fragment before the capture, and an undeclared name refuses the run. The app
gets to the same state through the mapping's `appSetup` steps for that scene
(below), so an open menu or popover is measured and photographed open on both
sides. A `--scene` run lists the declared states it did not measure, and
under `--fail-on-metrics` it FAILS "every view of the mock is measured": the
verdict on a mock is a run without `--scene`.

### Views the mock reaches and nobody declared: `<out>-views.json`

A view the mock holds in its own state (React's, with no fragment) cannot be
opened by any run, and before this nothing said it existed: such views were
never compared, and the run read as complete. So a run
without `--scene` also **explores the mock** (`e2e/views.ts`), on its own
content URL in a page of its own at the size the states were compared at
(never the canvas, never the picks record):

1. it reads the element kinds (coverage's ancestry keys, the mapping's
   `sampleContent` and its decisions on the mock left out) of every declared state;
2. from the start, it clicks each kind of clickable element — a button, a
   link, a clicking role, anything styled `cursor: pointer`: every instance
   of a kind with up to 12, the first 3 of a kind with more (a list's rows),
   at most 120 clicks — reloading between clicks, each a real pointer click
   (pointer events first, so a menu opening on pointerdown opens) at the
   visible centre of the clickable, found in the same evaluate that finds the
   clickable (never a mark on it: a mock that remounts its buttons
   several times a second drops a mark before the click); a clickable another
   element is drawn over is listed `NOT CLICKED, unreachable` and gated like
   the budget. It opens the URL the mock's document was **served** at (its
   navigation entry), never its location now, which a page may rewrite;
3. a click whose state draws element kinds **no declared state draws** reached
   a state the comparison cannot open: printed as `NOT DECLARED <n>: click
   "<words>" → <kinds>` (clicks reaching mostly the same new kinds are one
   state); the fix is a scene in the mock (`prototypes/CLAUDE.md` § Scenes),
   which the next run then measures.

Under `--fail-on-metrics` each of these is a FAIL: a state reached and not
declared; a declared scene drawing exactly the start's kinds (its fragment is
not read at load, so the start was measured under its name); clicks the
budget left out (the mock explored in part); a click opening another document
of the mock's own (no scene of this one can declare it). A link out to
another site is listed, not followed.

**Its limits**, also printed: it explores one click deep, from the start only,
and it tells states apart by the element kinds they draw — a view made only of
kinds a declared state already draws (another tab of the same list, other
rows) is not told apart. It finds the views a mock forgot to declare; it is not
a proof that every state was compared.

The pixel diff is salient by construction — a surface one shade off passes
it — so colour is reported separately, with the colours named: the dominant
colours of each half and the ΔE to their counterparts (the background first),
the mean colour of each region, and the luminance profile across rows and
columns. That is `<out>-colors.png` and the "colour report" block in the
transcript; `--delta-e` sets the drift line (default 5).

**Neither judges chrome when the content differs** (the mock's sample rows vs
the app's real ones): the differing-pixel ratio is the content's, so a heavier
weight, a muted colour, a narrower box or a missing rule hides in it. Chrome is
judged per pair by the matched areas and their verdicts (below), and value by
value by `--metrics`.

A prototype that declares no counterpart refuses the run before the browser
launches, naming the file to edit (`~/.equin/apps/prototypes/<id>/index.html`),
the line to add to its `<head>` (`<meta name="mocks" content="<kind>:<ref>" />`)
and where the kinds and their examples are listed.

**It drives the canvas, it does not re-implement it.** The script never reads
the `mocks` tag and names no kind. It finds the two frames through the
canvas's published DOM contract (`canvasFrameSelector` from `canvas/core`):
frame A of kind `prototype` is the mock, the frame whose kind is
`REAL_APP_SOURCE` is the app, and `data-canvas-frame-status` says when the app
frame has resolved (on `unresolved`, the frame's own text is printed as the
reason). An `e2e` script may import a plugin's `core` and `e2e` barrels but
never its `web`, which is why the source id lives in `core/`.

### Part metrics: `--metrics <mapping>`

The pixel and colour diff say where the frames differ; the part-metrics pass
(`e2e/part-metrics.ts`) says by how much, per part and property:

```bash
./equin run plugins/apps/plugins/prototypes/plugins/compare/e2e/compare-diff.ts \
  --name proto-1792667077-4bakda --options header=split,layout=list --width 700 \
  --metrics plugins/apps/plugins/sonata/plugins/library/e2e/proto-1792667077-4bakda.parts.json \
  [--metrics-tolerance px=0.5,de=3,weight=0,opacity=0.01] [--metrics-only] [--fail-on-metrics]
```

A **mapping file** kept with the app (`<app>/e2e/<proto>.parts.json`) holds
what the run cannot work out: its `parts` entries (property-by-property
measurement, and what coverage counts as measured), `seeds`, `appSetup`,
`sampleContent`, `match` corrections, `decisions` and `measuredElsewhere`. Pairing the two sides
is the matcher's (below): an entry is a pin, never the only way a part is
compared. An entry maps a mock CSS selector onto an app element — the mock
stays unconstrained, the app side is named by the hook the real element
already carries — one way:

- `part` — a DataView or pane part (`data-part`): the closed
  `DATA_VIEW_PARTS` from `data-view/core`, or `pane.header` / `pane.title`;
  anything else refuses the run.
- `slot` — a shared primitive (`data-slot`, the shadcn convention the ui-kit
  primitives set: `dropdown-menu-content`, `dropdown-menu-item`,
  `popover-content`, `dialog-content`, `button`, …; and `segmented-control` /
  `segmented-control-item`, `toggle-chip`, `badge`, `slider`). An open set the
  primitives own: a primitive a mock needs measured stamps its `data-slot`
  once, in the primitive.
- `app` alone, with a `label` — any selector: the app's own class
  (`.studio-composer`) or a role plus accessible name
  (`[aria-label^="Size:"]`).

Beside `part` / `slot`, `app` replaces their default selector (the active
segment: `[data-slot="segmented-control-item"][aria-checked="true"]`). The
rest: `mock` (selector), `nth` / `appNth`, `when` (only
measured under these mock picks — `{ "layout": "list" }`; names and values
must be declared options), `scene` (only measured in that declared state: a
scene, or `start`), `hover` with `hoverTarget` / `appHoverTarget`
(the closest ancestor to hover — a selector, or a part name on the app
side), `props` (properties or the groups `box`, `padding`, `gap`, `type`,
`border` (the four widths, style, colour, radius), `border-width`, `paint`,
and `children` (below); default all), `label` (to tell two rows of one part apart)
and `note`. The file is zod-validated before the browser launches.

Measurement artefacts are normalised on both sides: `box-shadow` drops
invisible layers (alpha 0 — Tailwind's `rgba(0,0,0,0) 0 0 0 0` ring
placeholders) and reads `none` when none is left; `border-radius` is the
effective one, clamped to min(width, height)/2, so any pill compares equal.

An optional top-level `appSetup` (names and values in `when` must be declared
options; a step's `scene` must be a declared state: a scene, or `start`) runs the steps matching
the effective picks and scene IN THE APP, in order,
after the settle and the picks check and before the measurement and the pixel
capture (also under `--metrics-only`), so both see the same state. A step is
one of:

- `{ "when"?, "scene"?, "goto": "<in-app path>", "note"? }` — moves the framed app to
  that path, its query (the embed flag) kept, and waits for it to load and go
  network-idle. **How to reach a view**: a DataView's active view is part of
  its pane's URL under the DataView's own id (`;view.<dataViewId>=<viewId>`,
  data-view's "Addressable views"), so `"goto": "/sonata;view.sonata.library=all"`
  opens the All table whatever this device picked last. A framed counterpart only — an inline exhibit has no URL.
- `{ "when"?, "scene"?, "click": "<selector>", "note"? }` — clicks in the app document;
  the selector must match exactly one element that a click reaches (not
  covered by another), or that state fails unmeasured.
- `{ "when"?, "scene"?, "type": "<selector>", "text": "<words>", "note"? }` —
  types `text` into that one field key by key, as a person types (a search's
  query, which no URL holds), then waits for the app to go network-idle.
- `{ "when"?, "scene"?, "scrollTo": "<selector>", "in": "<the scroller>",
  "note"? }` — moves that one scroller down until the element is drawn (a
  windowed list draws a row only near the screen, so a click on a row further
  down matches nothing), then brings it to the middle, or as near as the
  scroller's ends allow.

**The data a state needs is seeded by the mapping, never by hand first.**
Setup steps only move through what the build holds, so a scene playing a
given deck, or a round at a given card, measured only on a build someone had
seeded beforehand; on any other its clicks matched nothing and the state
failed unmeasured. An optional top-level `seeds` list names, in order,
`{ "module": "plugins/<…>/e2e/<name>.ts", "scenes"?: [...], "when"?, "note" }`
(no `scenes`: every state this mapping measures; a scene in
`measuredElsewhere` is refused — that mapping seeds it). The module's default
export is a `MappingSeed` (`{ what, run({ state }) } satisfies MappingSeed`,
from this plugin's `core`): no top-level effects, it throws when it cannot
seed, and answers a line saying where it left the build. The run imports it by
path and calls it **before each state it applies to opens its session**, so
the app loads on the seeded data — once per state, since a state's setup
may spend it (a round answered). Printed `seed: <what> — <line> (<note>)`; a
seed that throws fails that state unmeasured (`the mapping's seed <module>
runs`), never a measurement of a scene missing its data. A seed writes the
deploy's data: a run whose mapping seeds is refused before the browser
launches unless it targets a worktree deploy (never main, never a public
site), and `openDeployDb` refuses main again. A script that seeds the same
data by hand imports the module and calls `run` (Flashcards'
`qa/e2e/ml-sample.ts` over `ml-sample-seed.ts`, `round/e2e/compare-seed.ts`
over `compare-scene-seed.ts`).

The app settles after each (load, two frames, 500ms) and one line
`app setup: goto <path>` / `app setup: click <selector>` is printed per step.
Example: `"appSetup": [{ "when": { "layout": "list" }, "goto":
"/sonata;view.sonata.library=all" }]`. An open menu: the mock's `menu` scene
and `{ "scene": "menu", "click": "<the menu's trigger>" }` — its
portalled content is in the app's document like any other element, measured
by its `slot`.

After the settle and the picks check, before the capture, each side is
measured in its own document (the mock's iframe; the counterpart's iframe, or
the frame screen for an inline exhibit): frame-relative box, padding, row /
column gap, font size / weight / line height / family / tracking /
case, top-left radius, border width / colour, colour, background, shadow,
opacity — resting entries in one evaluate, then each hover entry alone.

**Type and ink are the words'.** Font size, weight, line height, family,
tracking, case and `color` are read off the element that draws the entry's
words — the parent of its first drawn text node holding a letter or digit
(a symbol run before it, the mock's `♪` logo or `⌂` nav glyph, is drawn in
whatever fallback font has that glyph, so it is passed over; a part drawing
only symbols reads its first symbol run), a ligature icon (one 4+ character
token drawn within 1.5em, the mock's Material Symbols) skipped — not off the
entry's box: a chip's label span, whatever the badge box says.
An element drawing no words (an icon button) is read off itself and its
family reads `(no words)`. A `line-height: normal` is resolved to the px it
lays out (one line of the same words in the same font, a hidden probe: the
font's ascent, descent and line gap over every fallback it uses) and printed
`18.4 (normal)`, so it compares as a number against the other side's. `<out>-metrics.json` names, per type row, which
element each side read (`wordsFrom`). **The family is the rendered one**:
the platform font Chromium drew the words in (CDP
`CSS.getPlatformFontsForNode`, the font with the most glyphs), so a stack
whose first family never loaded reads as its fallback; families compare
case-folded with a variable-font suffix dropped (`Inter Variable` = `Inter`).
Each side is measured with its frame's scripts paused (a `debugger`
statement, resumed after the font read): a page that re-renders between the
measurement and the CDP read would replace the element it read (as a mock that
re-renders on every clock tick does). Coverage
counts the element kinds the measuring pass read, never marks left on the
elements, for the same reason. A hover entry and an `appSetup` click are
Playwright actions on a locator that re-resolves the entry's selector at each
attempt, never a mark: a remount between finding and acting re-finds it.
**Every off value names what sets it in the app** (`e2e/value-source.ts`).
In the same pause, the app side reads each entry's winning declaration per
property in one pass over the page (`e2e/cascade.ts`: each rule that may set it
carries a marker property for the time of the read, so Chromium's own cascade
says which rule wins on every element at once; CDP's
`CSS.getMatchedStylesForNode` matches all ancestors again per element and cost
minutes a view, so it only checks this one, in `e2e/cascade-check.ts`): the
matched rules in cascade order and the style attribute, `!important` ones by their own order (the style
attribute's, then the earliest layer's, then unlayered); type and ink off the
words element; an inherited property from the nearest ancestor declaring it,
`inherit` handing over to the next one; a border's style and colour off the
widest side, the one measured. Of a shorthand it takes the part that sets the
measured longhand (`padding: var(--py) var(--px)` → `var(--px)` for
`padding-left`; `border: 1px solid var(--border)` → the colour). It follows
each `var(--x)` through its own declaration, resolved where the declaration
reading it sits, the fallback taken when the var is not set, and
`currentColor` through `color`. Each var is looked up in the checkout's token
groups (every `defineTokenGroup`, committed or not, read statically by
`plugin-meta/token-usage`). Under each `✗` row it prints one line:

```
model menu  padding-top  6  4  -2  ✗
            ↳ app padding-block: var(--space-xs) (.part-menu) → token --space-xs (group "density", plugins/ui/plugins/tokens/plugins/density/core/group.ts) — a theme setting: change it in the theme (it moves every part reading it), or read another token
```

- `→ token --x (group "g", file)` — the value is that token, set by the theme
  (`:root`, `.dark`, `[data-theme-scope]`, a `[data-color-scheme]` carrier): a theme setting. Changing it moves
  every part reading it; a part reading the wrong token reads another one.
- `→ token --x …, but set here by the app's own CSS (<rule>: <value>)` — a
  hand override of a token: the theme does not decide this value.
- `→ computed from --a, --b (group "g") — no token holds this value alone` —
  an expression over tokens (Tailwind's `px-2.5` is `calc(var(--spacing) *
  2.5)`; a type role is `max(…, var(--line-height-control) * …)`).
- `→ no token — a gap to file, unless the component drawing it takes the
  value from its caller` — a literal, or vars no group declares (a width or
  height literal reads `a layout rule`). A shared component may draw it from
  a prop or a contribution field (an app's brand tile is its `Apps.App`
  `mark`): read the plugin owning the named rule before filing.
- `no <prop> declared` — the browser's or the reset's default (Tailwind's
  `@layer base`, a `*` rule): a gap; for a width or height, the layout.

**The line names the element that decides the value, not only the one
measured:**

- **Drawn by an ancestor.** An element with a clear fill shows its nearest
  filled ancestor's; one with no border on a side shows the border of an
  ancestor whose same edge it sits on (within 1px). The line then reads
  `this element draws no background-color (none declared): what is seen is
  drawn by its ancestor div.bottom-bar-region — background-color:
  var(--bottom-bar) (…) → token …` and says to point the entry's app side at
  that element: the player band's fill is
  its bar wrapper's (`bottomBar`), a flush sidebar's rule is its container's.
- **A height or width a bound holds.** When the box sits at its `min-` /
  `max-height` (or width), that declaration is the source: `the min-height
  holds it (content 18 + padding 4+4 + border 0+0, its content needs less):
  min-height: var(--row-h) …` (a tree row at its density height). With no
  size declared it reads `no height declared: its content sets it — content
  20 + padding 6+6 + border 1+0`: judge the children and the padding.

A gap is a token or part setting the theme lacks: file it, never hand CSS.
`<out>-metrics.json` carries the same `appSource` on every entry row, ok or
not. Drawn-children rows (gaps, a child's type) and `x` / `y` name no source:
they are the layout of several elements, not one declaration.

Colours go through relative colour syntax to sRGB and compare as the
harness's `deltaE`, the worse of the two composites over black and white (so
alpha counts). A selector that matches nothing (or fewer than `nth`)
on either side fails the run; the other entries are still measured and
printed, so one missing part does not hide the rest. `--metrics-only` skips the pixel and colour
diff; `--fail-on-metrics` turns any value outside tolerance that no decision
covers into a FAIL (`every value off is decided`).

#### The report: causes, areas, since last run (`e2e/report.ts`)

The full table (part · prop · mock · app · Δ · ok, the `↳ app` source under
each off row) runs to hundreds of rows, where one caption grey repeats dozens
of times and a real difference is one line among 188 — so it is written to
`<out>-metrics.txt`, and the transcript prints per state:

```
values off:   436 of 1084 (raw) — 212 differences once rows sharing one cause are one line; the full table: <out>-explore-metrics.txt
since last run (2026-12-20T14:30:20.230Z): 436 still off
by area:
  sidebar     46 differences (47 values off)
  main        147 differences (362 values off)
  bottom bar  24 differences (27 values off)
differences (most repeated first in each area):
  across areas:
    ×39  color  #6b6b76 → #a3a3ad (ΔE 21.7)  — stat tile › 2 text "songs", stat label, … +35 more  [main, sidebar, bottom bar]
  main:
    ×12  padding (all sides)  18 → 12 (-6)  — heatmap panel, artists panel, housekeeping panel
      ↳ app padding: var(--pad-card) (.p-card) → token --pad-card (group "density", …)
  sidebar:
    ×2  height  15 → 18 (+3)  — sidebar › 7 box span.badge, inbox count
```

- **One cause, one line.** Off rows sharing a property, a mock value and an
  app value are one difference, counted (`×37`), naming the parts it touches;
  the `↳ app` source is printed when every row of it names the same one.
- **Positions are insets.** An entry's `x` / `y` are read from the content
  edge (inside border and padding — a padding difference is its own row) of
  the smallest other mapped part holding it on both sides (`e2e/positions.ts`;
  of two entries on one box the earlier holds the later; a hover entry holds
  none; a parent on the very same box is read from its edge), printed
  `y in <part>`, in the table too: a header 3px taller moves its own row, not
  every part below or inside it. A part nothing holds on both sides is read
  from the frame. A row's `relativeTo` in the JSON names the part.
- **Areas** are read off the mock's layout (`e2e/areas.ts`): from the body,
  children that tile their box edge to edge (no gap, no padding — chrome, not
  content) split it into bands — a narrow first column is the `sidebar`, a
  short first / last row the `top strip` / `bottom bar`, the largest band
  `main`, which splits again; a fixed panel (or an absolute one casting a
  shadow) is a floating area of its own (`floating panel`, or a full-width
  fixed `bottom bar`). Each row is placed by its part's centre on the mock.
  A cause in several areas is listed once, under `across areas`.
- **Since last run**: the previous `<out>-metrics.json` on the same `--out`
  is read before it is overwritten; when it measured the same prototype,
  state, picks, size and tolerance under this report's row meaning, rows are
  matched by part, property and (for a position) the part it is read in —
  fixed (named by the values they had), newly off, off and not
  measured before, off before and not measured now, still off. Iterate on one
  `--out` to see progress.
- **The raw count is always printed**: per state, and closing the run
  (`values off (raw): 704 of 2033 — start 175 of 630, …`, also a verdict
  note). The `--fail-on-metrics` FAIL line names the top causes.

#### Matched areas: every element paired, missing or extra (`e2e/matcher.ts`)

Mapping entries name the parts someone thought of; a mock's round Play disc
inside a mapped player bar and the app's bare ▶ icon button were never
paired, so their difference was never read. So every run (with or without
`--metrics`) also reads **each side's element tree** (`e2e/tree.ts`, in the
page: every visible element that draws something by itself — the coverage
pass's rule —, every element with a role a person acts on or reads by — a
button, a link, a heading, a field —, and every element holding two or more
of those; a wrapper holding one is passed through) and **pairs the two
trees** with a pure function, most reliable rule first. Each pair records
which rule made it:

| `how` | Pairs |
| --- | --- |
| `pin` | a mapping entry's two elements (hover entries aside), or a `match` correction |
| `region` | each of the mock's layout areas (`e2e/areas.ts`) with the app element on the same box (overlap ≥ 0.6): the app's layout need not tile for its sidebar to be found |
| `text` | the same words on both sides (case, accents and symbols folded: `≡ Queue` = `Queue`) |
| `name` | the same name where a side names it by `aria-label`, `title` or `alt` — the mock's `≡ Queue` pill and the app's icon button labelled Queue |
| `group` | repeated siblings (3 or more, one tag, class and hook): the groups pair (rows ×40 ↔ rows ×20; two unlike roles — a chip and an image — only when they hold a role in common, a plain box against any role) and their first instances are compared, the rest are the same part with other content and are neither missing nor extra — **as long as they draw nothing the compared ones do not**: a member drawing a place and look no compared element has (the artist line, the chip, the avatar the first row lacks) is paired too, with the other side's member of about the same size (the group's `also`) — the one saying the same words, else holding the same kinds of element, else drawing the most — until every look is compared. Where such a member sits, and where what it holds starts, is content and not judged; the rest of it is, like any pair's. A group split over several containers (a heat map's cells drawn row by row) joins the paired group of its signature under the same paired ancestor — the closest in size when several are. **Labels are not content**: when every member of one side's group pairs by its words or name (a nav list, a tag list, an icon rail), a member of the other side named the same way that nothing paired (the app's "Most played" view) is an item of its own — reported missing or extra, and never paired by position or contents (it, or what it holds); a member named otherwise (a heat map's cells, only aria-labelled, sharing the row labels' element) stays the group's content |
| `order` | inside a paired container, between elements already paired, the ones left pair in order — same role only, at about the same place in their containers (within 15% across, 50% down): the Play disc between Previous and Next pairs with the app's Play button between its own |
| `contents` | a container whose paired elements all sit in one container on the other side (the closest in size among those holding nothing else paired) |

**One box against two nested** (a bar the mock draws as its fill alone, the
app as a track holding a fill): a pair by `order` or `contents` of a plain box
whose other side is a chain of boxes — each the single wordless child of the
one before, inside it and as tall or as wide — pairs the box of that chain
painted closest to the lone box (fill ΔE, closer by more than 3); the track is
then extra. Two clear boxes paint the same, so the outer one stays.

Each rule but `pin` pairs only inside a pair already made (a node with a node under its
nearest paired ancestor's counterpart); `text`, `name`, `group` and `order` also only in the same region. Words
repeated in a scope (a tag name on every row) pair only when both sides
repeat them equally; words a button and its label both carry are the
button's. **What is left is reported, never guessed**: `missing` (the mock
draws it, the app not) or `extra`, the topmost element of each unpaired
subtree (its unpaired insides folded in, `(+N inside)`), unpaired repeated
siblings counted together (`×15`), as is one part drawn in several members of
a group (a source tag in every row's title). Not reported: a glyph or words inside a
pair whose other side draws them itself — a glyph where it draws an icon, words
where it says the same words, and nothing unpaired inside (the mock's own `▶` in its button,
the app's svg inside its labelled one), a wrapper on its paired ancestor's
own box, sample content (`sampleContent`). A leftover a `mock` / `app`
decision covers prints `[decided: <selector>]`.

The block, per state, per area:

```
matched areas (mock ↔ app; every pair in <out>-match.txt, both trees in <out>-match.json):
  517 mock and 642 app elements: 145 paired (pin 4, region 3, text 75, name 5, group 20, order 31, contents 7), 21 repeated group(s) …, 4 missing (4 not decided), 17 extra (17 not decided)
  bottom bar: 13 paired (region 1, name 5, order 6, contents 1) · 0 missing · 2 extra
    extra    span.text-caption "∞ YouTube autoplay · after …"
```

`<out>-match.txt` lists every pair by area with its `how` — read it when a
difference looks wrong: a wrong pair produces believable differences, and a
pair by `order` alone is the least sure. **Correct it in the mapping**, never
by hand-mapping around it — `match` (top level): `{ "mock": "<selector>",
"app": "<selector>", "note": "…" }` pins two elements (`nth` / `appNth`, which defaults to `nth`,
pick among matches), `{ "mock": "…", "app": "…", "split": true, "note": "…" }`
keeps them apart, `{ "mock": "…", "split": true, "note": "…" }` keeps the
mock element unpaired; `when` / `scene` as elsewhere. A correction whose selector finds no visible element in a state it applies to, or that contradicts another (two pins on one element, a pin a split forbids), fails the run (`every match correction finds its elements and holds`).

Under `--fail-on-metrics` a missing or extra area no decision covers is a
FAIL (`every visible area is paired, or decided`), counted in the gate.

#### A verdict per pair, and per area (`e2e/verdicts.ts`, `e2e/crops.ts`)

Each tree node carries its **look** (`tree.ts` `NodeLook`, read in the same
pass): its fill (none when clear or the same as under it — its own colour is
kept too, and compared when only one side's matches what is under it),
border, effective radius, shadow, padding, flex / grid gap and its in-flow
children, and — for what says words or shows a glyph (a button, a link, a
heading, a text, an icon; never a container, whose words are its
children's) — its ink (an svg's own fill or stroke, unless currentColor) and
its words' type (size, weight, line height with `normal` laid out, first
declared family, tracking, case). A box drawn by several
elements of its size (a card and the ring inside it) is judged as one, their
paint laid over each other. So is the page itself (the two documents' roots,
with every box painted over the whole of each): one more pair, in the `page`
area. Every pair is then judged **same** or **different**, by
aspect, each with its values (mock → app):

| Aspect | Compares |
| --- | --- |
| `shape` | whether it paints a box (a disc against a bare icon), and where both do: radius, border, shadow, fill present |
| `icon` | the glyph drawn — its own, or the one read with it (an icon button's svg); names folded (`play_arrow` = `play-arrow`), so `⌂ → home` is a difference: a stand-in glyph needs a decision |
| `label` | the words a person reads, numbers dropped (a count is content); a side named only by an `aria-label` says so |
| `colour` | fill, border and ink where both draw them, as ΔE against `--metrics-tolerance` `de` |
| `size` | width and height of what draws a box (not a text or a plain container); width only when the words agree |
| `spacing` | where it sits — from the paired element before it in its paired container (to its left on the line, else above), else from where that container's content starts, so a shifted ancestor moves nothing inside — padding where both paint the edge it is read from, the gap where both hold two or more in-flow children, and a container's **content inset** (where what it holds starts from its left and top edge, whatever wrapper pads it), said once on the container and never again on each element it moves; and its **order**: `order moved in Row` on each element outside the longest run of what its container holds that keeps its reading order on both sides (one element moved is one, never every one after it). No gap is compared after an element one side does not draw before it (a swap, said as the order, or a line wrapping elsewhere), nor one holding something one side draws alone (said as missing or extra); after an element whose own size differs on that axis the gap differs only when the pitch (start to start) differs too, so content narrower than its fixed cell, or a wider element in a flow row, says only its size |
| `type` | size, weight, line height, family (`Inter Variable` = `Inter`), tracking, case |

Geometry under 1px (or `px`, if larger) is layout rounding. A repeated
group's representative compares looks, never its sample words (`label` and a
text's width are skipped inside it); a pair whose look was not read (a tree
dumped before looks were) says `unread`.

The transcript prints, per state, **per area**: `same`, or `different` with
each differing part, how it was paired in `[ ]` (`[order]` is the least sure)
and its aspects — parts with the same elements on both sides and the same
aspects collapse into one, counted:

```
pair verdicts (mock → app, how each pair was made in [ ]; …):
  bottom bar: different (Play [order]: shape, icon; ≡ Queue [name]: shape, icon, label; …) — 13 pair(s), 3 same · 2 extra
    ✗ Play [order]  button.play "▶"  ↔  button[Play]
        shape    a box (fill #8b7cf6, radius 20) → no box
        icon     ▶ → play-arrow
        crop     <out>-pairs-bottom-bar.png #4
```

and the run closes with every state's area lines (`areas (mock → app; …)`).
`<out>-match.txt` holds every pair's verdict, same ones included;
`<out>-match.json` the verdicts with their crops. **Crops**: per area one
picture sheet, `<out>-pairs-<area>.png` (120 rows a sheet), a row per pair —
the mock's element (left) beside the app's, captioned `#n [how] name — same /
different: aspects`. Open it when a difference looks wrong: two unrelated
elements side by side is a wrong pair; correct it with a `match` pin or split.

A differing pair is a difference like any other: fixed, or decided (the
guide's step 7). Each aspect a pair differs in is one item to decide
(`e2e/pair-differences.ts`), except an aspect a mapping entry pinning that
pair measures by its values (every property the aspect needs among the
entry's `props`: `shape` the radius, border widths, shadow and background;
`colour` the background, border colour and colour; `size` width and height;
`spacing` x, y, padding and gaps; `type` the type group) — the value gate
decides those, never twice. `icon` and `label` are never values. Per state
the run prints `pair differences: N differing aspect(s) to decide — n
covered by a decision, m not`, the first undecided ones as `UNDECIDED <area>
· <part> [how] <aspect>: <what>`, and under `--fail-on-metrics` FAILS
`every differing aspect of a paired element is decided`; the gate counts
them.

What it cannot pair: the insides of an image, canvas or chart path,
pseudo-elements, and two elements nothing ties together — no shared words or
name, no paired neighbours to order them by (each is reported, one missing and
one extra). Tested on element trees dumped from saved Jukebox builds
(`e2e/fixtures/`, `e2e/matcher-fixtures.test.ts`).

#### What the run did not measure: coverage

**A view is measured when every visible element of every area was compared,
not when a mapping sampled it.** A mapping once compared four search-field
parts (96 values) of a view drawing 430 elements, and that view counted as
measured like any other. Counting only what a mapping names is no better: it
reads "4 of 50" on every view, so agents stop reading it. The matcher pairs
by itself, so the run asks it (`e2e/compared.ts`). Each visible element is:

- **compared** — judged in a pair (a pin, words, a group's member…), or read
  with one (a button's own glyph);
- **drawn like one compared** — an element of the same **place** (its chain of
  ancestors by tag, first class, hook and role) and **look** (whether it
  paints a fill, its border, corners and shadow, its words' size, weight,
  family and case, which svg icon it draws) is. The rows of a list stand for each other only where they
  look alike;
- **missing or extra** — reported as that, and gated as that;
- **NOT COMPARED** — none of these: nothing looked at it.

Why place and look: a repeated group is compared by some of its members, and
"the same part with other content" is a guess until the folded member draws
nothing new. The matcher compares more members until each look is
(`group`, above), so what stays uncompared is a member no counterpart fits,
or an element the page drew after the trees were read. **What the data
decides is left out of the look**, since each value would ask for a pair of its
own: a colour (a tag's dot, a heat map's cell), how many of one look a member
holds (its tags), which glyph a font draws (a mock's `▶`, a pictographic
word). One that differs only on a folded member is not seen — the known limit.

The **coverage** block (and `<out>-coverage.json`), printed by every run with
or without `--metrics`, says it per area, the uncompared named:

```
coverage (app) : 78 of 83 visible app element kinds measured (724 elements), 24 only missing or extra
    main: 660 element(s) — 98 compared, 480 drawn like one compared, 27 missing or extra, 55 NOT COMPARED
      not compared: div.overflow-hidden.part-reset ×55
```

- **N of M visible element kinds measured, on each side.** Every element of the mock
  that draws something by itself — its own words, an icon (an svg, or a
  ligature glyph of an icon font), an image, a form control, or a painted box
  (fill, border, shadow) — **on screen** (page-kit `onScreen`; the views'
  clicks aim at the same clipped box): `checkVisibility` with opacity and
  visibility; some part of its box left by every ancestor that clips it on
  its containing-block chain (content kept in the page inside a zero-width
  `overflow: hidden` pane is not drawn; a scroller with room cuts nothing,
  its content reachable); and, where that part is in the viewport, not
  covered at every one of nine hit-tested points (corners, edge middles,
  centre) by an opaque fill at full opacity — a dimming backdrop, a fading
  layer, an svg or an image hide nothing. A child covers it only by filling
  its whole box (a frame its body fills shows nothing of itself; a grid's
  gap lines between filled cells still show), and never its border, outline
  or shadow. An element taking no pointer events, or whose shown part is out
  of the viewport, is not hit-tested; a ::before / ::after on an owner with
  no box of its own still counts; a word in a transparent ink draws nothing;
  an element scrolled below the fold still
  counts, so it is mapped too. Grouped
  into **kinds** by ancestry (`div.bar > button.tool > span.ms`, its
  instances counted together). A kind is measured when every visible instance was compared or
  is drawn like one that was, or a mapping entry read it at rest: as its
  element (when the entry's `props`
  read each thing it draws — paint or border for a box, type or colour for
  words, width or height for an icon, image or control), the element its words
  were read off (when `props` read type or colour), or one of its drawn
  children (below). A kind with an instance nothing compared is unmeasured
  whatever an entry read of another. A kind only a hover entry read is still
  unmeasured at rest. Pure wrappers draw nothing and
  are never listed: what they decide (spacing) shows in their children's
  places. Each unmeasured kind is printed with its count, what it draws and a
  sample of its words, the app's by the hook it carries (`data-part`,
  `data-slot`, `aria-label`): something the app draws that the
  comparison never looked at.
- **Unmeasured parts, largest first.** The kinds above, gathered into the
  parts a reader names: around each unmeasured element, the largest box
  holding no measured element, at most a third of the view (so an unmeasured
  column names its cards, not itself), instances of one kind counted
  together — `div.station-card ×6  220×140 at 260,96  14.2% of the view  4
  kinds "Lo-fi beats…"` (a list running below the fold reads `1.7× the
  view`). An unmeasured element that itself holds measured parts, or spans
  over a third of the view (a page wrapper with a fill), is a **container**:
  listed after the parts as `its own fill / border only`, its area not
  counted. The first 8 per side are printed (every one in
  `<out>-coverage.json`), and the FAIL line names the largest. Each stays
  unjudged until a pin pairs it, an entry maps it, or a decision covers it (below).
- **Sample content** the mapping leaves out on each side, with its note (`sampleContent`,
  below) and how many elements it took out.
- **Not readable**: `::before` / `::after` that draw (no selector reaches a
  pseudo-element), and cross-origin stylesheets whose `:hover` rules are
  unknown.
- **Hover states**: the kinds a mock `:hover` rule restyles, and which a hover
  entry measured hovered. Listed, not gated (a hover entry per rule is a lot of
  mapping for transient looks; the list is how a reader knows they were not
  checked).
- **States**: coverage is per state (the start and each scene, all opened by a
  run without `--scene`) and per `--options` pick; the views block (above)
  says which states the run did not measure and which the mock reaches
  undeclared.

**Under `--fail-on-metrics` an unmeasured kind on either side is a FAIL**,
naming the areas left thin and what in them; without it the run
notes them. The fix is a `match` pin pairing the element with its
counterpart (which compares it), or a decision when only one side draws it. A
kind only missing or extra fails as that, never twice. Hover states are listed but not gated —
they need their own entries, and the list says so. Declared states not
measured and states the mock reaches undeclared are gated (the views block).

`sampleContent` (top level of the mapping: `mock`, optional `app`, `when` /
`scene`, a required `note`) names the sample content — the mock's `.tile img`
(the picsum pictures) and the app's own pictures in their place — and only it: the matched elements leave coverage, **never their
descendants**, so a badge drawn on a sample picture, the tile's corners and
its fill stay chrome to measure. There is no other way to drop a kind from
coverage: a mock element the app does not draw is a difference (map it; its
app side matching nothing fails the run), and a mock that no longer says what
the app should be is updated. What one side draws and the other does not is a
decision (below).

**The run closes with what it left off the mock**, after every state: per
state, its unmeasured parts (largest first), its open items, and the token
groups its theme leaves at their defaults (below) — the list a report covers,
one line each. Agents stopped on a coverage FAIL that listed element kinds,
and their worst misses were in parts they never mapped; this names the parts.

#### A decision for every difference (`e2e/decisions.ts`)

A difference the run will not see fixed passes only as a **decision** in the
mapping's `decisions` list — one closed set of kinds, each backed by a record
the run checks in main's database (read only: a worktree's database is a fork
as old as the worktree):

| `kind` | Backed by | Set by |
|---|---|---|
| `primitive-gap` | `task`: an open task in the UI Design supervisor's tree, and `tried` (below) | an agent |
| `deferred-app-work` | `task`: an open task | an agent |
| `tool-limit` | `task`: an open task in the Harness supervisor's tree | an agent |
| `app-better` | the user's own word (below), and `better`: in which way | the user |
| `mock-placeholder` | the user's own word (below) | the user |
| `user-decided` | the user's own word (below) | the user |
| `open` | nothing: written while nobody has decided; always fails the gate | — |

**A primitive gap has to stand up to what the run knows** (`e2e/gap-claims.ts`).
It claims no setting and no shared part draws the difference; an open task
only proves someone filed it (20 player-bar differences once passed on one,
while `PrimaryActionLook` drew the disc). Each difference it covers is traced
like an open item: its stamps say which call of the app renders it, read in
the source the app was built from (`e2e/call-sites.ts`), and which file writes
the element. Then:

- **refused, whatever the entry says**, when it is the app's own: the glyph or
  words its call passes, the gap or place its own container gives, a tone,
  type role or part it picks while another holds the mock's value, its own
  markup reading no setting; or another plugin's element, no shared part;
- **refused until answered** otherwise: the entry's `tried` names the part
  drawing it (one the app calls around it counts only when it draws with that
  part), that part's own settings for the property (the tokens no other
  shared part reads), and each setting the value reads, with what it
  lacks: `"tried": [{ "part": "primitives/icon-button", "lacks": "…" },
  { "setting": "--primary-action", "lacks": "…" }]` (`setting` takes a list
  too). The refusal quotes the part's description, where a look it already
  has is named. An off value (`on: "value"`) answers for the settings it reads; a
  `mock` / `app` selector for at least one name. A name that is no shared part
  or theme token is refused;
- **refused as not checked** when the element re-rendered before it was read,
  or the source at its stamp is not the one built.

A refused entry is unbacked: its pair differences go to the next decision
holding them, else are undecided again and join the open items. Claims are
judged when the run closes, so a state's own lines still count them covered.
A view and a token group are never a primitive gap.
**Limits**: whether a part's variant fits is not read, so what a part `lacks` is
the agent's word (printed with the decision); ui-kit's own settings are not
told apart (its stylesheet reads every token); an element no build stamp
reaches (a library's own) asks for one name only.

The user's own word is one of:

- `decision`: a `dec-…` they answered — their latest pick, or their latest
  note when they picked no option. A note may be a question, so the run
  prints it beside the decision, as it does a note written after the pick
  (which may overrule it): cite a decision only when it does decide.
- `said`: `{ "conversation": "conv-…", "words": "…" }` — when they decided in
  a conversation: their words, verbatim (3+ words, from one message), and
  where they typed them. Checked by the rule behind `add_task`'s
  `user_request` (task-request's `findSaid`): a message the user typed there,
  or the part of the launch prompt a person typed; an event, a supervisor's
  brief, a picked element's or page's text the app
  put in the message, an app template or a question's options
  never count. Not found, the
  decision is unbacked and the line says what was missing. A quote proves
  they said it, not that it is about this difference: `reason` says that.

Every decision has a `reason` (printed on every run), optional `when` picks
and a `scene`, and is `on` one target:

- `view` (`scene` or `scenes`) — declared states the run does not open.
- `mock` / `app` (a selector) — what one side draws and the other does not;
  its whole subtree leaves that side's coverage.
- `token-group` (`group`) — a group the view reads at its schema defaults.
- `pair` (`aspect`: one or a list; `against`: the verdicts it was decided
  against, as the run prints them — `radius 22 → 0`, `⌂ → home`; optional
  `area` and `parts`, the part names the verdict prints or a collapsed
  part's element, `span.ico`; absent, any part, in the area if named) —
  covers each differing aspect in its scope whose verdict is one of
  `against`. Verdicts compare as a reader reads them: a spacing's reference
  (`after Previous`, `from the top of X's content`) and a bracketed `(ΔE …)`
  or `(+3)` are dropped, and numbers agree to 1px (`114.1` = `114.2`);
  words and colours compare exactly. One entry decides one cause — one
  change on many parts, or one area's aspect — so the list stays tens of
  lines.
- `value` (`parts`: row keys as the report names them; `prop`: the row
  property, or a list — the sides a merged line names, `["padding-right",
  "padding-left"]`, never a family, which would claim sides never off;
  `mockValue`, `appValue`: what it was decided against — copy the row's
  `key`, `prop`, `mock` and `app` from `<out>-metrics.json`: the transcript
  and the table clip long values) — covers each off row
  of those parts and property whose mock value (to the half pixel) is the
  recorded one; a user's kind also needs the recorded app value (the user
  approved one look). A covered cause's line ends `[decided: decisions.3
  primitive-gap]`.

**A decision goes stale**, and fails the run (`every decision holds`): its
backing fails (the task done or dropped — expired —, outside its
supervisor's tree, a decision with no answer, words the user did not type
there, an id main does not hold);
the difference is gone (`resolved`: within tolerance, the theme sets the
group now — remove it); the mock's value changed (void, every kind); the
app's value changed under a user's kind (void; a task's kind stays, with a
note to update `appValue`); its target matches nothing in any state it
applies to (`orphaned`) — nothing of it on screen, by the coverage rule above:
a target clipped away or covered whole matches nothing; a `mock` / `app` decision whose every element the
matcher (below) now pairs by a pin, or by its words or name with an element of the same role (`resolved`: the
other side draws it — remove it, or split the pair if the pairing is wrong;
a pair by position alone does not count); a `pair` decision whose scope
is judged only on a run that measured every view (no `--scene`, no view
failed): one whose scope holds a differing aspect no decision covers, on a
part it names (or covers elsewhere), while a verdict it records is seen
nowhere (`void, the verdict changed` — decide it again); whose verdicts are all seen nowhere (`resolved` —
remove it; one of several: `resolved in part`, drop it from `against`), or
whose area and parts pair nothing (`orphaned`). A decision applying to no measured state (a
`--scene` run elsewhere) is listed `not checked`. A decision whose backing
fails covers nothing, so its difference also fails where it is measured.

**The gate**: a pass needs every view measured or decided, every visible
kind measured or decided on both sides, every off value covered, every
differing aspect of a paired element covered, every token
group set or decided, no open item (`no open item is left`), no stale
decision, and no other check failed (a state not measured, a selector
matching nothing: the gate line counts them). The closing `decisions` block lists every decided difference by
kind with its reason and backing, the open items, the stale ones with what
to do, then `gate: pass, clean` / `gate: pass, with N decided differences` /
`gate: not a pass — …` (also a verdict note). The raw count of values off is
still printed beside it.

**What nobody decided: open items, one per fix** (`e2e/open-items.ts`): the
run closes with `open items: N item(s) for the M differing aspect(s) of
paired elements nobody decided`. An item is ONE change to make or ONE component
to edit (which can take several edits), never a look shared by unrelated parts: every open difference is
traced to the app element deciding it (its owner component from the lineage
stamps, the declaration behind each value, its theme scope's token values)
and grouped by the change that would close it, the first of these that fits:

- `use tone="faint" instead of tone="muted"` — the words read one ink where
  another holds the mock's colour;
- a type role: pick the role that holds the mock's type, or set it in the theme;
- a part setting that holds the mock's value while the element does not read
  it (`--part-card-shadow`: this element is not drawn by the shared card);
- `in the theme, set --x to …` — only when every open difference reading the
  setting wants the same value. A step of the spacing scale is never set for
  one part. The advice sees open differences only: parts already matching
  that read the setting move too, so run again after it;
- else the component drawing it: the app's own markup, or a shared part (use
  a setting or variant it has, or file a primitive gap). A token that already
  holds the mock's value is named on the line;
- an icon or words to change, per area; a pair where an offset is only its
  container's inset seen from the other side; an element gone before it could be traced.

Items are ordered by what shows: the share of the view that looks different
(`[2.3%]`), counted in the state where it shows most, a repeated
group by its instances in view. The first 10 are
printed in full, the rest one line each; `<out>-open-items.json` holds all of
them, each with its differences, `<out>-pair-differences.json` every
undecided aspect.

**To paste**: each item is also one `open` entry (every part named: an entry
is never open-ended), in the same order, in `<out>-open-decisions.json`. `--add-open-decisions` writes
them into the mapping's `decisions`, replacing the entries an earlier run
wrote under the same picks (their reason starts `not decided: ` or `not decided (open item N): `, so
reword its start to keep a note of your own). An `open`
entry written by hand stays, and so does every other decision; what a kept
entry holds is written in no other. An entry covers every combination of its
parts, aspects and verdicts, so a difference an earlier entry already holds is
left out of the later one: there can be fewer entries than items
(on a run measuring every view only — a `--scene` run,
or one where a view failed, would miss the others: it FAILS instead): open
items, never an invented decision. A run under
picks (`--options`, a forced scheme) stamps them `when` those picks: another
variant draws other verdicts. Then decide
each (a kind, its backing, a reason), fix what it names, or correct the pair.

When a difference can't be fixed now: file the task (`add_task` to the
supervisor the kind names) and write the agent's kind, or ask the user with a
decision and write theirs once answered. Never a user's kind without their
answer, never an old note carried over as a decision: what nobody decided is
`open`.

Values neither side's DOM can say (an unnamed svg's glyph) print `?`, are
counted neither off nor ok, and are named in a verdict note.

#### Token groups the theme leaves at their defaults

A value no entry measures is never off, so a group the view draws with and
the theme never set passed silently (a run missed a chart's colour: the app
drew the schema's default `--chart-1` and no row pointed at it). After the
coverage block each state prints `theme groups` (`e2e/theme-groups.ts`):

- every token group the app's visible elements in its theme scope read — the
  vars in their matched rules (`@import`ed and adopted sheets too; the
  theme's own blocks are left out), their style attributes and svg paint
  attributes (`fill="var(--chart-1)"`), and each `style(--x …)` an `if()` or
  a container query dispatches on, each var's group read statically as for
  value sources. **A var is followed through the custom properties between
  it and a token** (`groupsRead`, a pure function over the page's facts): a
  DataView's type pick is read as `--role-pick`, which its scope declares as
  `var(--list-title-role, …)` — resolved on the nearest of the element and its
  ancestors declaring it, the vars its value names resolved from there. Every
  declaration of a property matching one element is taken, not only the
  cascade's winner: a group can be over-reported, never missed. The app's
  theme is told by its scope's token, not its element: an app's shell and its
  pane each carry `app:<id>`, and every element under either counts (a
  sub-theme's inside the app too); elements under another theme (the chrome's
  fixed theme, an embedded app) do not, and the block's first line says how
  many elements it read and how many it left out under which scope;
- which of the group's tokens the scope's theme sets: theme-engine stamps
  each group's painted `<style>` with the theme's id and the tokens its
  `extends` chain names (`THEME_ID_ATTR`, `THEME_SET_TOKENS_ATTR`, theme-engine
  core).

Each group reads `set`, `partly set` (the vars read here at their defaults
named) or `AT DEFAULTS` (the theme sets none of it). Under
`--fail-on-metrics` a group at its defaults is a FAIL unless a decision
covers it (`on: "token-group"`, a group some `defineTokenGroup` declares),
and so is an app painting the desktop's
theme rather than one of its own. A counterpart with no visible app theme
boundary (`[data-theme-scope^="app:"]`) fails the state, and a painted
group block without the stamp (a deploy built before theme-engine stamped
them, under `--url`) throws: neither is read as "set".

#### Drawn children: offsets, gaps, icons

A part's own box can match while its count sits 1.5px low and 3px from its
label, or its icon is the wrong size or shape. So each entry (unless its
`props` leave out `children`) also reads its **drawn children**
(`e2e/children.ts`, read in the page by `e2e/page-kit.ts`): a walk of its
subtree in document order that stops at each thing that draws — a text run
(adjacent text nodes joined: `{n} model`), an icon, an image, a form control,
or a painted box (one child, not walked into: what it holds is its own part —
map it). The two lists are paired by kind, and among those by what they show
(the glyph, the words), as a longest common subsequence — so an icon one side
draws alone is one `only in app` row, not a shift that misreads every child
after it. Rows (`<key> › <n> <child>`):

- `children` — the kinds in order on each side; off when they differ.
- `only in mock` / `only in app` — a child one side draws and the other does
  not (the brain icon on a chip, a ▾, a missing label).
- place: the first flowing child's leading inset `x` (and `y` when the
  children are not on one line); each later one's `gap-x` / `gap-y` from the
  flowing child before it — skipped when that child is drawn on one side
  only, whose own row already says so — (a gap wider than the part is tall is a spacer's —
  a flex-grown name pushing a price to the end — and is compared as the
  child's `inset-right` instead); `dy`, its centre's offset from the part's
  centre line, when both sides lay their children on one line, and for a
  text run right after a text run, `baseline` — where it stands against the
  run before it (0 = one baseline; the text box's top plus the font's ascent).
  An 11px count centred beside a 13px label, its baseline 2px higher, matches
  on `dy` and is off here. A child laid
  over another (a badge on a picture, a glyph over an input) is an overlay:
  compared by its insets from the edges it sits nearer to.
- a text run's `font-size`, `font-weight` and `color`; a painted box's
  `width`, `height` and `background-color`; a control's `height`.
- an icon's `icon-size` (an icon font's em; an svg's larger side),
  `icon-glyph` (its Material name, kebab-case), `icon-style` (`material
  rounded` / `default` / `sharp`, `lucide`, `family <id>`), `icon-fill`
  (outline / filled), `icon-weight` (Material's wght) and `color`. The mock's
  glyph is read off its icon font (the family's name says the shape,
  `font-variation-settings` the fill and weight); the app's `<Icon>` off its
  `data-icon` and the sprite id it `<use>`s (`#ms-<shape>-<fill>-<weight>-…`).
  An unnamed svg's glyph and style cannot be read: those rows print `?`, are
  never counted off, and the summary says how many.

Every ink is the colour's alpha times the opacity of each element between it
and the part, so a count the mock dims with `opacity: .7` and one the app
draws in a 70% colour compare equal. Borders are read per side
(`border-top-width` … `border-left-width`, the group `border-width`), so a
rule under a header is a `border-bottom-width 0 → 1` row; `border-style`
(`dashed` vs `solid`) and `border-color` are the widest side's, compared only
when either side has a border. A fill equal to the opaque backdrop behind it
paints nothing and is not a painted box; `display: contents` elements are
walked through.
More than 24 drawn children: the first 24 are read and a `?` row says so —
the part is a container; map its pieces.

Both captures come out of the same Chromium at the same size, which is what
makes a pixel diff honest here — the pixel arithmetic itself is the harness's
`diffImages` (see `tooling/e2e-harness/CLAUDE.md`), not anything of this
plugin's.

Design: `research/2026-09-10-global-prototype-counterpart-kinds.md`, and the
canvas redesign `research/2026-09-23-apps-prototypes-frame-canvas.md`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The prototype canvas's "Real app" frame: the real app thing a prototype declares it mocks (<meta name="mocks" content="<kind>:<ref>">), resolved through the open Counterpart.Kind registry and contributed as a FrameSource, so the canvas shows it beside the prototype at the canvas's size. Each kind of counterpart (an exhibit from the exhibit catalog, the running app at a route) is a child plugin.
- Web:
  - Slots: `Counterpart.Kind`
  - Slot contributors:
    - `Counterpart.Kind` ← `apps.prototypes.compare.exhibit`
    - `Counterpart.Kind` ← `apps.prototypes.compare.route`
  - Contributes: `FrameSource` "Real app" → `RealAppSource`
  - Uses:
    - `apps/prototypes/canvas.FrameSource`
    - `primitives/css/badge.Badge`
    - `primitives/css/spacing.Stack`
    - `primitives/css/text.Text`
    - `primitives/slot-render.defineDispatchSlot`
  - Exports (types):
    - `CounterpartKindMeta`
    - `CounterpartKindProps`
    - `CounterpartResolution`
  - Exports (values):
    - `Counterpart`
    - `useCounterpartKinds`
- Cross-plugin:
  - Imported by:
    - `apps/prototypes/compare/exhibit`
    - `apps/prototypes/compare/route`
    - `apps/website/landing/screenshot`
- Core:
  - Exports (types):
    - `MappingSeed`
    - `MappingSeedContext`
  - Exports (values):
    - `REAL_APP_LABEL`
    - `REAL_APP_SOURCE`
- Sub-plugins:
  - **`exhibit`** — The exhibit: counterpart kind for the prototype canvas's Real app frame: one real app component, looked up by id (exhibit:<id>) in the exhibit catalog (plugin-meta/exhibits — any plugin's exhibits/…
  - **`route`** — The route: and app: counterpart kinds for the prototype canvas's Real app frame: the running app itself, framed at an in-app path on this deploy's own origin — chromeless for route…

<!-- AUTOGENERATED:END -->
