// The hidden rule every client latency consumer reads: how much of a span the
// page was hidden (or frozen) in — a stretch still in progress included.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pausesDuring, runBeats } from "../internal/pauses";

let visibility: DocumentVisibilityState = "visible";
vi.spyOn(document, "visibilityState", "get").mockImplementation(
  () => visibility,
);
function setVisibility(next: DocumentVisibilityState): void {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

let stop: () => void;
beforeEach(() => {
  stop = runBeats();
});
afterEach(() => stop());

describe("pausesDuring — silent while visible", () => {
  const perf = vi.spyOn(performance, "now");
  afterEach(() => {
    perf.mockReset();
  });

  /** Visible at `at`, then nothing runs for `wallMs`, of which `awakeMs` awake. */
  function silence(at: number, wallMs: number, awakeMs: number): void {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(at);
    perf.mockReturnValue(1_000);
    setVisibility("hidden");
    setVisibility("visible");
    vi.setSystemTime(at + wallMs);
    perf.mockReturnValue(1_000 + awakeMs);
  }

  it("a silence that ends visible is a stall", () => {
    silence(40_000_000, 60_000, 60_000);
    expect(pausesDuring(40_000_000, 40_060_000)).toEqual({
      hiddenMs: 0,
      stalledMs: 60_000,
    });
  });

  it("one the page wakes from out of view is a stall too, hidden only from then on", () => {
    // WebKit suspends the page first and tells it `hidden` on waking.
    silence(145_000_000, 9_000_000, 9_000_000);
    setVisibility("hidden");
    vi.setSystemTime(154_000_500);
    expect(pausesDuring(145_000_000, 154_000_500)).toEqual({
      hiddenMs: 500,
      stalledMs: 9_000_000,
    });
  });

  it("a beating page has none", () => {
    vi.useFakeTimers();
    vi.setSystemTime(70_000_000);
    setVisibility("hidden");
    setVisibility("visible");
    perf.mockImplementation(() => Date.now());
    pausesDuring(0, 0);
    vi.advanceTimersByTime(60_000);
    expect(pausesDuring(70_000_000, 70_060_000).stalledMs).toBe(0);
  });

  it("a device sleep is not one", () => {
    silence(50_000_000, 60_000, 800);
    expect(pausesDuring(50_000_000, 50_060_000).stalledMs).toBe(0);
  });

  it("nor is a silence under the bar", () => {
    silence(60_000_000, 4_900, 4_900);
    expect(pausesDuring(60_000_000, 60_004_900).stalledMs).toBe(0);
  });
});

afterEach(() => {
  setVisibility("visible");
  vi.useRealTimers();
});

describe("pausesDuring — hidden", () => {
  it("a stretch in progress counts from its start, not before", () => {
    vi.useFakeTimers();
    vi.setSystemTime(500_000);
    setVisibility("hidden");
    vi.setSystemTime(500_100);
    expect(pausesDuring(499_990, 500_050).hiddenMs).toBe(50);
    // A span that ended before the tab was hidden is still a visible one.
    expect(pausesDuring(499_900, 499_990).hiddenMs).toBe(0);
  });

  it("a hidden stretch inside the span counts; one before it does not", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    setVisibility("hidden");
    vi.setSystemTime(1_000_100);
    setVisibility("visible");
    vi.setSystemTime(1_000_500);
    // Only the hidden part of the span: the visible rest is still judged.
    expect(pausesDuring(1_000_050, 1_000_500).hiddenMs).toBe(50);
    expect(pausesDuring(1_000_200, 1_000_500).hiddenMs).toBe(0);
  });

  it("a Page Lifecycle freeze counts until resume", () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    document.dispatchEvent(new Event("freeze"));
    vi.setSystemTime(2_000_100);
    document.dispatchEvent(new Event("resume"));
    vi.setSystemTime(2_000_500);
    expect(pausesDuring(2_000_000, 2_000_500).hiddenMs).toBe(100);
    expect(pausesDuring(2_000_200, 2_000_500).hiddenMs).toBe(0);
  });

  it("no stall API in jsdom: stalls are 0", () => {
    const now = Date.now();
    expect(pausesDuring(now - 10_000, now).stalledMs).toBe(0);
  });
});
