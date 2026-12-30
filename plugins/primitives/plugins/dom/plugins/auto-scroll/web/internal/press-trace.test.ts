import { describe, expect, test } from "bun:test";
import {
  movedPastThreshold,
  pressJudge,
  scrollerMoved,
  type PressFrame,
  type PressVerdict,
} from "./press-trace";

/** A recorded frame, from its scroller's numbers: the element's top read
 *  the same by layout and drawing, unless its drawn top is given. */
function f(
  top: number,
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  visualTop = top,
): PressFrame {
  return {
    t: 0,
    top,
    visualTop,
    viewLayoutTop: 0,
    viewTop: 0,
    scrollTop,
    scrollHeight,
    clientHeight,
    height: clientHeight,
    overflowAnchor: "",
  };
}

function judge(frames: PressFrame[]): PressVerdict {
  const j = pressJudge(frames[0]!);
  for (const frame of frames) j.see(frame);
  return j.verdict();
}

/** Whether the press is a fault: it moved more than the scroller had to let it. */
function files(frames: PressFrame[]): boolean {
  return movedPastThreshold(judge(frames).peak);
}

describe("pressJudge", () => {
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
    expect(files(frames)).toBe(false);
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
    expect(files(frames)).toBe(false);
  });

  test("the same move with room left below is the scroller's", () => {
    const frames = [f(100, 500, 2000, 400), f(300, 300, 2000, 400)];
    expect(files(frames)).toBe(true);
  });

  test("moving back up at the end is not the end's", () => {
    const frames = [
      f(100, 1600, 2000, 400),
      f(300, 1400, 1800, 400),
      f(250, 1450, 1850, 400),
    ];
    expect(files(frames)).toBe(true);
  });

  test("creeping back up at the end in sub-tolerance steps is not the end's", () => {
    const frames = [f(100, 1600, 2000, 400), f(300, 1400, 1800, 400)];
    // Back up 0.9 px a frame for 20 frames, at the end throughout.
    for (let i = 1; i <= 20; i++)
      frames.push(f(300 - 0.9 * i, 1400 + 0.9 * i, 1800 + 0.9 * i, 400));
    expect(files(frames)).toBe(true);
  });

  // [top, visualTop, scrollTop, scrollHeight] of every recorded frame.
  type Recorded = [number, number, number, number];
  const recorded = (trace: Recorded[], clientHeight: number) =>
    trace.map(([top, vt, st, sh]) => f(top, st, sh, clientHeight, vt));

  test("a Mail bundle pressed while a taller one folds above it, once the list is at its top (report-1798650532-4cozev)", () => {
    const trace: Recorded[] = [
      [537.5, 538.4, 690.5, 2356],
      [538, 538.37, 529, 2200],
      [538, 538.77, 426, 2102],
      [538, 538.7, 161, 1856],
      [537.5, 538.57, 22.5, 1744],
      [476, 476.77, 0, 1778],
      [422, 422.97, 0, 1790],
      [389, 389.17, 0, 1787],
      [369, 369.8, 0, 1782],
      [366, 366.81, 0, 1781],
      [364, 364.41, 0, 1780],
      [362, 362.61, 0, 1779],
      [361, 361.41, 0, 1779],
      [360, 360.76, 0, 1778],
      [360, 360.6, 0, 1778],
    ];
    expect(judge(recorded(trace, 947))).toEqual({
      peak: { by: 0, at: 0 },
      finalBy: 0,
    });
  });

  test("a Flashcards deck pressed while the open one folds above it (report-1797769821-v7tkkx, 12-23)", () => {
    const trace: Recorded[] = [
      [720, 719.7, 278, 1201],
      [720, 719.92, 277, 1200],
      [719.5, 719.73, 263.5, 1192],
      [720, 719.62, 224, 1166],
      [719.5, 719.73, 148.5, 1114],
      [719.5, 719.46, 55.5, 1060],
      [694, 694.05, 0, 1034],
      [628, 628.13, 0, 1038],
      [575, 575.3, 0, 1057],
      [532, 531.51, 0, 1079],
      [494, 494.09, 0, 1100],
      [462, 462.45, 0, 1117],
      [435, 435.02, 0, 1131],
      [411, 411.05, 0, 1143],
      [390, 389.75, 0, 1153],
      [371, 370.98, 0, 1161],
      [355, 354.76, 0, 1168],
      [340, 340.02, 0, 1173],
      [327, 326.98, 0, 1178],
      [316, 315.7, 0, 1182],
      [305, 305.46, 0, 1186],
      [297, 296.55, 0, 1189],
      [289, 289.44, 0, 1191],
      [282, 281.73, 0, 1193],
      [276, 276.1, 0, 1195],
      [271, 270.77, 0, 1196],
      [267, 266.91, 0, 1198],
      [263, 262.88, 0, 1199],
      [260, 260.04, 0, 1199],
      [258, 257.77, 0, 1200],
      [256, 256.2, 0, 1200],
      [255, 255.09, 0, 1201],
      [254, 254.45, 0, 1201],
      [254, 254.36, 0, 1201],
    ];
    expect(judge(recorded(trace, 923))).toEqual({
      peak: { by: 0, at: 0 },
      finalBy: 0,
    });
  });

  test("moving up with scroll left above files the whole move", () => {
    // Content above shrinks by 100 px and the offset does not follow.
    const frames = [f(500, 300, 2000, 400), f(400, 300, 1900, 400)];
    expect(judge(frames).peak.by).toBe(-100);
  });

  test("moving up past what was left above files only what was left", () => {
    // 100 px up with 30 px of scroll left, then the scroller reaches its top.
    const frames = [
      f(500, 80, 2000, 400),
      { ...f(400, 30, 1850, 400), t: 16 },
      { ...f(400, 0, 1820, 400), t: 32 },
    ];
    expect(judge(frames)).toEqual({ peak: { by: -30, at: 16 }, finalBy: 0 });
  });

  test("moving down past what was left below files only what was left", () => {
    // 100 px down with 30 px of scroll left; the end then takes the rest.
    const frames = [f(100, 1600, 2000, 400), f(200, 1570, 2000, 400)];
    expect(judge(frames).peak.by).toBe(30);
  });

  test("content growing above at the end pushes down, and is excused only there", () => {
    const grown = (toEnd: number) => [
      f(100, 0, 400, 400),
      f(250, 0, 400 + toEnd, 400),
    ];
    expect(files(grown(0))).toBe(false);
    expect(judge(grown(150)).peak.by).toBe(150);
  });

  test("staying where the end left it once content grew back below is not a move", () => {
    // The owner keeps it from where it landed, never pulls it back up.
    const frames = [
      f(100, 1600, 2000, 400),
      f(200, 1500, 1900, 400),
      f(200, 1500, 2000, 400),
    ];
    expect(files(frames)).toBe(false);
  });

  test("coming back to the press place at offset 0 is not a second move", () => {
    const frames = [
      f(500, 100, 2000, 400),
      f(350, 0, 1750, 400),
      f(420, 0, 1820, 400),
      f(500, 0, 1900, 400),
    ];
    expect(files(frames)).toBe(false);
  });

  test("staying up once content grew back above, with scroll left, is a move", () => {
    const frames = [
      f(500, 100, 2000, 400),
      f(350, 0, 1750, 400),
      f(350, 90, 1840, 400),
    ];
    expect(judge(frames).peak.by).toBe(-90);
  });

  /** The frame with its scroller's box this far down the screen. */
  const at = (viewTop: number, frame: PressFrame): PressFrame => ({
    ...frame,
    viewLayoutTop: viewTop,
    viewTop,
  });

  test("a header growing above the scroller, scrolled by as much, moves nothing", () => {
    const frames = [
      at(100, f(300, 200, 2000, 400)),
      at(128, f(272, 228, 2000, 372)),
    ];
    expect(judge(frames)).toEqual({ peak: { by: 0, at: 0 }, finalBy: 0 });
  });

  test("a scroller's box carrying the element down files the whole move", () => {
    const frames = [
      at(100, f(300, 200, 2000, 400)),
      at(128, f(300, 200, 2000, 372)),
    ];
    expect(judge(frames).peak.by).toBe(28);
    expect(scrollerMoved(frames)).toBe(true);
  });

  test("a box carrying the element files only what the scroll left could undo", () => {
    // Down 28 px with 10 px of scroll left below; up 28 px at offset 0.
    expect(
      judge([at(100, f(300, 200, 610, 400)), at(128, f(300, 200, 582, 372))])
        .peak.by,
    ).toBe(10);
    expect(
      files([at(128, f(300, 0, 2000, 372)), at(100, f(300, 0, 2000, 400))]),
    ).toBe(false);
  });

  test("a popover repositioned by a transform moves nothing", () => {
    const frames = [
      at(100, f(300, 200, 2000, 400)),
      { ...f(300, 200, 2000, 400), viewLayoutTop: 100, viewTop: 160 },
    ];
    expect(files(frames)).toBe(false);
    expect(scrollerMoved(frames)).toBe(false);
  });

  test("an overscroll bounce settling at the top is not the scroller's (report-1798487191-wzp427)", () => {
    const frames = [
      f(189, -5, 5535, 695),
      f(186, -2, 5535, 695),
      f(184, 0, 5535, 695),
    ];
    expect(files(frames)).toBe(false);
  });
});
