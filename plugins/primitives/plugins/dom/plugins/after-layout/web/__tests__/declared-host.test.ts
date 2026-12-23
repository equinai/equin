import { afterEach, expect, it, vi } from "vitest";

/**
 * Reads run at once because the test setup DECLARED a host with no layout
 * engine, whatever the DOM library calls itself: read from a "jsdom" user
 * agent, every other library's reads waited for a delivery that never fires.
 */
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("runs reads at once under another DOM library's user agent", async () => {
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 HappyDOM/20" });
  vi.resetModules();
  const { afterLayout } = await import("../internal/after-layout");
  const read = vi.fn();
  afterLayout(read);
  expect(read).toHaveBeenCalledOnce();
});
