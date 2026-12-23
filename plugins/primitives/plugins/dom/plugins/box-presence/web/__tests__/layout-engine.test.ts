/**
 * The host's declaration (made by the shared setup) is what every reader
 * asks, and holds for the whole process.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { hasLayoutEngine } from "../internal/layout-engine";
import { declareNoLayoutEngine } from "../testing";

describe("hasLayoutEngine", () => {
  afterEach(() => {
    vi.resetModules();
  });

  it("is false on a host that declared it has none", () => {
    expect(hasLayoutEngine()).toBe(false);
  });

  it("outlives a reset module registry", async () => {
    vi.resetModules();
    const fresh = await import("../internal/layout-engine");
    expect(fresh.hasLayoutEngine).not.toBe(hasLayoutEngine);
    expect(fresh.hasLayoutEngine()).toBe(false);
  });

  it("refuses a second declaration", () => {
    expect(() => declareNoLayoutEngine()).toThrow(/called twice/);
  });
});
