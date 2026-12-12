import { afterEach, describe, expect, test } from "bun:test";
import { monitorEventLoopDelay } from "node:perf_hooks";
import {
  restartLoopDelayWindow,
  type LoopDelayHistogram,
} from "./loop-delay-window";

// Bun has ONE event-loop-delay monitor per process: every monitorEventLoopDelay()
// call returns the same histogram, so each test leaves it disabled and reset.
let histogram: LoopDelayHistogram | null = null;
afterEach(() => {
  histogram?.disable();
  histogram?.reset();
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

// The window starts INSIDE a block (the sampler's tick ran in the same timer
// drain as the block, as after the 2026-12-12 hibernate wake), then the loop runs
// freely: no block happens in the window itself.
async function maxAfterWindowOpenedMidBlock(
  open: (h: LoopDelayHistogram) => void,
): Promise<number> {
  histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  await sleep(50);
  const h = histogram;
  await new Promise<void>((resolve) =>
    setTimeout(() => {
      busyWait(BLOCK_MS);
      open(h);
      resolve();
    }, 0),
  );
  await sleep(100);
  return h.max / 1e6;
}

describe("restartLoopDelayWindow", () => {
  test("reset() alone records the interval in flight into the new window", async () => {
    // The fact the restart exists for: if Bun ever drops the in-flight interval
    // on reset, this fails and the restart can go.
    const maxMs = await maxAfterWindowOpenedMidBlock((h) => h.reset());
    expect(maxMs).toBeGreaterThanOrEqual(BLOCK_MS - 20);
  });

  test("a restart drops it: the new window holds only what runs after", async () => {
    const maxMs = await maxAfterWindowOpenedMidBlock(restartLoopDelayWindow);
    expect(maxMs).toBeLessThan(BLOCK_MS / 2);
  });

  test("the restarted monitor keeps measuring a block after it", async () => {
    histogram = monitorEventLoopDelay({ resolution: 10 });
    histogram.enable();
    await sleep(50);
    restartLoopDelayWindow(histogram);
    await sleep(50);
    busyWait(BLOCK_MS);
    await sleep(50);
    expect(histogram.max / 1e6).toBeGreaterThanOrEqual(BLOCK_MS - 20);
  });
});
