# playwright-browser

The `playwright-browser` installer kind of `infra/deps` — see the parent's
[`CLAUDE.md`](../../CLAUDE.md) for the engine.

```ts
// plugins/<feature>/deps/index.ts
export const chromium = defineDep({
  id: "chromium", owner: "…", description: "…", sizeHint: "≈600 MB",
  source: playwrightBrowser({ browser: "chromium" }),
  updates: { none: "follows the playwright npm pin" },
});

// after ensureDep / readyNow / ensureDepViaCli:
const browser = await launchChromium(ready, { args, timeout });   // headless shell
const headed = await launchChromium(ready, { headless: false });  // headed binary
```

- **One module graph.** `playwright` (and its nested `playwright-core`) is
  resolved by the `node_modules` walk an import does (async — never
  `Bun.resolveSync`, which held a backend's thread 4.4 s) from THIS plugin's
  directory in the checkout asked — for the identity, for the installer CLI, and for the registry that
  reports the executables — and `launchChromium` imports `playwright` from here
  too. Installer, identity and launcher cannot disagree about the version.
- **Never a package runner.** The install spawns `process.execPath <resolved
  playwright cli> install chromium`; a `bunx`/`npx` spelling resolves outside
  the workspace and can install registry `latest`
  (`e2e-harness:pinned-playwright-invocation` keeps it out of the tree).
- **Recorded, not re-derived.** `playwright install chromium` fetches the
  headed binary AND `chrome-headless-shell` (the two a headed and a headless
  launch run). A one-line child with the same `PLAYWRIGHT_BROWSERS_PATH` asks
  Playwright's registry (`playwright-core/lib/coreBundle`'s
  `registry.findExecutable("chromium" | "chromium-headless-shell")`) where they
  are and writes `env/executables.json`. A child, because the registry fixes its
  browsers path when it is first loaded. `isIntact` = both recorded files
  exist, so a payload deleted by hand reads `absent` and reinstalls.
- **Linux: launchable, or not installed.** The browser links against system
  libraries (NSS, ATK, libgbm, ALSA, …) a server image lacks and Playwright does
  not download. The install runs `ldd` on the headless shell and fails, naming
  the missing ones and the root command that installs them (`sudo <bun>
  <playwright cli> install-deps chromium`), rather than reporting ready and
  failing at every launch.
- **`launchChromium` takes a `Ready`**: launched without ensuring is a type
  error. `headless` (default `true`) picks the recorded headless shell;
  `false` the headed binary.
- **Headless draws on the GPU, always (macOS).** Every headless launch
  (`launchChromium`, `launchPersistentChromium`) adds `--enable-gpu`
  (`HEADLESS_GPU_ARGS`): WebGL on ANGLE Metal and a real WebGPU adapter
  instead of SwiftShader and none — no window, and no option to turn it off,
  so no run renders or measures on software by forgetting one. Linux gets no
  switch (unmeasured; a server image is where it could fail at launch).
- **No audio device, unless asked.** Every `launchChromium` /
  `launchPersistentChromium` passes `--disable-audio-output` as an explicit
  argument (`audioArgs`): Chromium's audio goes to a fake output, so no
  browser code drives plays on the speakers of the person working at the
  machine. Playwright's `--mute-audio` was not enough — a default argument
  of its headless launches only (`ignoreDefaultArgs` drops it), and even
  muted, Chromium keeps an output stream open on the device, feeding it
  zeros. The page's audio still renders at real time: the Web Audio clock
  runs and a test asserts on samples. `audio: "speakers"` is for a browser a person
  watches (the e2e harness's `--watch`). `launchBarePersistentChromium` (the
  Browser app, the user's own browsing) is not covered: it plays.
- `core/` holds the record (`BROWSER_EXECUTABLES_FILE`, its schema) and its
  reader — `readBrowserExecutables(envDir)` (async: the kind's `isIntact` and
  launchers, on a backend's thread) and `readBrowserExecutablesSync(envDir)`
  (host tools) over one parse — so host code that cannot reach the
  `deps/` barrel (the layout-geometry suite under `web/`) reads an install the
  same way the kind does, after `./equin deps install chromium --json`.
- **`launchBarePersistentChromium(ready, userDataDir, opts)`**: a persistent
  Chromium Playwright drives with none of its page defaults
  (`connectOverCDP(transport, { noDefaults: true })` over Chromium's own
  debugging pipe, fds 3/4 — no TCP port), launched on Playwright's own argv
  (`playwrightArgv`). For a caller that decides which pages are visible:
  Playwright's launch emulates focus on every page, and Chromium counts a
  focus-emulating session as a capturer, so every page — a background tab of
  a minimized window included — stays visible and keeps rendering. Bare, a
  page is hidden until a CDP session of the caller emulates focus; downloads
  are the browser's (`Browser.setDownloadBehavior`, no `download` event); no
  viewport / user agent / locale is emulated. Returns `{ context, close() }`
  (`close` ends the pipe — Chromium quits as on Cmd+Q, profile flushed — and
  waits for its exit). User: `apps/browser/engine`.
- **Bundles keep `playwright` external** (`PLAYWRIGHT_BUNDLE_EXTERNAL`, the
  `external` a daemon bundle passes — `infra/spawn/daemon/bundle`): inlined,
  Bun bakes playwright-core's `__dirname` as the checkout's install path. The
  kind's own path-run script and plugin dir are literals (`scriptPath`,
  `KIND_REL`), never read off its module's location.
- No updater: a new `playwright` pin is a new identity, installed beside the
  old one on first use; the deps sweep reclaims the old one.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The playwright-browser installer kind of infra/deps: playwrightBrowser({ browser: "chromium" }) (its deps barrel) declares the browser build the workspace's playwright-core pins — identity = that version (resolved through this plugin's module graph) plus the platform — installed by the workspace's own playwright CLI with PLAYWRIGHT_BROWSERS_PATH = the install's env/, which then records the headed and headless-shell executables as Playwright reports them in env/executables.json (what isIntact checks); launchChromium(ready, opts) launches the recorded binary for the mode.
- Core:
  - Uses:
    - `infra/host-fs/user-path.AppPath`
    - `infra/host-fs/user-path.asAppPath`
    - `infra/host-fs/user-path.joinAppPath`
    - `packages/timed-fs.exists`
    - `packages/timed-fs.existsSync`
    - `packages/timed-fs.readFile`
    - `packages/timed-fs.readFileSync`
  - Exports (types):
    - `BrowserExecutables`
    - `ReadBrowserExecutables`
  - Exports (values):
    - `BROWSER_EXECUTABLES_FILE`
    - `BrowserExecutablesSchema`
    - `readBrowserExecutables`
    - `readBrowserExecutablesSync`
- Cross-plugin:
  - Imported by:
    - `apps/browser/engine`
    - `apps/prototypes/thumbnails`
    - `companions/browser-extension`
    - `companions/browser-extension/jukebox`
    - `companions/browser-extension/recorder`
    - `debug/profiling/tab-memory`
    - `framework/tooling/e2e-harness`
    - `infra/launcher/agent-sandbox/outside-browser`
    - `infra/mcp/browser`
    - `infra/safe-fetch/browser-fetch`
    - `primitives/css/layout-harness`
- Exemptions:
  - Exempts itself from:
    - `boundaries/no-platform-api` — `core/internal/executables.ts` (debt)
    - `user-path/no-unproven-claim` — `core/internal/executables.ts` (sanctioned)
- Deps:
  - Exports (types):
    - `BareChromium`
    - `BarePersistentChromiumLaunchOptions`
    - `ChromiumAudio`
    - `ChromiumLaunchOptions`
    - `ChromiumServerLaunchOptions`
    - `ChromiumSignalOwner`
    - `PersistentChromiumLaunchOptions`
    - `PlaywrightBrowserName`
    - `PlaywrightBrowserSource`
  - Exports (values):
    - `connectChromium`
    - `launchBarePersistentChromium`
    - `launchChromium`
    - `launchChromiumServer`
    - `launchPersistentChromium`
    - `PLAYWRIGHT_BUNDLE_EXTERNAL`
    - `playwrightBrowser`
    - `playwrightSystemPackages`

<!-- AUTOGENERATED:END -->
