import { scriptPath } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { readFile, realpath } from "@plugins/packages/plugins/timed-fs/core";
import { dirname, join } from "node:path";
import type {
  Browser,
  BrowserContext,
  BrowserServer,
  BrowserType,
  LaunchOptions,
} from "playwright";
import { insideOsSandbox } from "@plugins/packages/plugins/os-sandbox/core";
import {
  spawnCaptured,
  spawnExpectOk,
} from "@plugins/infra/plugins/spawn/core";
import type {
  DepSource,
  InstallContext,
  Ready,
  ToolInstalledPackages,
  ToolPackagesCheck,
} from "@plugins/infra/plugins/deps/deps";
import { BROWSER_EXECUTABLES_FILE, readBrowserExecutables } from "../../core";

/** The browsers this kind installs. Only Chromium has a user today. */
export type PlaywrightBrowserName = "chromium";

/** A browser build Playwright pins, installed into the deps cache. */
export interface PlaywrightBrowserSource extends DepSource<"playwright-browser"> {
  readonly browser: PlaywrightBrowserName;
}

const MINUTE = 60_000;

/**
 * Ceiling on `playwright install`: a hung download must end as a failed
 * install (recorded, visible), never as an install that never ends.
 */
const INSTALL_TIMEOUT_MS = 15 * MINUTE;

/**
 * This plugin's directory, relative to the checkout it lives in. Playwright is
 * resolved from HERE in whichever checkout is asked (`root`), because
 * `launchChromium` below imports `playwright` from here: installer, identity
 * and launcher then walk one module graph and cannot disagree about which
 * version is meant. A literal (a path mention `./equin plugin move` rewrites),
 * never derived from this module's own location.
 */
const KIND_REL = "plugins/infra/plugins/deps/plugins/playwright-browser";

/**
 * Why a bundle of code that launches through this kind keeps `playwright`
 * external (`infra/spawn/daemon/bundle`'s `external`): the one place that
 * says so, beside the `import("playwright")` calls it is about.
 */
export const PLAYWRIGHT_BUNDLE_EXTERNAL = {
  playwright:
    "reads its own package by path: inlined, Bun bakes `__dirname` as the absolute directory of the install it bundled (playwright-core's coreBundle/utilsBundle — its package.json, webp_codec.wasm, xdg-open), so the bundle would read the checkout it was made from; the browser executables are this kind's install, not the package's",
} as const;

interface ResolvedPlaywright {
  /** `playwright`'s own CLI entry point, per its `bin` field. */
  cli: string;
  /**
   * `playwright-core`'s version — not `playwright`'s: core pins the browser
   * revision, so core is what the installed bytes are a function of.
   */
  coreVersion: string;
  /** `playwright-core/lib/coreBundle`, whose registry reports the executables. */
  coreBundle: string;
}

/**
 * The real directory of package `name` as module resolution from `from` finds
 * it: the first `node_modules/<name>/package.json` walking up from `from`,
 * symlinks resolved (bun's isolated store links each package in, and a
 * package's own dependencies sit beside its real directory). Async: this runs
 * on a backend's thread, and `Bun.resolveSync` stats its way up the same chain
 * synchronously — a 4.4 s stall on main (Bun documents its async
 * `Bun.resolve` as the same work).
 */
async function resolvePackageDir(name: string, from: string): Promise<string> {
  for (let dir = from; ; dir = dirname(dir)) {
    try {
      return dirname(
        await realpath(join(dir, "node_modules", name, "package.json")),
      );
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw err;
    }
    if (dirname(dir) === dir)
      throw new Error(`Cannot find package '${name}' from ${from}`);
  }
}

/**
 * Resolve the workspace's own Playwright through the module graph of this
 * plugin in `root` — the `node_modules` walk `import("playwright")` does
 * (`resolvePackageDir`), and `playwright-core`'s `exports` map for its
 * registry bundle. Never a package-runner spelling (`bunx`/`npx`): one of
 * those resolves outside the workspace and can fall back to registry
 * `latest`, installing a revision nothing here launches
 * (`e2e-harness:pinned-playwright-invocation` keeps them out of the tree).
 *
 * Throws when it cannot be resolved: the identity is then underivable and the
 * dependency reads `failed`, never `absent`.
 */
export async function resolvePlaywright(
  root: string,
): Promise<ResolvedPlaywright> {
  const pkgDir = await resolvePackageDir("playwright", join(root, KIND_REL));
  const pkgPath = join(pkgDir, "package.json");
  const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as {
    bin?: { playwright?: string };
  };
  const bin = pkg.bin?.playwright;
  if (!bin) {
    throw new Error(
      `${pkgPath} declares no \`bin.playwright\` — cannot locate the Playwright CLI to install a browser with.`,
    );
  }
  // playwright-core is playwright's own nested dependency, so it is resolved
  // from playwright's directory, not from the repo root.
  const coreDir = await resolvePackageDir("playwright-core", pkgDir);
  const corePkgPath = join(coreDir, "package.json");
  const core = JSON.parse(await readFile(corePkgPath, "utf8")) as {
    version?: string;
    exports?: Record<string, unknown>;
  };
  if (!core.version) {
    throw new Error(`${corePkgPath} declares no \`version\`.`);
  }
  const coreBundle = core.exports?.["./lib/coreBundle"];
  if (typeof coreBundle !== "string") {
    throw new Error(
      `${corePkgPath} exports no \`./lib/coreBundle\` file — cannot ask Playwright's registry for the executables.`,
    );
  }
  return {
    cli: join(pkgDir, bin),
    coreVersion: core.version,
    coreBundle: join(coreDir, coreBundle),
  };
}

/**
 * The child that records the executables (`scripts/record-executables.ts`,
 * run by path). It asks Playwright's own registry — with
 * `PLAYWRIGHT_BROWSERS_PATH` set to the install's dir — for the headed and
 * headless-shell executables, and writes what it answers. A child, not this
 * process: the registry fixes its browsers path when it is first loaded, and
 * this process may already have loaded it with another one.
 */
const RECORD_EXECUTABLES = scriptPath(
  "plugins/infra/plugins/deps/plugins/playwright-browser/scripts/record-executables.ts",
);

/**
 * The installer kind for a browser build Playwright pins.
 *
 * - **Identity**: the `playwright-core` version resolved through this plugin's
 *   module graph (the same graph `launchChromium` imports from), plus the
 *   browser and the platform. Bumping the `playwright` pin is a new identity, so
 *   a new install beside the old one; the deps sweep reclaims the old one.
 * - **Install**: `<bun> <playwright cli> install chromium` with
 *   `PLAYWRIGHT_BROWSERS_PATH` = the install's `env/` (its progress lands in the
 *   install log), then a one-line child records the executables Playwright
 *   reports for that path in `env/executables.json`. The shared
 *   `~/Library/Caches/ms-playwright` is never touched.
 * - **Intact**: both recorded executables exist, so a payload deleted by hand
 *   reads as absent and is installed again.
 * - **Staying current**: no updater of its own. It follows the `playwright`
 *   npm pin; the declaration says so in `updates: { none }`.
 */
export function playwrightBrowser(opts: {
  browser: PlaywrightBrowserName;
}): PlaywrightBrowserSource {
  const { browser } = opts;
  return {
    kind: "playwright-browser",
    label: `${browser}, at the revision this checkout's playwright-core pins`,
    browser,
    identityPaths: {
      everyRead:
        "playwright-core's version is read from node_modules, which a checkout watch never hears and which moves at bun install, after bun.lock; deriving it reads two package.json files, no spawn",
    },

    async identityInputs(root) {
      const { coreVersion } = await resolvePlaywright(root);
      return {
        browser,
        playwrightCore: coreVersion,
        platform: `${process.platform}/${process.arch}`,
      };
    },

    async install(ctx: InstallContext) {
      const pw = await resolvePlaywright(ctx.root);
      await mkdir(ctx.dir, { recursive: true });
      // The installer's own env, pointed at this install. `process.execPath`
      // + the resolved CLI, never a package runner: see `resolvePlaywright`.
      const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: ctx.dir };
      await ctx.run([process.execPath, pw.cli, "install", browser], {
        cwd: ctx.root,
        env,
        timeoutMs: INSTALL_TIMEOUT_MS,
      });
      await ctx.run(
        [
          process.execPath,
          RECORD_EXECUTABLES,
          pw.coreBundle,
          join(ctx.dir, BROWSER_EXECUTABLES_FILE),
          pw.coreVersion,
        ],
        { cwd: ctx.root, env, timeoutMs: MINUTE },
      );
      // Playwright answered success; now hold it to what it reported.
      const read = await readBrowserExecutables(ctx.dir);
      if (!read.ok) {
        throw new Error(
          `playwright install ${browser} finished, but ${read.reason}`,
        );
      }
      ctx.log(
        `${browser}: headless shell ${read.executables.headlessShell}, headed ${read.executables.headed}`,
      );
      await assertSystemLibraries(read.executables.headlessShell, pw.cli);
    },

    isIntact: async (dir) => (await readBrowserExecutables(dir)).ok,
  };
}

/**
 * Linux: the browser links against system libraries (NSS, ATK, libgbm, ALSA, …)
 * that a server image does not ship and Playwright does not download. Without
 * them every launch fails, minutes later and inside whatever check or script
 * launched it. So the install is not ready until the dynamic linker resolves
 * every one, and its failure names the one root command that installs them.
 * macOS ships everything the browser links against.
 */
async function assertSystemLibraries(
  binary: string,
  cli: string,
): Promise<void> {
  if (process.platform !== "linux") return;
  const { stdout } = await spawnExpectOk(["ldd", binary], {
    timeoutMs: MINUTE,
  });
  const missing = stdout
    .split("\n")
    .filter((l) => l.includes("=> not found"))
    .map((l) => l.trim().split(" ")[0]);
  if (missing.length > 0) {
    throw new Error(
      `the browser cannot start on this host: system libraries missing (${missing.join(", ")}). Install them once, as root: sudo ${process.execPath} ${cli} install-deps chromium`,
    );
  }
}

/**
 * The OS packages a browser runs against on Linux, as Playwright itself knows
 * them: its `install-deps` carries the package list per distribution release
 * (Ubuntu 22.04 and 24.04 name half of them differently), so the declaration
 * hands the check and the install to it rather than listing names. Checked
 * with `install-deps --dry-run` (an apt simulation, as the user); installed
 * with `install-deps` as root, by install.sh. Both run the Playwright this
 * plugin resolves in the checkout asked, the same one `launchChromium`
 * launches through.
 */
export function playwrightSystemPackages(opts: {
  browser: PlaywrightBrowserName;
  forUser: string;
}): ToolInstalledPackages {
  const { browser, forUser } = opts;
  return {
    forUser,
    async check(root) {
      const pw = await resolvePlaywright(root);
      const result = await spawnCaptured(
        [process.execPath, pw.cli, "install-deps", "--dry-run", browser],
        { cwd: root, timeoutMs: 2 * MINUTE },
      );
      return readDryRun(result.exitCode, `${result.stdout}\n${result.stderr}`);
    },
    async installCommand(root) {
      const pw = await resolvePlaywright(root);
      return [process.execPath, pw.cli, "install-deps", browser];
    },
  };
}

const ALL_INSTALLED = "All system dependencies are installed.";
const MISSING_HEADER = /^Missing system dependencies \(\d+\):$/m;

/**
 * What `playwright install-deps --dry-run` answered: exit 0 with "All system
 * dependencies are installed." is present; exit 1 with its "Missing system
 * dependencies (N):" list is missing; anything else — apt could not simulate
 * (package lists never fetched), or a wording this does not know — is
 * unknown, with the output as the reason, never read as present.
 */
export function readDryRun(
  exitCode: number,
  output: string,
): ToolPackagesCheck {
  if (exitCode === 0 && output.includes(ALL_INSTALLED))
    return { kind: "present" };
  const header = MISSING_HEADER.exec(output);
  if (exitCode !== 0 && header !== null) {
    const packages = output
      .slice(header.index + header[0].length)
      .split("\n")
      .map((line) => /^ {2}(\S+)$/.exec(line)?.[1])
      .filter((p): p is string => p !== undefined);
    if (packages.length > 0) return { kind: "missing", packages };
  }
  return {
    kind: "unknown",
    reason: `playwright install-deps --dry-run exited ${exitCode}: ${output.trim().split("\n").slice(-5).join(" / ")}`,
  };
}

/**
 * Who closes the browser when this process is told to stop (SIGTERM, SIGINT,
 * SIGHUP) — required on every launch, because the two answers are both right
 * for someone and the wrong one breaks a real case:
 *
 * - `"process"` — the process has its own shutdown (a backend's graceful
 *   drain, a host bin's signal handler) and closes the browser in it.
 *   Playwright installs NO signal handler; its `exit` handler still kills the
 *   browser when the process exits, so nothing outlives it. Playwright's
 *   default would be a second shutdown path racing the first: on SIGTERM it
 *   closes every browser it launched at once, while the backend is still
 *   draining the jobs using them — a thumbnail render cut short by its own
 *   backend's planned restart, recorded as a failed attempt
 *   (prototypes.render-thumbnail, 2026-11-10..12, each within seconds of a
 *   main deploy). Its SIGINT handler even exits the process (code 130),
 *   skipping the drain whole.
 * - `"playwright"` — the process has no shutdown of its own (a CLI script):
 *   Playwright's default handlers close the browser on those signals. Without
 *   them a Ctrl-C would kill the script and leave the browser running, since a
 *   signal death never runs `exit` handlers.
 */
export type ChromiumSignalOwner = "process" | "playwright";

/** The three Playwright switches {@link ChromiumSignalOwner} decides — never passed directly. */
type SignalHandlingOptions = "handleSIGINT" | "handleSIGTERM" | "handleSIGHUP";

function signalHandling(
  owner: ChromiumSignalOwner,
): Pick<LaunchOptions, SignalHandlingOptions> {
  const playwrightHandles = owner === "playwright";
  return {
    handleSIGINT: playwrightHandles,
    handleSIGTERM: playwrightHandles,
    handleSIGHUP: playwrightHandles,
  };
}

/**
 * Where a launched browser's sound goes: nowhere unless the launch says
 * `audio: "speakers"` — see {@link audioArgs}.
 */
export type ChromiumAudio = "none" | "speakers";

/**
 * The switch that keeps a launched browser off the machine's audio device,
 * unless the launch asked for it.
 *
 * Every Chromium launched here is driven by code — an agent's e2e run, the
 * agent browser, a fetch, a thumbnail — on the machine its user is working
 * at, and none of them is listened to: a page that plays (voice mode
 * speaking, a video) played on the user's real speakers. Playwright's own
 * `--mute-audio` is no answer: it covers only its headless launches, as a
 * DEFAULT argument (`--headed`, or an `ignoreDefaultArgs` dropping it, played
 * out loud — an agent's echo spike did exactly that, 2026-12-18,
 * task-1797550396-fgrnr9), and even muted, Chromium still opens an output
 * stream on the device and feeds it zeros (seen in CoreAudio's
 * `kAudioProcessPropertyIsRunningOutput` for every launch mode).
 * `--disable-audio-output` makes Chromium's audio manager use a fake output:
 * no stream is ever opened on a device. Passed as an explicit argument, no
 * `ignoreDefaultArgs` drops it.
 *
 * The page still plays: the fake output pulls the audio at real time, so the
 * Web Audio clock runs, playback events fire, and a test asserts on the
 * samples it played (the frames a socket carried, an AnalyserNode) — never on
 * the speakers. `"speakers"` is for a browser a person watches (`--watch`,
 * which refuses a shell without a terminal, so an agent never gets one).
 */
function audioArgs(audio: ChromiumAudio | undefined): string[] {
  return audio === "speakers" ? [] : ["--disable-audio-output"];
}

/** `chromium.launch` options, minus the two that pick the binary: the install does. */
export type ChromiumLaunchOptions = Omit<
  LaunchOptions,
  "executablePath" | "channel" | SignalHandlingOptions
> & {
  /** Who closes the browser on a stop signal — see {@link ChromiumSignalOwner}. */
  signals: ChromiumSignalOwner;
  /** No audio device unless `"speakers"` — see {@link audioArgs}. */
  audio?: ChromiumAudio;
};

/**
 * The switches every headless launch on macOS gets, so the headless shell
 * draws on the machine's GPU instead of the software rasterizer it falls back
 * to (SwiftShader) — no option to turn it off, so no run can measure or render
 * on software by forgetting one.
 *
 * Measured 2026-12-01 (M5 Pro, chrome-headless-shell 1255): `--enable-gpu`
 * alone gives WebGL on "ANGLE Metal Renderer: Apple M5 Pro" (`--use-angle=metal`
 * implied, `--ignore-gpu-blocklist` changes nothing) and a real WebGPU adapter
 * (`apple metal-3`, not the fallback one); without it, WebGL is SwiftShader and
 * `navigator.gpu.requestAdapter()` answers null. A page drawing on software
 * costs CPU cores and wrong timings (a Pixi teardown took 300–700 ms against a
 * few ms on the GPU, task-1796160188-az3luj), and some pages draw differently
 * (Google's vector map falls back to raster). No window either way. Pages
 * from the open web (browser-fetch, prototype thumbnails) reach the GPU
 * process too, as in the user's own Chrome: the sandbox is unchanged.
 * `launchBarePersistentChromium` (the Browser app) builds its own argv and
 * is not covered.
 *
 * macOS only: no Linux host with or without a GPU was measured, and a server
 * image (main's unattended deploy runs browser-fetch and thumbnails) is where
 * a GPU switch could fail at launch.
 */
const HEADLESS_GPU_ARGS: readonly string[] =
  process.platform === "darwin" ? ["--enable-gpu"] : [];

/**
 * Launch the installed Chromium. Taking a `Ready` makes "launched without
 * ensuring" a type error.
 *
 * Headless (the default) runs the recorded `chrome-headless-shell`; `headless:
 * false` runs the recorded headed binary — the pair Playwright itself would
 * pick for each mode. `playwright` is imported here, lazily (seconds of module
 * evaluation nobody should pay at boot), from the same module graph the
 * identity was resolved through.
 */
export async function launchChromium(
  ready: Ready<PlaywrightBrowserSource>,
  opts: ChromiumLaunchOptions,
): Promise<Browser> {
  refuseInsideOsSandbox();
  const read = await readBrowserExecutables(ready.dir);
  if (!read.ok) {
    throw new Error(
      `${ready.dep.id} is no longer intact (${read.reason}) — reinstall it: ./equin deps install ${ready.dep.id}`,
    );
  }
  const { signals, audio, ...launch } = opts;
  const headless = launch.headless ?? true;
  const { chromium } = await import("playwright");
  return chromium.launch({
    ...launch,
    ...signalHandling(signals),
    // The headed binary draws on the GPU already, headless (Chrome's own
    // `--headless=new` in `args`) or not.
    args: [
      ...(launch.args ?? []),
      ...(headless ? HEADLESS_GPU_ARGS : []),
      ...audioArgs(audio),
    ],
    headless,
    executablePath: headless
      ? read.executables.headlessShell
      : read.executables.headed,
  });
}

/**
 * Chromium cannot start inside an OS sandbox (Claude Code's Bash sandbox, on
 * macOS): it registers a Mach service at start and the profile refuses it
 * (`bootstrap_check_in …MachPortRendezvousServer: Permission denied (1100)`),
 * which Playwright reports minutes later as a launch that timed out. Say so
 * at once, with where a sandboxed script's browser comes from.
 *
 * No flaw: whether this process is confined is the kernel's answer, read
 * here; the launch's signature cannot carry it.
 */
function refuseInsideOsSandbox(): void {
  if (!insideOsSandbox()) return;
  throw new Error(
    "Chromium cannot start inside the Agent Bash sandbox (macOS refuses the Mach service it registers at start). " +
      "A script gets its browser from outside the sandbox: the e2e harness's withBrowser does it by itself " +
      "(infra/launcher/agent-sandbox/outside-browser's leaseOutsideBrowser), and so does the layout geometry suite. " +
      "A launch on a persistent profile or with an extension has no outside path: it needs an unsandboxed session.",
  );
}

/** What a served launch may choose: the binary's mode and the switches of {@link launchChromium}. */
export type ChromiumServerLaunchOptions = Pick<
  ChromiumLaunchOptions,
  "signals" | "audio" | "headless" | "args" | "timeout"
>;

/**
 * Launch the installed Chromium as a Playwright browser server on loopback:
 * another process drives it with {@link connectChromium} on the returned
 * server's `wsEndpoint()`. The binary and switches are {@link launchChromium}'s.
 *
 * What a connected client cannot choose is the point: the launch (binary,
 * arguments, profile, downloads and traces folders) is this process's, a
 * client's `recordVideo.dir` is dropped by Playwright's server, and video,
 * trace, HAR and download files are written in this process's artifacts
 * folder and streamed to the client, which saves them itself. The contexts a
 * client created are closed when it disconnects; the browser stays until the
 * server is closed.
 */
export async function launchChromiumServer(
  ready: Ready<PlaywrightBrowserSource>,
  opts: ChromiumServerLaunchOptions,
): Promise<BrowserServer> {
  refuseInsideOsSandbox();
  const read = await readBrowserExecutables(ready.dir);
  if (!read.ok) {
    throw new Error(
      `${ready.dep.id} is no longer intact (${read.reason}) — reinstall it: ./equin deps install ${ready.dep.id}`,
    );
  }
  const { signals, audio, ...launch } = opts;
  const headless = launch.headless ?? true;
  const { chromium } = await import("playwright");
  return chromium.launchServer({
    ...launch,
    ...signalHandling(signals),
    args: [
      ...(launch.args ?? []),
      ...(headless ? HEADLESS_GPU_ARGS : []),
      ...audioArgs(audio),
    ],
    headless,
    executablePath: headless
      ? read.executables.headlessShell
      : read.executables.headed,
    // Loopback by number: "localhost" resolves to ::1 first on macOS, and a
    // client that resolves it to 127.0.0.1 would find nothing.
    host: "127.0.0.1",
  });
}

/** `chromium.launchPersistentContext` options, minus the two that pick the binary. */
export type PersistentChromiumLaunchOptions = Omit<
  NonNullable<Parameters<BrowserType["launchPersistentContext"]>[1]>,
  "executablePath" | "channel" | SignalHandlingOptions
> & {
  /** Who closes the browser on a stop signal — see {@link ChromiumSignalOwner}. */
  signals: ChromiumSignalOwner;
  /** No audio device unless `"speakers"` — see {@link audioArgs}. */
  audio?: ChromiumAudio;
  /**
   * Launch a binary DERIVED from the installed one rather than the installed
   * one itself — e.g. a copy of the headed app bundle re-flagged for the OS.
   * Takes the installed executable's path (the one `headless` picks) and
   * returns the path to launch; the install stays the only source.
   */
  derive?: (executable: string) => Promise<string>;
  /**
   * `false`: Chromium starts with NO window — Playwright's own command line,
   * minus the startup `about:blank` page, plus `--no-startup-window`; the
   * context has no page until one is created. A headed browser nobody looks
   * at needs it: the startup window is drawn on the user's screen. Default
   * `true` (Playwright's launch, which waits for that page).
   */
  startupWindow?: boolean;
};

/**
 * Launch the installed Chromium on a persistent profile (`userDataDir`):
 * cookies, logins and storage survive the process. The same binary choice as
 * {@link launchChromium} (headless shell by default, the headed binary with
 * `headless: false`). The browser is the returned context's — closing the
 * context closes it and flushes the profile.
 */
export async function launchPersistentChromium(
  ready: Ready<PlaywrightBrowserSource>,
  userDataDir: string,
  opts: PersistentChromiumLaunchOptions,
): Promise<BrowserContext> {
  refuseInsideOsSandbox();
  const read = await readBrowserExecutables(ready.dir);
  if (!read.ok) {
    throw new Error(
      `${ready.dep.id} is no longer intact (${read.reason}) — reinstall it: ./equin deps install ${ready.dep.id}`,
    );
  }
  const { derive, signals, audio, startupWindow = true, ...launchOpts } = opts;
  const headless = launchOpts.headless ?? true;
  const installed = headless
    ? read.executables.headlessShell
    : read.executables.headed;
  const executablePath = derive ? await derive(installed) : installed;
  const { chromium } = await import("playwright");
  const options = {
    ...launchOpts,
    ...signalHandling(signals),
    args: [
      ...(launchOpts.args ?? []),
      ...(headless ? HEADLESS_GPU_ARGS : []),
      ...audioArgs(audio),
    ],
    headless,
    executablePath,
  };
  if (startupWindow)
    return chromium.launchPersistentContext(userDataDir, options);
  const argv = await playwrightArgv(chromium, userDataDir, options);
  return chromium.launchPersistentContext(userDataDir, {
    ...options,
    // Playwright's persistent launch waits for a first page unless it adds no
    // argument of its own: hand it its own command line, windowless.
    ignoreDefaultArgs: true,
    args: windowlessArgv(argv),
  });
}

/**
 * The exact argv Playwright launches Chromium with for these options: read by
 * launching a stub executable that records its arguments and exits — so a
 * windowless launch carries every default switch of the installed Playwright
 * (profile encryption included: `--use-mock-keychain` decides whether saved
 * logins decrypt) instead of a copy that drifts.
 */
export async function playwrightArgv(
  chromium: BrowserType,
  userDataDir: string,
  options: NonNullable<Parameters<BrowserType["launchPersistentContext"]>[1]>,
): Promise<string[]> {
  const dir = await mkdtemp(join(tmpdir(), "chromium-argv-"));
  try {
    const stub = join(dir, "chromium");
    const out = `${stub}.argv`;
    await writeFile(
      stub,
      `#!/bin/sh\nprintf '%s\\0' "$@" > "$0.argv"\nexit 1\n`,
      {
        mode: 0o755,
      },
    );
    const launched = await chromium
      .launchPersistentContext(userDataDir, {
        ...options,
        executablePath: stub,
        timeout: MINUTE,
      })
      .then(
        async (ctx) => {
          await ctx.close();
          return null;
        },
        (err: unknown) => err,
      );
    if (launched === null) throw new Error("the argv stub launched a browser");
    const text = await readFile(out, "utf8").catch((err: unknown) => {
      throw new Error(
        `Playwright never ran the argv stub (${String(err)}); its launch failed with: ${String(launched)}`,
      );
    });
    return text.split("\0").slice(0, -1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Playwright's persistent-launch argv without its startup page, windowless. */
export function windowlessArgv(argv: readonly string[]): string[] {
  const pages = argv.filter((a) => !a.startsWith("-"));
  if (pages.length !== 1 || pages[0] !== "about:blank") {
    throw new Error(
      `expected Playwright's argv to open exactly about:blank, got: ${JSON.stringify(pages)}`,
    );
  }
  return [...argv.filter((a) => a !== "about:blank"), "--no-startup-window"];
}

/**
 * Connect to a Chromium another process launched and bound (`browser.bind()`,
 * a pipe path) — the agent browser's shared one. Nothing is installed or
 * launched here: the binder's install runs it. `close()` on the result drops
 * this connection only; the browser and the pages it holds stay up.
 */
export async function connectChromium(endpoint: string): Promise<Browser> {
  const { chromium } = await import("playwright");
  return chromium.connect(endpoint);
}
