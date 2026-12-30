import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { whenFramePainted } from "@plugins/primitives/plugins/perfs/plugins/first-frame/web";
import { pageRuntimeSymbols } from "@plugins/ui/plugins/icons/web";
import { useFirstFrameGate } from "../internal/first-frame";
import { createRuntimeSymbolLoader } from "../internal/runtime-symbol-loader";

// One test: the gate holds the page's first frame, once per page.
beforeEach(() => {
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
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("what waits for the first paint waits for the first frame's glyphs", async () => {
  const pending = vi
    .spyOn(pageRuntimeSymbols, "pendingCount")
    .mockReturnValue(1);
  let glyphsChanged = (): void => {};
  vi.spyOn(pageRuntimeSymbols, "subscribe").mockImplementation((l) => {
    glyphsChanged = l;
    return () => {};
  });
  const loader = createRuntimeSymbolLoader(() => {});
  const hashes = { current: null };
  function Host() {
    useFirstFrameGate(loader, hashes, false);
    return null;
  }
  render(<Host />);
  let painted = false;
  const done = whenFramePainted().then(() => (painted = true));
  await new Promise((r) => setTimeout(r, 100));
  expect(document.adoptedStyleSheets.length).toBe(1);
  expect(painted).toBe(false);

  pending.mockReturnValue(0);
  glyphsChanged();
  expect(document.adoptedStyleSheets.length).toBe(0);
  await done;
  expect(painted).toBe(true);
});
