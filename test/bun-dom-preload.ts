// What the DOM suites need from `bun test` before `test/setup.ts` runs: the
// half of `vitest.config.ts` that is config there and code here. The two stay
// in step until vitest is dropped: an alias or an asset import added to one is
// added to the other. `@browser-host/*` needs nothing: vitest must be told to
// leave it external, Bun leaves an unresolved dynamic import to fail when run.

import { plugin } from "bun";
import { join } from "node:path";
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
    "[test] this DOM run has no data root of its own. Run it through plugins/framework/plugins/cli/plugins/test/scripts/dom-under-bun.ts.",
  );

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
