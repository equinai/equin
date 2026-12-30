import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as WebSdkCore from "@plugins/framework/plugins/web-sdk/core";
import type * as Namespace from "@plugins/infra/plugins/namespace/core";

// The registry App.tsx boots from, replaced by a fake eager plugin per test
// that contributes one Core.Boot task (plus a Core.Root proving the app shows).
// Hoisted above every import, so the id is loaded here, not bound from the
// file's own (later) import.
const registry = await vi.hoisted(async () => {
  const { MAIN_COMPOSITION_ID } = await vi.importActual<typeof Namespace>(
    "@plugins/infra/plugins/namespace/core",
  );
  return {
    webEntries: [] as {
      pluginPath: string;
      id: string;
      loader: () => Promise<{ default: unknown }>;
      dependsOn: string[];
    }[],
    webScopedEntries: [],
    composition: { id: MAIN_COMPOSITION_ID, home: null },
  };
});
vi.mock("@composition-web-registry", () => registry);

vi.mock("@plugins/framework/plugins/web-sdk/core", async (importOriginal) => {
  const real = await importOriginal<typeof WebSdkCore>();
  return {
    ...real,
    partitionWebEntries: <T extends { id: string }>(entries: T[]) => ({
      eager: entries.filter((e) => !e.id.startsWith("deferred.")),
      deferred: entries.filter((e) => e.id.startsWith("deferred.")),
    }),
  };
});

const reported = vi.hoisted(() => [] as { message: string }[]);
vi.mock("@plugins/reports/web", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  report: (body: { message: string }) => {
    reported.push(body);
    return Promise.resolve(null);
  },
}));

import { useLayoutEffect } from "react";
import { cleanup, render, waitFor } from "@testing-library/react";
import { Core } from "@plugins/framework/plugins/web-sdk/core";
import { resetDeferredLoadStateForTests } from "@plugins/framework/plugins/web-sdk/core/testing";
import { NotificationsClient } from "@plugins/network/plugins/live/plugins/live-state/web/testing";
import { hideFrame } from "@plugins/primitives/plugins/perfs/plugins/first-frame/web";
import {
  backgroundLoadsHeld,
  startBackgroundLoad,
} from "@plugins/primitives/plugins/networking/plugins/background-loads/core";
import App from "../App";

/**
 * The boot is what the visitor waits on: a background load (an idle code
 * preload) asked for while it runs waits until the first app frame has been
 * painted — committed is not enough, the page can still be hidden for its
 * icons — instead of sharing the link with what that paint needs
 * (report-1795765021-3jqcwb, report-1798553283-skzf5w). One test: the hold is the page's, taken once
 * when App.tsx evaluates.
 */

beforeEach(() => {
  resetDeferredLoadStateForTests();
  reported.length = 0;
  vi.spyOn(NotificationsClient.prototype, "connect").mockImplementation(
    () => {},
  );
  // jsdom has no constructable sheets, and says no page is visible.
  vi.stubGlobal(
    "CSSStyleSheet",
    class {
      replaceSync(): void {}
    },
  );
  Object.defineProperty(document, "adoptedStyleSheets", {
    configurable: true,
    writable: true,
    value: [],
  });
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  resetDeferredLoadStateForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("App — deferred plugins and background loads during the boot", () => {
  it("holds them until the first app frame has been painted", async () => {
    expect(backgroundLoadsHeld()).toBe(true);
    let finishBoot!: () => void;
    const booted = new Promise<void>((r) => (finishBoot = r));
    let started = false;
    // What the icons' first-frame gate does in the app's first commit.
    let show!: () => void;
    const HiddenApp = () => {
      useLayoutEffect(() => {
        show = hideFrame();
      }, []);
      return <div data-testid="app">app</div>;
    };
    registry.webEntries.length = 0;
    registry.webEntries.push({
      pluginPath: "shell/plugins/fake-boot",
      id: "shell.plugins.fake-boot",
      loader: async () => {
        // Asked for while the eager tier evaluates, as a lazy component's
        // `preload: "idle"` is.
        startBackgroundLoad(() => (started = true));
        return {
          default: {
            description: "fake",
            contributions: [
              Core.Boot({
                label: "Fake snapshot",
                ifUnavailable: "block",
                run: () => booted,
              }),
              Core.Root({
                component: HiddenApp,
                scope: "page",
              }),
            ],
          },
        };
      },
      dependsOn: [],
    });
    let deferredAsked = false;
    registry.webEntries.push({
      pluginPath: "fake/plugins/deferred",
      id: "deferred.fake",
      loader: async () => {
        deferredAsked = true;
        return { default: { description: "fake", contributions: [] } };
      },
      dependsOn: [],
    });
    const { container, findByTestId } = render(<App />);
    await waitFor(() => {
      expect(container.textContent).toContain("Fake snapshot");
    });
    expect(started).toBe(false);
    finishBoot();
    await findByTestId("app");
    // Committed, hidden: frames go by, nothing starts.
    await new Promise((r) => setTimeout(r, 100));
    expect(started).toBe(false);
    expect(deferredAsked).toBe(false);
    show();
    await waitFor(() => expect(deferredAsked).toBe(true));
    await waitFor(() => expect(started).toBe(true));
    expect(backgroundLoadsHeld()).toBe(false);
  });
});
