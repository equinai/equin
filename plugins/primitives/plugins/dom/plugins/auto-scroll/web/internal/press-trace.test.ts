import { describe, expect, test } from "bun:test";
import { movedPastContentEnd, type PressFrame } from "./press-trace";

/** A recorded frame, from its scroller's numbers: the element's top read
 *  the same by layout and drawing. */
function f(
  top: number,
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): PressFrame {
  return {
    t: 0,
    top,
    visualTop: top,
    scrollTop,
    scrollHeight,
    clientHeight,
    height: clientHeight,
    room: true,
    overflowAnchor: "",
  };
}

describe("movedPastContentEnd", () => {
  test("a tool card collapsed near the transcript's end slides with the end (report-1797678793-b5q5ul)", () => {
    // The user's trace at 2x, every recorded frame [top, scrollTop, scrollHeight].
    const trace: [number, number, number][] = [
      [141.5, 3626.5, 4449],
      [141.5, 3626.5, 4444],
      [141.5, 3626.5, 4422],
      [150.5, 3617.5, 4378],
      [205.5, 3562.5, 4323],
      [250, 3518, 4278],
      [287, 3481, 4241],
      [313, 3455, 4215],
      [334, 3434, 4194],
      [351.5, 3416.5, 4177],
      [364.5, 3403.5, 4164],
      [377, 3391, 4151],
      [388, 3380, 4140],
      [398.5, 3369.5, 4130],
      [406, 3362, 4122],
      [413, 3355, 4115],
      [418, 3350, 4110],
      [423.5, 3344.5, 4105],
      [427.5, 3340.5, 4101],
      [431, 3337, 4097],
      [434, 3334, 4094],
      [436, 3332, 4092],
      [437.5, 3330.5, 4091],
      [438.5, 3329.5, 4090],
      [439, 3253, 4013],
      [439.5, 3252.5, 4013],
      [439.5, 3252.5, 4013],
    ];
    const frames = trace.map(([top, st, sh]) => f(top, st, sh, 760));
    expect(movedPastContentEnd(frames[0]!, frames)).toBe(false);
  });

  test("a popover growing to show what its Follow-up button added above it (report-1797766187-cgvpe3)", () => {
    // [top, scrollTop, clientHeight]; the content is 340 px throughout.
    const trace: [number, number, number][] = [
      [218, 78, 262],
      [245, 51, 289],
      [255, 41, 299],
      [264, 32, 307],
      [275, 21, 318],
      [282, 14, 326],
      [287, 9, 330],
      [290, 6, 334],
      [292, 4, 336],
      [294, 2, 337],
      [295, 1, 339],
      [295, 1, 339],
      [296, 0, 340],
      [296, 0, 340],
    ];
    const frames = trace.map(([top, st, ch]) => f(top, st, 340, ch));
    expect(movedPastContentEnd(frames[0]!, frames)).toBe(false);
  });

  test("the same move with room left below is the scroller's", () => {
    const frames = [f(100, 500, 2000, 400), f(300, 300, 2000, 400)];
    expect(movedPastContentEnd(frames[0]!, frames)).toBe(true);
  });

  test("moving back up at the end is not the end's", () => {
    const frames = [
      f(100, 1600, 2000, 400),
      f(300, 1400, 1800, 400),
      f(250, 1450, 1850, 400),
    ];
    expect(movedPastContentEnd(frames[0]!, frames)).toBe(true);
  });

  test("creeping back up at the end in sub-tolerance steps is not the end's", () => {
    const frames = [f(100, 1600, 2000, 400), f(300, 1400, 1800, 400)];
    // Back up 0.9 px a frame for 20 frames, at the end throughout.
    for (let i = 1; i <= 20; i++)
      frames.push(f(300 - 0.9 * i, 1400 + 0.9 * i, 1800 + 0.9 * i, 400));
    expect(movedPastContentEnd(frames[0]!, frames)).toBe(true);
  });

  test("moving up at offset 0 is not excused", () => {
    // Mail's Hide quoted text (report-1797546289-kp5nv1): −35 px at the
    // start, a layout bug of the thread's, not an edge the owner yields to.
    const frames = [f(609, 0, 858, 858), f(574, 0, 858, 858)];
    // At offset 0 with the content exactly filling the view, the scroller
    // is at its end too: an UP move is still the scroller's to explain.
    expect(movedPastContentEnd(frames[0]!, frames)).toBe(true);
  });
});
