# e2e-harness

## The target URL, and who chose the path

One flag, `--url` (`--base` / `--origin` are aliases), carrying one URL that
`target.ts` splits: the origin says which deploy, the path says which screen.
No script can obtain the bare origin — there are only two spellings, and the
difference is *who chose the path*:

- `pathUrl("/pages")` — the page THIS SCRIPT drives. Nearly every script. The
  root is `pathUrl("/")`.
- `pageUrl("/agents")` — the page THE CALLER named, falling back to that
  default. Only for tools whose job is "open the page I name": `screenshot.ts`,
  `perf.ts`, `render-profile.ts`, `live-state-churn.ts`, `adaptive-bar-*`.

So pass a page to a script that drives its own and the run FAILS at teardown,
naming the path you gave — it would otherwise pass, having tested a screen you
did not ask for. And a helper never takes a `base` parameter: `openBlankPage`
and `support/runs.ts` resolve their own target.

A `--url` on a CONTENT host (`http://<item>.content.localhost:<port>/<ns>/api/…`,
the document URL `./equin prototype options` prints) opens the page there,
but the deploy is the namespace its first path segment names: `pathUrl` — and
so every control call the harness makes (the agent-write revert, the build-id
probe, `agentFetch`) — goes to that namespace's APP origin, since the content
host refuses every non-content route. Derived in `target()`, never per call.

## The default target is READ from the registry, never guessed from a name

Pass no target flag and the script drives the deploy **this checkout
published** — `resolveCheckoutDeploySync(REPO_ROOT)` reads every
`~/.equin/worktrees/<ns>/spec.json` and keeps the namespaces whose
`server` path is this checkout's backend. Nothing is derived from a directory
name, and no environment variable has any spelling in this runtime.

That is not fastidiousness. The default used to be
the retired worktree variable `?? basename(REPO_ROOT)`, and that variable answered a
question about a different process: the gateway set it on the backends it
spawned, an agent pane inherited it through the tmux server, so from inside any
worktree it said the main namespace. (The variable itself is gone now — see
`infra/runtime-identity` — but the lesson about environment-derived targets is
what this rule keeps.) Argument-less runs drove MAIN's app
and printed `ALL CHECKS PASSED` — and, since `withBrowser` opens by POSTing the
config repair to the resolved origin, reverted the user's live config documents
there before doing anything else. A name is only ever a guess about what
somebody else registered; the registry is the record the build itself wrote.

So the answers a name could not give are the ones you now get, each as a
`usage()` refusal (exit 2, before chromium launches and before the first
request):

- **This checkout has never been built** → `registered : (none)`, and run
  `./equin build`. A basename would have handed back a live, plausible,
  entirely unrelated host.
- **This checkout published only a composition** → the refusal LISTS what is
  registered and points at `--composition sonata`. A composition build
  publishes `sonata.att-x`, whose namespace shares no label with the checkout,
  so no basename could have named it even in principle.
- **`--composition x` names one this checkout did not publish** → same shape,
  listing the ones it did.

`--composition <id>` is the only way to name a composition deploy. Passing it
alongside `--url` / `--base` / `--origin` is a usage error rather than a silent
drop: both flags answer "which deploy", so honouring one would run against the
deploy you explicitly did not name.

Every run prints the deploy it resolved, from inside `target()`'s one memoized
resolution rather than from a call site — 134 of the 165 scripts never bind
`pathUrl` at module top level and so printed nothing identifying their target,
which is why a fleet of green runs against main left no trace in any transcript:

```
target: http://att-….localhost:<port>  (this checkout's deploy, build-…-kb3y1y, built 4m ago)
```

`targetNamespace()` is for a script that must read or assert on a per-namespace
file on disk — a config document, a log, an artifact. It hands back an
IDENTITY, not a way back to an origin: rebuilding a URL from it with
`namespaceUrl` would ignore `--url` and point the script at the gateway
instead. Use `pathUrl` for anything the app answers.

`e2e-harness:target-not-env-derived` keeps the class out — any `readEnv` call
under `*/e2e/*.ts` fails the check (setting a variable for a child the script
spawns, `envEntries`, is fine). Every variable, not one: the retired e2e-base variable had the same shape (an inherited
channel that silently outranks the derivation, which nothing in the repo ever
set) and was deleted with it, so a second env-shaped target has to be
unspellable rather than merely absent today.

## Every script declares what it is

A module under a plugin's `e2e/` is a **helper** — another module imports it
(the shared module graph's runtime edges), it is the folder's `index.ts`
barrel, or it holds declarations only (types, functions, constants: it does
nothing when run, whoever reaches it by `import type`) — or a **script**
(nothing imports it and it executes). A helper declares nothing. A script
declares, at top level, as literals:

```ts
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",          // "test": the exit code is the verdict · "tool": an artifact/measurement for a person
  target: "build",       // "build" (this checkout's deploy) · { composition: "website" } · "none" (no app)
  writes: true,          // changes its deploy's data → needs a writable build, never main
  run: "auto",           // or { manual: ["timing", "heavy"], why: "one specific sentence" }
} satisfies E2eScript;
```

`run.manual` reasons are a closed list (`MANUAL_REASONS`): `external-effects`
(files real reports, touches real accounts), `accounts`, `timing`, `heavy`,
`stateful` (git, push, `~/.equin`, the checkout, other worktrees), `native-helper`,
`arguments` (needs caller-chosen arguments), `interactive`. `"auto"` means safe
and meaningful unattended: no arguments, on an agent build, deterministic,
minutes at most, cleaning up after itself. When in doubt, `manual`.

A module loaded BY PATH rather than imported (a bundler entry) declares
`{ kind: "helper", why: "<who loads it>" }`.

This is what a runner selects by — never a name pattern (`*-verify.ts`, a
`finish()` call). tsc checks the values (`satisfies`); `e2e-harness:scripts-declared`
holds every module to the split, reads each declaration statically (importing a
script runs it — hence literals only) and rejects `writes: false` on a script
calling `openDeployDb`, and `writes: true` with `target: "none"`.

## A script that goes green without exercising the app is worse than no script

It gets cited as evidence. Three mechanisms here exist only to make that outcome
hard to reach.

**`report()` fails the run on unhandled rejections.** `finish()` ends with an
explicit `process.exit(0)`, which overrides the exit code the runtime would have
set on its own — so anything that threw outside the script's own `await` chain (a
route handler, a listener, a detached promise in a helper) used to print to stderr
and still be followed by `ALL CHECKS PASSED`. Those are now FAIL lines.
`uncaughtException` is deliberately NOT intercepted: a listener there would keep
the process alive past a fatal error, and an uncaught throw already fails loudly.
Limit: a rejection raised after the script's last `await` can still land after
`finish()` has exited.

**`stallRoute()` is the only sanctioned way to hold a request.** Optimistic-render
scripts stall a write endpoint and assert the UI updated well inside the stall —
latency alone is a weak assertion, since a localhost round-trip can beat a slow
poll. The hand-rolled version of that (route, sleep, then `unroute` when done) is
silently broken: `unroute` does not wait for a running handler, so removing the
last one continues the paused request immediately — the stall ends early, and the
sleeping handler's `route.continue()` throws `Route is already handled!`. The
primitive ends its stall on a signal instead of a teardown; the `no-unroute` lint
rule keeps the broken shape from coming back.

**A script never fakes an app read's failure or wait by intercepting it.** A
request held, aborted or answered with an error by `page.route` is a failure the
app cannot tell from a real one, so it files real reports (resource-error, slow
page load) on the deploy it opens. To draw a read's loading or failed state, force it through
live-state's typed forced reads (`forceLiveRead` / `armLiveRead` from
`network/live/live-state/e2e`): every report path files nothing for them. The
`e2e-harness/no-request-interception` lint rule refuses `.route(` /
`.routeWebSocket(` / `.routeFromHAR(` in `e2e/` files; a route to a URL that is
not the app's own (a stub page, an external site), `stallRoute` above, or a test
whose subject is how the app handles a real failure declares a sanctioned
exemption in its plugin's `exempt/index.ts`.

**`assertDeployIdentity()` proves the app answering the target is the build this
checkout made.** Resolving the right namespace is not the same as reaching the
right build: point at a deploy nobody rebuilt and every assertion below is made
against code this checkout did not produce. Two independently written records
settle it — `build-status.json`, written at the namespace directory's root by
the build that took the lock, and `.build-id`, written INSIDE the dist that
build published and served over HTTP by the gateway. Reading the local dist
instead would be a tautology, since `spec.web` is that same directory. The
compare is exact and the token must be whitespace-free, because the gateway
answers an unknown path with the SPA at HTTP 200, so `res.ok` is not evidence of
a hit.

`withBrowser` awaits it as its FIRST statement, above the config repair, so a
refusal lands before the first request rather than before the first assertion;
`agentFetch` awaits it too, which covers the scripts that never open a browser.
A `--url` skips it entirely — that arm carries no build of ours to compare
against, by construction — and only an `ok` receipt can refuse. `running`,
`interrupted`, `failed`, `superseded` and "no receipt" warn on stderr and
proceed: main auto-builds on every `refs/heads/main` advance and an interrupted
build is routine, so refusing on those would block every script in a checkout
over a dist that is almost certainly still the previous, complete, correct one.

Limit: it proves the served DIST, not the backend. A `--no-restart` build
writes an `ok` receipt with a new dist and leaves the previous backend running,
so a run can still be green against a new frontend talking to old server code.
Nothing here can see that — the receipt records one build id for both halves.

## Calling the app's API: `pageFetch` (as the page) or `agentFetch` (as the script)

The page itself may not: the page request guard
(`primitives/networking/plugins/request-guard`, installed first by the app's
entry) refuses every raw same-origin `/api` · `/ws` · `/gateway` request page
code issues, so `page.evaluate(() => fetch("/api/…"))` rejects with a
`RawApiRequestError` (and files a crash report).

- **`pageFetch(page, path, init?)`** (`e2e/page-fetch.ts`) — the request the
  page would have made, from the script's side: Playwright's `page.request`,
  i.e. the page's BROWSER CONTEXT (its cookies and its context-wide
  `extraHTTPHeaders`, so the agent-origin provenance — or an `--attach`ed
  session's — rides along exactly as before). `path` resolves against the
  page's current URL; `init` is `{ method, headers, body }` (body already
  serialized); the answer is a standard fetch `Response`, so `res.ok` /
  `res.json()` stay as they were. Seeding rows, reading what the server holds.
- **`agentFetch(path, init?)`** — the script's own identity, for a script with
  no page (or a call that is not the page's).

`agent-origin-safety/no-unmarked-app-fetch` flags both holes: an absolute
Node-side `fetch` (→ `agentFetch`) and a relative in-page one (→ `pageFetch`).

## Main is read-only for a run

A run against main (`--url http://equin.localhost:<port>`) can read and
screenshot, but every write it causes is refused by main's backend with a `403`
(agent-origin headers → main's agent-write gate; telemetry endpoints excepted),
so a script that clicks a write there fails loudly instead of mutating the
user's data. A script that needs writes targets the agent's own build — the
default target. See
[`request-origin`](../../../../../infra/plugins/request-origin/CLAUDE.md).

## A run puts the user's data back

A DataView writes its per-instance sort / filter / groupBy straight back through
config_v2 into the user's DURABLE config layer, and a prototype's option picker
writes the shared picks record. So a script that clicks "Group by Kind" to
verify grouping leaves the surface grouped for the user — and poisons its own
next run's baseline (a "0 expanded elements" baseline became 44; the assertion
saw 44 → 44 and failed, looking exactly like a product bug).

`withBrowser` now reverts that automatically, so **do not hand-write a teardown
that puts a control back**. The server records the pre-write bytes of
everything a request carrying the agent-origin header overwrites — one ledger
per domain, all through the shared
[`agent-write-ledger`](../../../../../infra/plugins/request-origin/plugins/agent-write-ledger/CLAUDE.md)
primitive — and the harness restores them (`settleAgentWrites` /
`repairAgentWrites` in `e2e/agent-writes.ts`, which name no domain; each line
they print reads `<ledger label>: <key>`):

- **at the START of every run**, before chromium launches — repairing a previous
  run killed by Ctrl-C, SIGKILL or a Playwright timeout, which is the half no
  teardown can provide;
- **at the END**, after `browser.close()` and after draining in-flight writes.
  That order is load-bearing: the write-back is a 400 ms trailing debounce living
  in a `setTimeout` inside the page, so closing first bounds what can still
  arrive.

A `--url` to a public site (`https://equin.ai`: not a namespace host, not
loopback — `targetIsLocalGateway`) skips both repairs: it keeps no ledger of
this machine's writes and refuses the call as cross-site, so such a run only
reads.

Not covered, by construction: **secret (provider-backed) config fields**, which
never touch the JSONC layer; and a script's own **Node-side `fetch`**, which the
browser context's headers cannot reach — use `agentFetch` for those
(`agent-origin-safety/no-unmarked-app-fetch` enforces it).

The provenance headers go on the app's requests **only**. Playwright's
`extraHTTPHeaders` is context-wide, and a custom header turns a cross-origin
fetch into a preflighted one that Google Fonts, unpkg and every other CDN
refuse — so a prototype's web font silently fell back to the system face in
every capture. `withBrowser` strips the agent headers from any request leaving
the target origin (`keepOriginHeadersOnTarget`, gated on `isTargetOrigin`, a
predicate the harness keeps internal so no script gains an origin string).

**Do not run two e2e scripts concurrently.** Revert-all is what lets a run repair
one it did not launch; the price is that one script's end-revert would restore
another's in-flight writes. The same start-of-run repair means **config writes
belong INSIDE the `withBrowser` callback**: a write made before it opened reads
as one "left by a previous run" and is reverted before the page loads.

**Rows a script seeds** are not config, so nothing reverts them: `openDeployDb()`
(`e2e/deploy-db.ts`) opens a `pg.Pool` on the target deploy's database —
refusing main, whose database is the user's — and the script deletes what it
seeded itself (`onBeforeFinish`, with a run-unique id prefix and a sweep of a
killed run's leftovers first).

## A browser needs a host slot, and a script has at most 6 pages open

`withBrowser` first asks the `./equin run` that started the script for a slot of
the host's `e2e` pool ([`browser-slot`](../../../../../infra/plugins/host/plugins/browser-slot/CLAUDE.md)),
so a scratch script queues like one under `e2e/`. Started any other way, it
fails.

One script may hold `MAX_OPEN_PAGES` (6) pages open at once, over all its browsers:
one per core its slot is sized for, so three script slots stay within this
Mac's 18 cores. Of 151 recorded runs, none but the scripts behind the 2027-01-02
slowdown (8 pages each) had more than 4. The page over the limit is **refused**,
not queued: workers that open pages in pairs would each hold one and wait for
ever. Close a page to make room, or go through them a few at a time
(`page-limit.ts`; popups count, and are never refused).

## Every run is recorded

`withBrowser` records every run (`e2e/recorder.ts`): each Playwright API call
the script makes is a step (Playwright's client instrumentation reports them),
and every page of a `session()` context is filmed by a CDP screencast at full
resolution, so each step keeps the frame (JPEG q90) of the page as it ended. At teardown the
recording is filed under the Bash tool call that launched the script — the
conversation view shows it as a filmstrip under that call. Nothing to opt into;
`--no-record` opts out for a profiler. A page that could not be filmed (still
mid cross-site navigation when the run ended) prints `recording: not filmed —
<url>`; it does not fail the run. See
[`debug/browser-recordings`](../../../../../debug/plugins/browser-recordings/CLAUDE.md).

## Network idle is measured here, not by Playwright

Playwright's `networkidle` never fires on this app. The live sockets run in a
SharedWorker (networking's `SharedWebSocket`); Playwright reports the worker's
script load as a request of the page that started it, but the response lands in
the worker's target, which Playwright does not attach to — so that request never
finishes. `waitForNetworkIdle(page)` (`page-ready/core/internal/network-idle.ts`, and `boot()`
without a marker) counts the page's in-flight requests itself and leaves out a
worker script load (`isWorkerChunkPath` from `web-artifacts/served-paths`, read off the two
layouts it emits worker scripts in: an artifact's worker chunk, and a browser
host's worker tree — the demo's SharedWorker host). The request carries no other
sign of being a worker's: resource type `script`, no `Sec-Fetch-Dest`. Every
page a session creates is tracked from its first request; a page the harness
never saw is refused. The `e2e-harness/no-networkidle` lint rule rejects the
literal in e2e scripts.

Idle is the PAGE's network. What a SharedWorker fetches itself reaches no page
listener, and attaching to the worker over CDP to count it would keep the
worker alive past its last page — changing what a returning page meets — so it
is not counted. On `/demo` the page goes idle while the host is still booting
in its worker (its modules, then its database: seconds of work with nothing in
flight). For "the app has settled", wait on what the page shows: a marker, or
`waitForNotBusy(page)` (`page-ready/core/internal/busy.ts`) — no visible `aria-busy` region left,
the state every `Loading` renders (a section deferred because it is off screen is not one). `screenshot.ts` waits for both (`waitForScreenReady`, the rule the agent browser's `capturePair` applies too).

For the same reason, `page.on("websocket")` and `routeWebSocket` see nothing of
the live sockets: frame assertions and socket faults go through
`tapSharedSocket` (`@plugins/primitives/plugins/networking/e2e`).

## A timed-out `boot()` says what the page was showing

`boot(page, url, { marker })` waits `ELEMENT_TIMEOUT_MS` for the marker — the
first navigation after a deploy is the loaded case, so not a hand-picked 30 s.
When it still times out it does not re-throw Playwright's bare "waitFor timed
out": `describeBootStall` (`e2e/boot-diagnosis.ts`) reads the page at that
moment — how many elements matched the marker and their box, the `aria-busy`
loaders still up (every `Loading` is one), the requests in flight, the page's
text — and a caller's `describe(page)` appends what only that app can read
(the canvas driver lists its frames and their statuses). A one-off flake then
leaves the reason in the transcript instead of "unknown". Each of these is read on
its own, for a bounded time: one that fails or never answers says so on its own
line, and the timeout is still reported with the others.

## Chromium arrives on demand

No browser is installed at `bun install`. Chromium is the `chromium`
dependency (`safe-fetch/browser-fetch`'s `deps/`, kind `playwright-browser`),
and `withBrowser` gets it with `ensureDepViaCli(chromium, { stdio: "inherit" })`:
one `readyNow` when it is installed; otherwise a `./equin deps install
chromium` child — its progress on this terminal, ~280 MB, once per machine per
`playwright-core` version — then the proof. A launch failure is re-thrown
with the playwright that ran (and where it resolved from), the install dir and
the executables it recorded.

## Inside the Agent Bash sandbox the browser is started outside it

Chromium cannot start inside the sandbox (macOS refuses the Mach service it
registers). So when the script's process is sandboxed (`insideOsSandbox()`),
`withBrowser` asks the backend that launched the agent for a Chromium started
outside, for this run alone, and connects to it
([`outside-browser`](../../../../../infra/plugins/launcher/plugins/agent-sandbox/plugins/outside-browser/CLAUDE.md)).
Nothing to pass, and everything else is the same: sessions, the agent mark,
the recording, the write repairs, `--headed`.

What a script meets there: the browser's files come back as streams
(`video.saveAs()`, never `video.path()`), a launch of its own
(`launchPersistentChromium`: the extension probes) is refused at once, and
`render-env` prints the scheduling tier as `unknown`.

## No window on the user's screen

`browserDisplay()` (`e2e/args.ts`) picks how the run's Chromium shows itself,
and `displayLaunchOptions` turns it into launch options — `withBrowser` and the
browser-extension probes read the same two:

- default — the recorded `chrome-headless-shell`, **on the machine's GPU**:
  on macOS every headless `launchChromium` / `launchPersistentChromium`
  gets `--enable-gpu` (no opt-out; Linux unchanged), so WebGL runs on ANGLE Metal and `navigator.gpu` gives a real
  WebGPU adapter. GPU timings (canvas, WebGL, WebGPU, compositing) are real —
  no `--headed` needed for a perf run. `[env]` lines (`render-env.ts`) still
  flag a software GPU, should one ever show up.
- `--headed` — the real Chrome binary of the same revision in Chrome's own
  headless mode (`--headless=new`): extensions load, with **no window**. What
  an extension probe wants from "headed".
- `--watch` — the real Chrome in a visible window, for a person watching the
  run. Refused unless stdin is a terminal: an agent's shell has none, and an
  agent's `--headed` runs used to put Chrome windows on the user's desktop
  while they worked (task-1796146195-z2eg2k).

## No sound on the user's speakers

No browser a run launches touches the audio device (`launchChromium` /
`launchPersistentChromium` pass `--disable-audio-output` as an explicit
argument, so neither `--headed` nor an `ignoreDefaultArgs` brings the sound
back). Only `--watch` — a person at a terminal — gets the speakers
(`displayLaunchOptions(...).audio`). Before, Playwright's own `--mute-audio`
covered the headless shell only, and even muted, Chromium kept an output
stream open on the device: a `--headed` run, or a hand-rolled launch dropping
the default argument, played voice mode on the user's speakers while agents
tested it (task-1797550396-fgrnr9).

The page still plays: Chromium renders the audio into a fake output,
so the Web Audio clock runs and playback events fire. Test audio from its
samples — the frames the page received (voice mode's `scripted-reply.ts`
asserts on the speak socket's frames and the player's state), an
AnalyserNode, a WAV written to `$EQUIN_SCRATCH` — never by playing it. The
shell half is the `speakers` guard (`afplay`, `say` without `-o`, `ffplay`, …).

That fake output has a catch: a context whose output stays all zeros (a
capture worklet pulled by its destination) is moved to a slower clock after
~30 s — a 100 ms frame every ~310 ms, so a WAV fed as the microphone arrived
late and torn after its first half-minute. A session with a `microphone`
keeps every context that connects to its destination humming at −120 dBFS
(`fake-microphone.ts`), so captures keep real time.

## `--attach`: run inside the agent's browser session

`--attach <ticket>` (the ticket from the `browser_attach` MCP tool) makes
`withBrowser` connect to the conversation's shared agent browser
(`infra/mcp/browser`, via its `bind()` pipe and `connectChromium`) and drive the
tab the ticket names instead of launching a browser. On exit, pass or fail, it
disconnects and the tab STAYS in the session: the agent picks up at the failing
step with `browser_*`. It refuses `--headed` / `--watch`, a ticket for another deploy, and a
Playwright version mismatch with the backend. It skips the install/launch and
the agent-write repair at both ends (the session owns those writes; its close
reverts them), and allows ONE `session()` — a second context would outlive the
script, owned by nobody.

## An e2e run's browser runs in the foreground

An agent session is darwinbg as a whole. A Chromium launched from it ran on
the efficiency cores, throttled; on a loaded host its renderer waited seconds
to be scheduled, and every wall-clock measure — long tasks, long animation
frames, a CPU profile's self time (the macOS sampler charges a descheduled
thread to whatever is on its stack) — reported that wait as work. /demo
measured 36.5 s of > 50 ms tasks in 30 s, of which 1.6 s was CPU; in the
foreground, 1.2–1.4 s
(`research/2026-11-06-apps-demo-main-thread-is-scheduling-starvation.md`).

So `./equin run` spawns an e2e script under `withForegroundPriority` for as
long as it holds its `e2e` slot (`cli/plugins/run`): the script and the
Chromium it launches inherit the foreground, as the user's own browser runs,
and every perf script measures the page with no flag to remember. The `e2e`
pool bounds what is lifted (`HOST_POOLS.e2e`: 3 runs host-wide here).

`describeRenderEnv` / `renderEnvLines` print the tier READ from the process
(`scheduling tier foreground`), and flag a `darwinbg` run's frame times as
scheduler waits — a script run some other way still says so. An `--attach`ed
run drives the agent browser session's Chromium, whose tier the script cannot
read: `unknown`.

`e2e/main-thread-trace.ts --path <route>` prints every main-thread task's wall
time beside its thread CPU time (the Chrome trace's `tdur`), and breaks down
the tasks that RAN longest by trace event (style recalc, layout, parse, GC)
and JS call — wall far above CPU means the thread waited, not worked.

## Tab memory leaks: `leak-test.ts` and `runLeakTest`

`e2e/leak-test.ts` repeats a flow in one tab and reports what it leaves behind:

```bash
./equin run plugins/framework/plugins/tooling/plugins/e2e-harness/e2e/leak-test.ts \
  --path /agents --clicks "Automations|Stats|Agents" --iterations 10 --no-record \
  --out "$EQUIN_SCRATCH/leak"
```

- **Flow** = one iteration. `--clicks "A|B|…"` clicks each control by exact
  accessible name (button, link, tab, menuitem, radio, switch, treeitem,
  option), then waits `--step-wait` ms and for no loader. End where you
  started. `--idle <ms>` measures what a screen leaks just by staying open.
  `--attach <ticket>` works as for any script.
- **Method** (three snapshots, CDP `HeapProfiler`): warm-up → GC, BASE → N
  iterations → GC, MID → N iterations → GC, END. Run 1 absorbs one-time
  allocations such as lazy modules and caches, so the verdict is judged on
  **run 2** (MID → END). A heap object keeps its id across snapshots of one tab.
  So the objects allocated in run 1 that are still alive at END (the
  **survivors**) are what one run left behind.
- **Report**: heap, app heap, objects, DOM nodes, detached DOM, listeners and
  documents at BASE/MID/END (counters from `Memory.getDOMCounters`). It also
  shows per-constructor growth over run 2 with each group's run-1 survivors.
  A group that grows but keeps none is churn, not a leak. Then come the
  survivors, and one **retainer path** per suspect group: detached DOM first,
  then groups that both survived and grew. Each path is the shortest strong
  chain from a GC root, root first. Elements carry `data-ui-owner` /
  `data-source`, so the path names the component.
- **Verdict** over run 2, exit 1 on FAIL: `--max-kb-per-iter` (50, on **app
  heap**: V8 JIT code, `(system)`, shapes and the inspector's network buffer
  excluded, since they grow without the app leaking; closure contexts and
  ArrayBuffer data stay in), `--max-detached-per-iter`
  (1), `--max-listeners-per-iter` (1).
- **Files**: `<out>-{base,mid,end}.heapsnapshot` (DevTools → Memory → Load;
  Comparison MID vs END is the same diff) and `<out>-run.json`.
  `--from <out>` re-analyses them without a browser, for example with other
  thresholds, `--top` or `--paths`.

A **domain flow** (seed rows, open a conversation, drive an editor) is a
script in the owning plugin's `e2e/`. It calls the library half with its own
step, so the script also serves as that flow's regression check:

```ts
const leak = await runLeakTest(page, {
  step: async (p) => { await openConversation(p, id); await closePane(p); },
  out: `${dir}/conv-pane`,
  thresholds: { maxBytesPerIteration: 20 * 1024 },
});
console.log(leakReportText(leak));
for (const c of leak.verdict.checks) r.ok(c.name, c.ok, c.detail);
```

Limits:

- Only the page's main-thread heap is measured. A SharedWorker (live sockets,
  the demo host) or an iframe is another target.
- Live updates during the run add noise, so use enough iterations.
- Retainer paths skip DevTools' and Playwright's injected scripts
  (`InjectedScript`, `UtilityScript`).
- `performance` timeline entries are bounded browser buffers.
- Snapshots are parsed in-process, and a 300 MB snapshot takes about 15 s.

## The reload drill: `reloadDrill`

`reloadDrill(page, { step, restore?, within?, ignore? })` (`e2e/reload-drill.ts`)
checks kept-state's invariant on one flow: run the step, record what the
screen shows, reload, wait for `waitForScreenReady`, run `restore` (reopen a
popup the step typed into — a popup is closed after a reload by design),
record again and diff. It records the route, every text field's value, every
`aria-expanded` / `aria-selected` / `aria-checked` / `aria-pressed`, every
slider's and spin button's `aria-valuenow`, every scrolled element's offset and every `[data-kept]` marker — each keyed by its
`data-kept-name`, else its `data-source` / `data-ui-owner` / accessible name,
plus its position among same-named elements. An empty field before is not
compared. `reloadDrillText(result)` prints the verdict; a flow asserts
`differences` is empty and `compared` is not zero:

```ts
const drill = await reloadDrill(page, { step: async (p) => { await p.keyboard.type("half a thought"); } });
console.log(reloadDrillText(drill));
r.ok("the reload gave everything back", drill.differences.length === 0 && drill.compared > 0);
```

## `diffImages` — two captures in, a number and a picture out

`diffImages(page, aPng, bPng, { threshold, grid, labels })` compares two PNG
buffers and answers with the differing-pixel ratio, a row-major grid of
per-cell ratios (`heatmapText(grid)` prints it), a diff PNG (A in faint grey,
every differing pixel red) and a side-by-side sheet (A, B, diff under
captions — the one image to open). Size mismatch is reported (`sameSize`,
both sizes) and the top-left intersection is compared, never silently
cropped-and-passed.

The work happens INSIDE the page, on a canvas, the way `samplePixels` decodes
its band: Chromium already owns a PNG codec, so the harness carries no image
dependency and parses no format. The distance metric is pixelmatch's YIQ
formula under the same default threshold (0.1); its anti-aliasing detector is
deliberately not ported, since the callers here compare whole regions and the
grid averages edge halos away.

Meaningful only between captures from the SAME renderer at the SAME width —
a mock beside the app, a before beside an after. Against a design tool's
export, text rasterisation alone differs everywhere, and the number means
nothing. `prototypes/compare/e2e/compare-diff.ts` is the worked example.

## `colorReport` — the colours, named

The pixel diff is salient by construction: a surface one shade off passes its
threshold, and a wrong background comes back as "31% differs" with no colour
in the transcript. `colorReport(page, aPng, bPng, { deltaE, grid, paletteSize,
bands, labels })` answers the colour questions separately, in the same in-page
canvas pass:

- **palette** — each picture's dominant colours by coverage (5-bit quantised,
  near-duplicates folded, the bucket's MEAN reported), A's top entries each
  matched to B's nearest, with the CIE76 ΔE between them. The first pair is
  the background.
- **region means** — the mean colour of each grid cell in both pictures and
  its ΔE; averaging cancels glyph edges, so this sees a tint shift the pixel
  diff waves through without being fooled by anti-aliasing.
- **luminance profiles** — L* per row band and per column band, so a gradient
  one side painted flat, or a lighter overall tone, is a visible curve.

`colorReportText` prints it; `sheetPng` draws swatches, the two region
mosaics and the profile curves. ΔE ~2 is just noticeable, 5 is plainly a
different shade, 10+ a different colour.

## Host CPU load: `startCpuLoad`, and nothing else

A script that measures under host load (`--busy N`) loads the cores with
`startCpuLoad({ spinners, maxMs })` (`e2e/cpu-load.ts`). Every spinner is:

- **background-demoted, always** (`backgroundArgv`, darwinbg). There is no
  foreground option; a host running spawns undemoted (`NO_SPAWN_PRIORITY=1`)
  refuses to start the load.
- **tied to the script**: killed on exit, SIGINT / SIGTERM / SIGHUP and
  `finish()`; a script killed outright (SIGKILL) leaves orphans that see their
  parent pid change and exit within milliseconds.
- **a fraction of the host, in all**: at most `cpuLoadCap(cores)` per
  process, every live load counted — a sixth of the cores, so 3 per run on
  this 18-core Mac and a third of the cores for two loaded runs at once (the
  `e2e` pool, sized for browsers, may admit a third run; `--busy` runs are
  rare). Demotion alone is not
  enough: the thread the 12-01 panic starved was darwinbg too, and a demoted
  load competes with every other darwinbg thread.
- **bounded in time**: each ends itself after `maxMs` (at most 20 min).

Why: on 2026-12-01 `cold-open.ts --busy 54 --busy-foreground` ran 54
normal-priority spinners on 18 cores, hung under its own load, and they
outlived it; a `taskpolicy -b` process holding a kernel lock in the
posix_spawn path went unscheduled for 115 s and the kernel watchdog
restarted the Mac (task-1796088438-0l7mxy). About 90 s of foreground
saturation is enough. The `e2e-harness/no-cpu-spinner` lint refuses a busy
loop written as a code string anywhere else (tests excepted); a spin that is
not a host load (one page's main thread frozen on purpose) takes a
`sanctioned` exemption. No flaw: a spawned process can run any code string,
so no API can make a hand-rolled spinner unwritable; the lint keeps the one
primitive the only place one is written.

## Light or dark: `appColorScheme`, never the user's setting

An app wears its colour-mode SETTING (`ui/theme-engine`: the user's per-app
choice, the app's declared default, the global one), not the OS appearance —
`prefers-color-scheme` only reaches an app set to `system`. So a session's
`colorScheme` (the emulated OS appearance) does not show a dark app light.
`session({ appColorScheme: "light" })` does: an init script stamps
`?color-scheme=light` on every document the session opens on the app's own
origin, before its own scripts run (`primitives/dom/document-scheme`), and the
desktop and every app boot in that scheme — for this session's pages only,
with no setting written. Not on another origin: a prototype's content host
refuses the parameter as an undeclared option (`stampAppDocumentParam`,
`e2e/target.ts`).
`screenshot.ts --color-scheme`, `compare-diff.ts --color-scheme` and
`register_before_after`'s `colorScheme` all go through it; check a change in
both schemes by capturing once per scheme. Never write a colour-mode setting to
capture a scheme.

The flag sets the scheme each scope is stamped with, not its colours, and an
app that draws one scheme (`defineApp({ colorMode: { only: "dark" } })`:
Mail, Deploy) is never stamped the other — it draws dark in a light capture.
So `screenshot.ts --color-scheme` and
`register_before_after` read the drawn scheme back (`drawnColorScheme`,
`page-ready`) and refuse a capture that drew the other one, naming the app —
never a dark PNG labelled light. (`register_before_after` refuses only its
after, this build's page; main's before is captured with a note, so a change
adding the missing palette can still be shown.)

## `finish()` is the teardown chokepoint, so `await` it

`report().finish()` ends in `process.exit()`, which skips `finally` — and most
scripts here call `finish()` INSIDE the `withBrowser` callback. So teardown
registers via `onBeforeFinish` and `finish()` drains it; that is why `finish()`
returns a promise and why `no-floating-promises` requires `await r.finish()`.
Before this, `await browser.close()` in `withBrowser`'s `finally` was silently
skipped for those scripts, leaking a Chromium process per run.

**A script that never calls `finish()` still gets its verdict.** The verdict
lived in `finish()` alone, so a script that forgot it (data-view's
`arrow-keys.ts`, and a score of others) printed its FAIL lines and exited 0
when the event loop drained — a failing run read as a pass and was cited as
one. Now the drained loop (`beforeExit`, which a `process.exit` never
reaches) finishes the newest open report. And whichever report ends the run
counts every other open one: a script with two reports that finishes one
cannot drop the other's failures. Pinned by `e2e/report.test.ts`.

## A throwing script still ends with a verdict

A throw that escapes the `withBrowser` callback (an uncaught Playwright
`TimeoutError`, say) does not end the run with a bare stack trace: `withBrowser`
hands it to `failRun` (`e2e/report.ts`), which records it as `FAIL  script
threw: <ErrorName>: <first line of its message>` (the rest of the message and
its frames under it) on the script's newest unfinished report —
one made on the spot when it has none — and ends through that report's
`finish()`. So the run prints `FAILURES: n/total` counting every check made so
far, and exits 1; a batch runner grepping for the verdict always finds one.

The teardown is NOT run in a `finally`: it stays registered, and `finish()`
drains it after the throw is recorded. A teardown that throws too (a recording
that could not be filed, a page that was not consumed) is a second FAIL line,
`harness teardown: …`, under the script's own — never in place of it. On a normal
return the teardown runs in `withBrowser`, and an error there ends the run the
same way.

## A one-colour capture is a failure, not a screenshot

A page that has not painted yet is one flat colour, and on a loaded machine
first paint outlasts any fixed sleep. `snap()` reports such a capture as
`BLANK-CAPTURE` / `ok: false` (`allowBlank` opts out); `screenshot.ts`
re-captures until the screen is not flat, then waits for network idle, then
`--wait`, and exits 1 on a page that never paints.

## `failedRequests` means "never got a response" — a 204 is not in it

`capture()`'s `failedRequests` lists requests that got no response at all: a
dial failure, an `AbortController`, a navigation or a close mid-flight. Assert
on it like the other two arrays. Chromium, as seen through Playwright, also
fires `requestfailed … net::ERR_ABORTED` for a successful fetch with an empty
body (a 204, or a 200 with no body), and every void endpoint answers 204. So
the listener goes through `requestFailure(req)`, which returns `null` when
`req.timing().responseStart >= 0` (a response did arrive). A script with its
own `requestfailed` listener calls it too. Diagnosis:
`research/2026-09-25-framework-e2e-empty-body-requestfailed.md`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Shared Playwright harness for the per-plugin e2e/ scripts: argv parsing, worktree-derived target URL, browser/session lifecycle, error capture, pass/fail reporting, screenshots, and Chromium on demand (the first run on a machine installs it through `./equin deps install chromium`). Also owns the generic tools: screenshot, perf, and main-thread-trace (a page's main-thread tasks, wall time beside thread CPU time — so a browser starved of CPU is not read as a page doing work).
- Core:
  - Uses:
    - `framework/tooling/guards/module-extension.MODULE_EXTENSION`
    - `packages/sleep-clock/stamp.awakeBetween`
    - `packages/sleep-clock/stamp.ClockStamp`
  - Exports (types):
    - `E2eScript`
    - `ManualReason`
  - Exports (values):
    - `e2eScriptSchema`
    - `isE2eScriptPath`
    - `MANUAL_REASONS`
    - `RUN_CUTTING_SLEEP_MS`
    - `sleepThatCutRun`
- Cross-plugin:
  - Imported by: 262 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `apps` ×88
    - `primitives` ×38
    - `conversations` ×30
    - `page` ×27
    - `debug` ×12
    - `tasks` ×9
    - `apps-core` ×7
    - `framework` ×5
    - `reports` ×5
    - `companions` ×4
    - `active-data` ×3
    - `config_v2` ×3
    - `infra` ×3
    - `shell` ×3
    - `ui` ×3
    - `hints` ×2
    - `media` ×2
    - `network` ×2
    - `plugin-meta` ×2
    - `wish` ×2
    - `auth/privileged-access`
    - `build`
    - `database/admin`
    - `installer/window`
    - `integrations/youtube`
    - `map/google`
    - `release`
    - `reorder/node-types`
    - `runs`
    - `screenshot`
    - `stats`
    - `tag-tree/picker`
- Exemptions:
  - Exempts itself from:
    - `agent-origin-safety/no-unmarked-app-fetch` — `e2e/app-fetch.ts`, `e2e/deploy-identity.ts` (sanctioned)
    - `e2e-harness/no-request-interception` — `e2e/browser.ts` (sanctioned)
    - `e2e-harness/no-request-interception` — `e2e/stall.ts` (sanctioned)
  - Exempted by:
    - `apps/sonata/recording` (0 debt)
    - `apps/website/improve` (0 debt)
    - `apps/website/landing/screenshot` (0 debt)
    - `apps/website/pages/plugin-system` (0 debt)
    - `apps/website/pages/vision` (0 debt)
    - `build` (0 debt)
    - `companions/browser-extension` (0 debt)
    - `companions/browser-extension/jukebox` (0 debt)
    - `conversations/conversation-view/voice-mode` (0 debt)
    - `framework/tooling/e2e-harness` (0 debt)
    - `framework/web-core` (0 debt)
    - `installer/window` (0 debt)
    - `media/film` (0 debt)
    - `network/live/boot-snapshot` (0 debt)
    - `page/editor` (0 debt)
    - `reports/main-thread-stall` (0 debt)
- Sub-plugins:
  - **`page-ready`** [exempt]

<!-- AUTOGENERATED:END -->
