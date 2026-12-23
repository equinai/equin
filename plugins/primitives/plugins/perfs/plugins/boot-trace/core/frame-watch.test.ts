import { describe, expect, test } from "bun:test";
import { createFrameWatch, type FrameWatch } from "./frame-watch";

/** The thread free from `from` to `to`: it answers every 100 ms. */
function free(w: FrameWatch, from: number, to: number): void {
  for (let at = from + 100; at <= to; at += 100) w.beat(at);
}

describe("createFrameWatch", () => {
  test("a stretch with no frame and a free thread holds nothing against it", () => {
    const w = createFrameWatch(1_000);
    w.frame(1_016);
    free(w, 1_016, 9_000);
    w.frame(9_000);
    w.end(9_000);
    expect(w.longest(0, 9_010)).toEqual({
      startMs: 1_016,
      endMs: 9_000,
      threadHeld: [],
    });
  });

  test("says when the thread did not answer, whatever held it", () => {
    const w = createFrameWatch(1_000);
    free(w, 1_000, 3_000);
    w.beat(8_000);
    free(w, 8_000, 9_000);
    w.frame(9_000);
    expect(w.longest(0, 9_010)?.threadHeld).toEqual([
      { startMs: 3_100, endMs: 8_000 },
    ]);
  });

  test("a thread held until the instant asked about is held to it", () => {
    const w = createFrameWatch(1_000);
    expect(w.longest(0, 5_000)).toEqual({
      startMs: 1_000,
      endMs: 5_000,
      threadHeld: [{ startMs: 1_100, endMs: 5_000 }],
    });
  });

  test("a longer stretch after the instant asked about never replaces the one before it", () => {
    const w = createFrameWatch(1_000);
    free(w, 1_000, 4_000);
    w.frame(4_000);
    w.frame(9_000);
    w.end(9_000);
    expect(w.longest(0, 4_020)).toMatchObject({
      startMs: 1_000,
      endMs: 4_000,
    });
  });

  test("ended by a beat, it keeps the stretch open since the last frame", () => {
    // Drawn at 1.0 s, painted at 14.0 s, and the timer saw the paint first.
    const w = createFrameWatch(1_000);
    w.frame(1_016);
    free(w, 1_016, 14_000);
    w.end(14_050);
    expect(w.longest(0, 14_000)).toEqual({
      startMs: 1_016,
      endMs: 14_000,
      threadHeld: [],
    });
  });

  test("nor does a prerender's, before the page was shown", () => {
    const w = createFrameWatch(900);
    w.frame(60_050);
    w.frame(64_000);
    expect(w.longest(60_000, 64_010)).toMatchObject({
      startMs: 60_050,
      endMs: 64_000,
    });
  });

  test("is null when nothing asked about was watched", () => {
    const w = createFrameWatch(1_000);
    w.frame(1_016);
    w.end(1_016);
    expect(w.longest(0, 500)).toBeNull();
    expect(w.longest(0, 5_000)).toBeNull();
  });
});
