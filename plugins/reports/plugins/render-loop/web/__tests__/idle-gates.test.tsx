// The idle gates judge the user idle through the WHOLE loop: no input for
// IDLE_MS before it is filed, a burst after a silent pause never inheriting the
// streak before it (the streak is judged at each delivery's first record, the
// lowest the windowed rate fell since — `nextStreakStart`), and no input during
// the attribution window — input there makes the profiled commits the user's
// (the demo's Places named Map's camera re-render as a "loop" that way).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { report } from "@plugins/reports/web";
import {
  RENDER_PROFILER_GLOBAL,
  type RenderProfilerWindow,
} from "@plugins/debug/plugins/render-profiler/core";
import { markDataArrived } from "@plugins/reports/plugins/render-loop/plugins/activity/core";
import { installRenderLoopDetector } from "../internal/render-loop-detector";

vi.mock("@plugins/reports/web", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  report: vi.fn(async () => null),
}));

const reportMock = vi.mocked(report);
let now = 0;
let uninstall: (() => void) | null = null;

async function frame(write: () => void, ms: number): Promise<void> {
  write();
  await Promise.resolve();
  await Promise.resolve();
  now += ms;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
}

/** One element under a plugin marker, flipping its class every frame. */
function flipper(): (i: number) => void {
  const root = document.createElement("div");
  root.dataset.pluginId = "map.google";
  const span = document.createElement("span");
  span.dataset.source = "pin-canvas.tsx:1";
  root.appendChild(span);
  document.body.appendChild(root);
  return (i) => {
    span.className = i % 2 === 0 ? "a" : "b";
  };
}

/** A profiler that answers at once with a quiet React. */
function quietProfiler(): void {
  (window as RenderProfilerWindow)[RENDER_PROFILER_GLOBAL] = {
    isRunning: () => false,
    start: () => {},
    stop: () => {},
    getReport: () => ({ commitsPerSec: 0, initiators: [] }),
    componentsAbove: () => [],
  } as unknown as RenderProfilerWindow[typeof RENDER_PROFILER_GLOBAL];
}

/** A pane holding `n` header items, each a marker over a box whose content
 *  `rerender` swaps (two childList records per item, the way one React commit
 *  replacing a button reads). */
function paneOfItems(n: number): { rerender: () => void } {
  const pane = document.createElement("div");
  pane.dataset.paneId = "website-foundations";
  const boxes: HTMLElement[] = [];
  for (let k = 0; k < n; k += 1) {
    const marker = document.createElement("span");
    marker.dataset.pluginId = `website.item-${k}`;
    const box = document.createElement("div");
    box.appendChild(document.createElement("button"));
    marker.appendChild(box);
    pane.appendChild(marker);
    boxes.push(box);
  }
  document.body.appendChild(pane);
  return {
    rerender: () => {
      for (const box of boxes) {
        box.firstChild?.remove();
        box.appendChild(document.createElement("button"));
      }
    },
  };
}

const input = () =>
  window.dispatchEvent(new Event("pointermove", { bubbles: true }));

beforeEach(() => {
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  uninstall = installRenderLoopDetector();
  now = 5000;
});

afterEach(() => {
  uninstall?.();
  uninstall = null;
  document.body.innerHTML = "";
  delete (window as RenderProfilerWindow)[RENDER_PROFILER_GLOBAL];
  reportMock.mockClear();
  vi.restoreAllMocks();
});

describe("render-loop idle gates", () => {
  it("a burst after a silent pause does not inherit the streak before it", async () => {
    const flip = flipper();
    // The user drives writes for 2 s (a pan)…
    for (let i = 0; i < 120; i += 1) {
      await frame(() => {
        input();
        flip(i);
      }, 1000 / 60);
    }
    // …stops; nothing is written for 2.5 s…
    now += 2500;
    // …then a short burst with no input (the map's tiles landing).
    for (let i = 0; i < 40; i += 1) await frame(() => flip(i), 1000 / 60);
    await settle();
    expect(reportMock).not.toHaveBeenCalled();
  });

  // report-1795102621-hbxrrq: equin.ai/foundations filed "subtree-cascade @
  // 11/s, sustained 32 h" for ONE commit landing 11 h after the last input.
  // The streak began at a burst while the user was active, nothing was written
  // after it, so no delivery ever judged the counter below threshold — and the
  // next burst, in a single delivery, inherited the 32 h.
  it("a one-delivery burst after a long silence does not inherit an old cascade streak", async () => {
    quietProfiler();
    const items = paneOfItems(11);
    // The user browsing: the header re-renders a few frames in a row.
    for (let i = 0; i < 5; i += 1) {
      await frame(() => {
        input();
        items.rerender();
      }, 1000 / 60);
    }
    // Nothing at all is written for 11 h.
    now += 11 * 3600 * 1000;
    // One commit re-renders every item, in one delivery.
    await frame(() => items.rerender(), 1000 / 60);
    await new Promise((r) => setTimeout(r, 1600));
    await settle();
    expect(reportMock).not.toHaveBeenCalled();
  });

  it("a one-delivery burst after a long silence does not inherit an old leaf streak", async () => {
    quietProfiler();
    const flip = flipper();
    for (let i = 0; i < 60; i += 1) {
      await frame(() => {
        input();
        flip(i);
      }, 1000 / 60);
    }
    now += 3600 * 1000;
    // 40 flips of one node in one delivery: 40/s on its own.
    await frame(() => {
      for (let i = 0; i < 40; i += 1) flip(i);
    }, 1000 / 60);
    await new Promise((r) => setTimeout(r, 1600));
    await settle();
    expect(reportMock).not.toHaveBeenCalled();
  });

  it("still files a cascade that keeps going while the user is idle", async () => {
    quietProfiler();
    const items = paneOfItems(11);
    for (let i = 0; i < 6 * 10; i += 1)
      await frame(() => items.rerender(), 100);
    await new Promise((r) => setTimeout(r, 1600));
    await settle();
    const cascades = reportMock.mock.calls.filter(([body]) =>
      body.message.startsWith("Render loop (cascade)"),
    );
    expect(cascades).toHaveLength(1);
  });

  it("files nothing when the user acts during the attribution window", async () => {
    const flip = flipper();
    let i = 0;
    // The attribution window: input lands while React's commits are watched.
    (window as RenderProfilerWindow)[RENDER_PROFILER_GLOBAL] = {
      isRunning: () => false,
      start: () => {
        now += 500;
        input();
      },
      stop: () => {},
      getReport: () => ({ commitsPerSec: 0, initiators: [] }),
      componentsAbove: () => [],
    } as unknown as RenderProfilerWindow[typeof RENDER_PROFILER_GLOBAL];
    for (; i < 6 * 60; i += 1) await frame(() => flip(i), 1000 / 60);
    await new Promise((r) => setTimeout(r, 1600));
    await settle();
    expect(reportMock).not.toHaveBeenCalled();
  });

  it("still files a loop the user stays idle through", async () => {
    const flip = flipper();
    (window as RenderProfilerWindow)[RENDER_PROFILER_GLOBAL] = {
      isRunning: () => false,
      start: () => {},
      stop: () => {},
      getReport: () => ({ commitsPerSec: 0, initiators: [] }),
      componentsAbove: () => [],
    } as unknown as RenderProfilerWindow[typeof RENDER_PROFILER_GLOBAL];
    for (let i = 0; i < 6 * 60; i += 1) await frame(() => flip(i), 1000 / 60);
    await new Promise((r) => setTimeout(r, 1600));
    await settle();
    expect(reportMock).toHaveBeenCalledTimes(1);
  });

  // The mark is module state and outlives a test, so the tests below run on
  // clocks past every earlier test's marks.

  /** `frames` animation frames of an agent's reply streaming in: a data frame
   *  every ~50 ms (20/s), the page redrawing on each while nobody touches it. */
  async function stream(flip: (i: number) => void, frames: number) {
    for (let i = 0; i < frames; i += 1)
      await frame(() => {
        if (i % 3 === 0) markDataArrived();
        flip(i);
      }, 1000 / 60);
  }

  it("files nothing while data keeps arriving, through a pause shorter than IDLE_MS", async () => {
    quietProfiler();
    const flip = flipper();
    now = 1_000_000;
    await stream(flip, 6 * 60);
    await new Promise((r) => setTimeout(r, 1600));
    await settle();
    expect(reportMock).not.toHaveBeenCalled();
    // A pause between frames shorter than IDLE_MS is still the stream.
    for (let i = 0; i < 60; i += 1) await frame(() => flip(i), 1000 / 60);
    markDataArrived();
    await stream(flip, 2 * 60);
    await new Promise((r) => setTimeout(r, 1600));
    await settle();
    expect(reportMock).not.toHaveBeenCalled();
  });

  it("files the loop once nothing arrives any more and the writes go on", async () => {
    quietProfiler();
    const flip = flipper();
    now = 2_000_000;
    await stream(flip, 6 * 60);
    expect(reportMock).not.toHaveBeenCalled();
    for (let i = 0; i < 6 * 60; i += 1) await frame(() => flip(i), 1000 / 60);
    await new Promise((r) => setTimeout(r, 1600));
    await settle();
    expect(reportMock).toHaveBeenCalledTimes(1);
  });
});
