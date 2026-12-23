// What the DOM suites need from `bun test` before `test/setup.ts` runs: the
// half of `vitest.config.ts` that is config there and code here. The two stay
// in step until vitest is dropped: an alias or an asset import added to one is
// added to the other. `@browser-host/*` needs nothing: vitest must be told to
// leave it external, Bun leaves an unresolved dynamic import to fail when run.

import { plugin } from "bun";
import { afterAll, beforeAll } from "bun:test";
import { appendFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  DOM_BEAT_EVERY_MS,
  formatDomProgress,
  type DomProgressStep,
} from "@plugins/framework/plugins/cli/plugins/test/core";
import {
  FONT_IMPORT_RE,
  fontDataUrl,
  fontModuleCode,
} from "@plugins/framework/plugins/font-import/core";
import {
  IMAGE_IMPORT_RE,
  imageDataUrl,
  imageModuleCode,
  importedImageSize,
} from "@plugins/framework/plugins/image-import/core";
import { readEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { readFileSync } from "@plugins/packages/plugins/timed-fs/core";

// As in vitest.config.ts: a run without a data root of its own would be on the
// root every running app uses.
if (readEnv("TEST_DATA_ROOT") === undefined)
  throw new Error(
    "[test] this DOM run has no data root of its own. Run tests with `./equin test [paths]`.",
  );

// What this worker is doing, for the run that started it (cli/test core
// dom-progress.ts): the preload runs once per test file, so it knows the file
// and the process, and a run can end the one worker stuck in a loop that bun's
// own limit, a timer on that same loop, can never interrupt.
const progressPath = readEnv("TEST_DOM_PROGRESS");
if (progressPath !== undefined) {
  const file = relative(process.cwd(), Bun.main);
  const say = (step: DomProgressStep): void => {
    const { user, system } = process.cpuUsage();
    const cpuMs = (user + system) / 1000;
    appendFileSync(
      progressPath,
      formatDomProgress({ step, pid: process.pid, file, cpuMs }),
    );
  };
  say("start");
  const beat = setInterval(() => say("beat"), DOM_BEAT_EVERY_MS);
  beat.unref();
  beforeAll(() => say("loaded"));
  // Hooks run last-registered first: this is the file's last one.
  afterAll(() => {
    clearInterval(beat);
    say("end");
  });
}

// Workaround for a Bun 1.5.0 bug: with the jsdom environment, the global
// `reportError` is still Bun's own, which fails the run at once and never
// dispatches the `error` event at `window` that a browser does. So a suite
// listening for a reported error (demo-scope) saw nothing, and React, which
// calls `reportError` for an error no boundary caught, could not be listened to
// either. This one does what the HTML spec says: a cancelable `error` event at
// `window`, and the native report (a failed run) unless a listener cancels it.
// Delete it once Bun dispatches the event itself. Installed before anything
// loads react-dom, which reads the global once.
const nativeReportError = globalThis.reportError;
globalThis.reportError = (error: unknown): void => {
  const event = new window.ErrorEvent("error", {
    bubbles: false,
    cancelable: true,
    message: error instanceof Error ? error.message : String(error),
    error,
  });
  if (window.dispatchEvent(event)) nativeReportError(error);
};

const REPO_ROOT = join(import.meta.dir, "..");
const WEB_REGISTRY = join(
  REPO_ROOT,
  "plugins/framework/plugins/web-sdk/core/web.generated.ts",
);
const EMPTY_CATALOG = join(
  REPO_ROOT,
  "plugins/framework/plugins/web-core/web/__tests__/empty-web-catalog.ts",
);

plugin({
  name: "dom-test-imports",
  setup(build) {
    build.onResolve({ filter: /^@composition-web-registry$/ }, () => ({
      path: WEB_REGISTRY,
    }));
    build.onResolve(
      { filter: /^@composition-web-catalog(-on-demand)?$/ },
      () => ({ path: EMPTY_CATALOG }),
    );
    build.onLoad({ filter: IMAGE_IMPORT_RE }, ({ path }) => {
      const bytes = new Uint8Array(readFileSync(path));
      return {
        contents: imageModuleCode(
          JSON.stringify(imageDataUrl(path, bytes)),
          importedImageSize(path, bytes),
        ),
        loader: "js",
      };
    });
    build.onLoad({ filter: FONT_IMPORT_RE }, ({ path }) => {
      const bytes = new Uint8Array(readFileSync(path));
      return {
        contents: fontModuleCode(
          path,
          JSON.stringify(fontDataUrl(path, bytes)),
        ),
        loader: "js",
      };
    });
  },
});
