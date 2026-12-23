import { afterEach, describe, expect, it, vi } from "vitest";

const BOX_PRESENCE = "@plugins/primitives/plugins/dom/plugins/box-presence/web";

/**
 * A read that re-queues itself through every pass of a phase throws after 50
 * passes — and the error names what the looping reads are about, so a report
 * from a visitor's minified build says which measure loops
 * (report-1796387248-81y2tz named nothing past the drain itself).
 *
 * jsdom runs reads at once (no layout to wait for), so the module is loaded
 * here as a browser would: a host with a layout engine, and a stand-in
 * ResizeObserver whose root delivery the test fires.
 */
async function loadAsBrowser(): Promise<{
  afterLayout: typeof import("../internal/after-layout").afterLayout;
  mod: typeof import("../internal/after-layout");
  deliverRoot: () => void;
}> {
  vi.resetModules();
  vi.doMock(BOX_PRESENCE, () => ({ hasLayoutEngine: () => true }));
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const callbacks: ResizeObserverCallback[] = [];
  class StandIn {
    constructor(cb: ResizeObserverCallback) {
      callbacks.push(cb);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  vi.stubGlobal("ResizeObserver", StandIn);
  const mod = await import("../internal/after-layout");
  return {
    afterLayout: mod.afterLayout,
    mod,
    deliverRoot: () => {
      const entry = {
        target: document.documentElement,
      } as unknown as ResizeObserverEntry;
      for (const cb of callbacks) cb([entry], {} as ResizeObserver);
    },
  };
}

describe("afterLayout's loop error", () => {
  afterEach(() => {
    vi.doUnmock(BOX_PRESENCE);
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("names the element a self-re-queueing read is about, and where it was queued", async () => {
    const { afterLayout, deliverRoot } = await loadAsBrowser();
    document.body.innerHTML =
      '<div data-source="plugins/x/web/row-actions.tsx:480"></div>';
    const el = document.body.firstElementChild!;
    const loop = (): void => {
      afterLayout(loop, () => el);
    };
    afterLayout(loop, () => el);
    expect(deliverRoot).toThrow(
      // Both halves: the element alone (a slot's item box) is the subject of
      // many readers (report-1796430664-d5vkzl), the frame alone of many
      // instances.
      /after 50 passes.*still queued, dropped: row-actions\.tsx:480 queued by .*loop-names-reads\.test\.ts:\d+:\d+\)?$/,
    );
  });

  it("names where a read with no subject was queued", async () => {
    const { afterLayout, deliverRoot } = await loadAsBrowser();
    function queueTheLoop(): void {
      afterLayout(queueTheLoop);
    }
    queueTheLoop();
    expect(deliverRoot).toThrow(
      /still queued, dropped: .*queueTheLoop.*\(loop-names-reads\.test\.ts:\d+:\d+\)$/,
    );
  });

  it("stays quiet about a phase that settles", async () => {
    const { afterLayout, deliverRoot } = await loadAsBrowser();
    let left = 5;
    const settles = (): void => {
      if (--left > 0) afterLayout(settles);
    };
    afterLayout(settles);
    expect(deliverRoot).not.toThrow();
    expect(left).toBe(0);
  });

  it("names a read a settle loop's responses queued, when that read is what resizes", async () => {
    const { mod } = await loadAsBrowser();
    vi.stubGlobal("requestAnimationFrame", () => 1);
    document.body.innerHTML =
      '<div id="top" data-source="plugins/x/web/column.tsx:3"></div><div><div><div id="deep"></div></div></div>';
    const top = document.getElementById("top")!;
    const deep = document.getElementById("deep")!;
    top.style.width = "100px";
    top.style.height = "10px";
    const measured = document.createElement("span");
    measured.setAttribute("data-source", "plugins/x/web/fit.tsx:40");
    const flip = () => {
      top.style.width = top.style.width === "100px" ? "85px" : "100px";
    };
    const observer = {
      observe() {},
      unobserve() {},
      disconnect() {},
    } as unknown as ResizeObserver;
    // The response commits nothing that resizes; the read its commit queues
    // does — the read is the driver.
    const release = mod.observeInPhase(observer, top, () =>
      mod.commitInPhase(() => {
        mod.afterLayout(flip, () => measured);
      }),
    );
    expect(() =>
      mod.runAsAfterLayout(() => mod.commitInPhase(flip), [deep]),
    ).toThrow(
      /committed by column\.tsx:3 ×3; read fit\.tsx:40 queued by .*loop-names-reads\.test\.ts:\d+:\d+\)? ×3; resized column\.tsx:3 /,
    );
    release();
  });

  it("names a subjectless read by where it was queued, once per pass, even when cancelled after it ran", async () => {
    const { mod } = await loadAsBrowser();
    document.body.innerHTML =
      '<div id="top" data-source="plugins/x/web/column.tsx:3"></div><div><div><div id="deep"></div></div></div>';
    const top = document.getElementById("top")!;
    const deep = document.getElementById("deep")!;
    top.style.width = "100px";
    top.style.height = "10px";
    const flip = () => {
      top.style.width = top.style.width === "100px" ? "85px" : "100px";
    };
    const observer = {
      observe() {},
      unobserve() {},
      disconnect() {},
    } as unknown as ResizeObserver;
    // Twenty reads a pass from one place (a row each); the first resizes. Each
    // is cancelled once it ran, as a hook's cleanup does on the next commit.
    function queueFitReads(): void {
      for (let i = 0; i < 20; i++) {
        const cancel = mod.afterLayout(() => {
          if (i === 0) flip();
          cancel();
        });
      }
    }
    const release = mod.observeInPhase(observer, top, () =>
      mod.commitInPhase(queueFitReads),
    );
    let message = "";
    try {
      mod.runAsAfterLayout(() => mod.commitInPhase(flip), [deep]);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(
      /committed by column\.tsx:3 ×3; read queueFitReads .*\(loop-names-reads\.test\.ts:\d+:\d+\) ×3; resized /,
    );
    expect(message).not.toMatch(/unknown/);
    release();
  });
});
