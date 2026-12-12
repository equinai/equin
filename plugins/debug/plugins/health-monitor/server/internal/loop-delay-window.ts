import type { monitorEventLoopDelay } from "node:perf_hooks";

// Named by what returns it: @types/node renamed the type (IntervalHistogram → ELDHistogram).
export type LoopDelayHistogram = ReturnType<typeof monitorEventLoopDelay>;

/**
 * Start the event-loop-delay histogram's window over, dropping the interval in
 * flight too — what `reset()` alone does not do.
 *
 * Bun's monitor records, at each of its 10 ms ticks, the time since its PREVIOUS
 * tick, on CLOCK_MONOTONIC. `reset()` clears the recorded values but keeps that
 * previous tick (Bun's `last_fire_ns`; Node does the same), so the interval
 * running when the window is reset is recorded whole into the NEXT window. Only
 * `disable()` forgets it; `enable()` then starts from now.
 *
 * Use it when the interval in flight cannot be measured: across a machine sleep.
 * CLOCK_MONOTONIC on darwin is the wall clock minus kern.boottime, so it counts
 * sleep and the wake's own bookkeeping, unlike the awake clock (performance.now)
 * that the spans, the stack sampler and the loop probe use. On Dec 12 2026, after
 * a 4.45 h hibernate, the sampler's reset ran inside the first post-wake timer
 * drain, and the drain's interval landed in the next window as 6,775 ms. The loop
 * probe on the awake clock measured that block at 2.9 s. Inside the window it
 * was filed for, nothing blocked: report-1797078464-u1losx.
 */
export function restartLoopDelayWindow(histogram: LoopDelayHistogram): void {
  histogram.disable();
  histogram.enable();
  histogram.reset();
}
