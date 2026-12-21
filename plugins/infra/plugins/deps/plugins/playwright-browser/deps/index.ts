// The playwright-browser installer kind of infra/deps, host-only like the
// engine: a declaration of a browser build Playwright pins
// (`playwrightBrowser`, in a feature's `deps/index.ts`) and the ways to
// launch it once installed (`launchChromium` / `launchPersistentChromium` / `launchChromiumServer`, which take a `Ready`) or reach
// one another process bound (`connectChromium`).
export {
  connectChromium,
  launchChromium,
  launchChromiumServer,
  launchPersistentChromium,
  PLAYWRIGHT_BUNDLE_EXTERNAL,
  playwrightBrowser,
  playwrightSystemPackages,
} from "./internal/playwright-browser";
export { launchBarePersistentChromium } from "./internal/bare-persistent";
export type {
  BareChromium,
  BarePersistentChromiumLaunchOptions,
} from "./internal/bare-persistent";
export type {
  ChromiumAudio,
  ChromiumLaunchOptions,
  ChromiumServerLaunchOptions,
  ChromiumSignalOwner,
  PersistentChromiumLaunchOptions,
  PlaywrightBrowserName,
  PlaywrightBrowserSource,
} from "./internal/playwright-browser";
