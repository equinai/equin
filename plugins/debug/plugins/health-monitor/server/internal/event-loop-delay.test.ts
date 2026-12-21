import { afterEach, describe, expect, test } from "bun:test";
import { monitorEventLoopDelay } from "node:perf_hooks";

// Pins the runtime facts process-sampler.ts relies on when a machine sleep spans
// a window: the monitor records, at each tick, the time since its previous tick,
// so the interval in flight at a reset spans the sleep. Bun before 1.5 kept that
// interval across reset() and recorded it whole into the next window (6,775 ms
// after the 2026-12-12 hibernate wake, report-1797078464-u1losx); 1.5 drops it.
// If this fails, the sampler must forget the interval another way
// (disable() + enable() did, on 1.4).
let histogram: ReturnType<typeof monitorEventLoopDelay> | null = null;
afterEach(() => {
  histogram?.disable();
  histogram = null;
});

const BLOCK_MS = 300;

function busyWait(ms: number): void {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    // Hold the thread, the way a long synchronous drain does.
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("monitorEventLoopDelay", () => {
  test("reset() drops the interval in flight: the new window holds only what runs after", async () => {
    histogram = monitorEventLoopDelay({ resolution: 10 });
    histogram.enable();
    await sleep(50);
    const h = histogram;
    // The window opens INSIDE a block (the sampler's tick ran in the same timer
    // drain as the block, as after the hibernate wake), then the loop runs freely.
    await new Promise<void>((resolve) =>
      setTimeout(() => {
        busyWait(BLOCK_MS);
        h.reset();
        resolve();
      }, 0),
    );
    await sleep(100);
    expect(h.max / 1e6).toBeLessThan(BLOCK_MS / 2);
  });

  test("the reset monitor keeps measuring a block after it", async () => {
    histogram = monitorEventLoopDelay({ resolution: 10 });
    histogram.enable();
    await sleep(50);
    histogram.reset();
    await sleep(50);
    busyWait(BLOCK_MS);
    await sleep(50);
    expect(histogram.max / 1e6).toBeGreaterThanOrEqual(BLOCK_MS - 20);
  });
});
