import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announceNavigation } from "../announce-navigation";
import {
  installPressedWatch,
  type PressedMovedFault,
} from "../internal/pressed-watch";

/**
 * A scroller and a pressed row with a layout of their own (jsdom has none):
 * the row sits `rowAt` px into the content; `scrollTop` moves it. The
 * scroller's box is `boxAt` px down the page, `boxShift` more by a transform.
 */
function fakeLayout() {
  const scroller = document.createElement("div");
  scroller.setAttribute("data-scroller", "");
  // The content's top (what the row is measured from), and the row in it.
  const content = document.createElement("div");
  const row = document.createElement("button");
  content.append(row);
  scroller.append(content);
  document.body.append(scroller);
  const layout = {
    scrollTop: 300,
    rowAt: 500,
    width: 600,
    scrollHeight: 2000,
    boxAt: 0,
    boxShift: 0,
  };
  const def = (el: HTMLElement, props: Record<string, () => unknown>) => {
    for (const [k, get] of Object.entries(props))
      Object.defineProperty(el, k, { configurable: true, get });
  };
  def(scroller, {
    scrollTop: () => layout.scrollTop,
    scrollHeight: () => layout.scrollHeight,
    clientHeight: () => 400,
    offsetTop: () => layout.boxAt,
    offsetParent: () => document.body,
  });
  def(content, {
    offsetTop: () => 0,
    offsetParent: () => document.body,
  });
  def(row, {
    offsetTop: () => layout.rowAt,
    offsetParent: () => document.body,
  });
  scroller.getBoundingClientRect = () =>
    DOMRect.fromRect({ y: layout.boxAt + layout.boxShift, height: 400 });
  row.getBoundingClientRect = () =>
    DOMRect.fromRect({
      y: layout.boxAt + layout.boxShift + layout.rowAt - layout.scrollTop,
      height: 20,
    });
  return { scroller, row, layout };
}

/** A press, then the first frame painted after it: the watch's baseline. */
function press(target: Element) {
  pressOnly(target);
  vi.advanceTimersByTime(16);
}
function pressOnly(target: Element) {
  target.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      isPrimary: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    }),
  );
}
function release() {
  window.dispatchEvent(new PointerEvent("pointerup", { isPrimary: true }));
}

let faults: PressedMovedFault[];
let uninstall: () => void;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
  });
  faults = [];
  uninstall = installPressedWatch((f) => faults.push(f));
});
afterEach(() => {
  uninstall();
  vi.useRealTimers();
  document.body.replaceChildren();
});

/** Run `ms` of frames, calling `each` before every frame. */
function frames(ms: number, each: () => void = () => undefined) {
  for (let t = 0; t < ms; t += 16) {
    each();
    vi.advanceTimersByTime(16);
  }
}

describe("installPressedWatch", () => {
  it("files a press whose element the scroller moves with no reader input", () => {
    const { row, layout } = fakeLayout();
    press(row);
    release();
    // The bug-1 shape: the offset creeps down by 0.5 px a frame.
    let n = 0;
    frames(1500, () => {
      if (n++ < 40) layout.scrollTop -= 0.5;
    });
    expect(faults).toHaveLength(1);
    const f = faults[0]!;
    expect(f.pressed).toBe(row);
    expect(f.peak.by).toBeCloseTo(20);
    expect(f.ended).toBe("settled");
    expect(f.frames.at(-1)!.scrollTop).toBeCloseTo(280);
  });

  it("files a move whose press wrote the URL (a filter kept in the address)", () => {
    const { row, layout } = fakeLayout();
    const before = location.href;
    press(row);
    release();
    history.replaceState(null, "", "#filter");
    layout.scrollTop = 100;
    frames(1500);
    history.replaceState(null, "", before);
    expect(faults).toHaveLength(1);
    expect(faults[0]!.peak.by).toBeCloseTo(200);
  });

  it("files nothing for a row sliding down with the content's end", () => {
    // A tool card collapsed near the transcript's end
    // (report-1797678793-b5q5ul): what left below the pressed header took
    // the end up past it, and the offset clamps — keeping the header would
    // take room past the end.
    const { row, layout } = fakeLayout();
    layout.scrollTop = 1550; // 50 px from the end
    press(row);
    release();
    let n = 0;
    frames(1500, () => {
      if (n++ >= 20) return;
      layout.scrollHeight -= 20;
      layout.scrollTop = Math.min(layout.scrollTop, layout.scrollHeight - 400);
    });
    expect(layout.scrollTop).toBe(1200);
    expect(faults).toHaveLength(0);
  });

  it("files a row that moved while room was left before the end", () => {
    const { row, layout } = fakeLayout();
    layout.scrollTop = 1500; // 100 px from the end
    press(row);
    release();
    // The offset drops 60 px with the content unchanged (room left), then
    // the content shrinks to the end: the first move is no end's.
    frames(100, () => (layout.scrollTop = 1440));
    frames(100, () => {
      layout.scrollHeight = 1700;
      layout.scrollTop = 1300;
    });
    frames(1000);
    expect(faults).toHaveLength(1);
  });

  it("files nothing for a row going up once the scroller is at its top", () => {
    // A taller row folds above the pressed one (report-1798650532-4cozev):
    // the offset follows it to 0, then nothing is left to hold the row with.
    const { row, layout } = fakeLayout();
    press(row);
    release();
    let n = 0;
    frames(1500, () => {
      if (n++ >= 20) return;
      layout.rowAt -= 20;
      layout.scrollHeight -= 20;
      layout.scrollTop = Math.max(0, layout.scrollTop - 20);
    });
    expect(layout.scrollTop).toBe(0);
    expect(faults).toHaveLength(0);
  });

  it("files only the part of a move the scroll left could have undone", () => {
    const { row, layout } = fakeLayout();
    press(row);
    release();
    // 340 px folds above, the offset follows by 260 only: 80 px up, 40 of
    // them with 40 px of scroll left.
    frames(100, () => {
      layout.rowAt = 160;
      layout.scrollTop = 40;
    });
    frames(1000);
    expect(faults).toHaveLength(1);
    expect(faults[0]!.peak.by).toBe(-40);
    expect(faults[0]!.finalBy).toBe(-40);
  });

  it("files a row going back up at the end after it slid", () => {
    const { row, layout } = fakeLayout();
    layout.scrollTop = 1600; // at the end
    press(row);
    release();
    // Slid down 200 px with the end, then the content grows back below and
    // the offset follows it to the end: the row goes back up 50 px.
    frames(100, () => {
      layout.scrollHeight = 1800;
      layout.scrollTop = 1400;
    });
    frames(100, () => {
      layout.scrollHeight = 1850;
      layout.scrollTop = 1450;
    });
    frames(1000);
    expect(faults).toHaveLength(1);
  });

  /** The row inside a pin head (`PinnedFold`'s), its top inset 12 px above it. */
  function inPinHead(
    layout: { scrollTop: number; rowAt: number },
    row: HTMLElement,
  ) {
    const head = document.createElement("div");
    head.setAttribute("data-pin-head", "");
    row.replaceWith(head);
    head.append(row);
    head.getBoundingClientRect = () =>
      DOMRect.fromRect({ y: layout.rowAt - 12 - layout.scrollTop, height: 52 });
  }

  it("files nothing from a layout the press found but no frame painted", () => {
    // A commit lays the offset out 57 px off; the scroll owner corrects it
    // in the next frame's after-layout phase, before that frame paints. A
    // press in between finds the uncorrected layout — never on screen.
    const { row, layout } = fakeLayout();
    layout.scrollTop = 357;
    pressOnly(row);
    layout.scrollTop = 300;
    release();
    frames(1000);
    expect(faults).toHaveLength(0);
  });

  it("files nothing for a pin head partly above the scroller coming down to where it pins", () => {
    // Mail: a message's header flush with the pane's top, its head's 12 px
    // inset above it; opened, the head pins at the top, so the header comes
    // down 12 px, once.
    const { row, layout } = fakeLayout();
    layout.rowAt = layout.scrollTop;
    inPinHead(layout, row);
    press(row);
    release();
    frames(100, () => (layout.scrollTop = 288));
    frames(1000);
    expect(faults).toHaveLength(0);
  });

  it("files a pin head's move past how far it was above the scroller", () => {
    const { row, layout } = fakeLayout();
    layout.rowAt = layout.scrollTop;
    inPinHead(layout, row);
    press(row);
    release();
    // Down 200 px, still in view: more than the head's 12 px above the edge.
    frames(100, () => (layout.scrollTop = 100));
    frames(1000);
    expect(faults).toHaveLength(1);
  });

  it("files the same move when the pin head was not above the scroller", () => {
    const { row, layout } = fakeLayout();
    layout.rowAt = layout.scrollTop + 100;
    inPinHead(layout, row);
    press(row);
    release();
    frames(100, () => (layout.scrollTop = 288));
    frames(1000);
    expect(faults).toHaveLength(1);
  });

  /**
   * The row two offset levels deep (a positioned list, then the row in it),
   * each `offsetTop` rounded to a whole px as Blink does: the list sits at
   * `listAt` in the content, the row `rowAt - listAt` into the list.
   */
  function twoRoundedLevels(
    row: HTMLElement,
    layout: { rowAt: number },
    listAt: () => number,
  ) {
    const list = document.createElement("div");
    row.replaceWith(list);
    list.append(row);
    Object.defineProperty(list, "offsetTop", {
      get: () => Math.round(listAt()),
    });
    Object.defineProperty(list, "offsetParent", { get: () => document.body });
    Object.defineProperty(row, "offsetTop", {
      configurable: true,
      get: () => Math.round(layout.rowAt - listAt()),
    });
    Object.defineProperty(row, "offsetParent", {
      configurable: true,
      get: () => list,
    });
  }

  it("files nothing from offsetTop rounding while the drawn element holds still", () => {
    // Mail's Inbox at 2x (report-1797534888-70r005): content grows above
    // the pressed row by fractions of a px while the owner follows it in
    // device-pixel (0.5 px) steps. Drawn, the row stays within half a
    // device pixel; its offsetTops, each rounded, step up to 2 px.
    // Rows grow above the list (it moves 0.13 px a frame) and inside it
    // above the row (0.23 px): the drawn row stays within 0.24 px, its
    // offsetTop sum less scrollTop steps 2 px.
    const { row, layout } = fakeLayout();
    let i = 0;
    twoRoundedLevels(row, layout, () => 100.36 + i * 0.13);
    const place = () => {
      layout.rowAt = 100.36 + 400.43 + i * 0.36;
      layout.scrollTop = Math.round(i * 0.36 * 2) / 2;
    };
    place();
    press(row);
    release();
    frames(1500, () => {
      if (i >= 40) return;
      i++;
      place();
    });
    expect(faults).toHaveLength(0);
  });

  it("still files a real move read through rounded offsetTops", () => {
    const { row, layout } = fakeLayout();
    twoRoundedLevels(row, layout, () => 100.45);
    layout.rowAt = 500.4;
    press(row);
    release();
    frames(100, () => (layout.scrollTop = 220.5));
    frames(1000);
    expect(faults).toHaveLength(1);
    expect(faults[0]!.peak.by).toBeCloseTo(79.5);
  });

  it("files nothing for a move within one px", () => {
    const { row, layout } = fakeLayout();
    press(row);
    release();
    frames(100, () => (layout.scrollTop = 300.5));
    frames(1000);
    expect(faults).toHaveLength(0);
  });

  it("files nothing when the reader scrolls during the motion", () => {
    const { scroller, row, layout } = fakeLayout();
    press(row);
    release();
    frames(100, () => (layout.scrollTop -= 2));
    scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    frames(1000, () => (layout.scrollTop -= 2));
    expect(faults).toHaveLength(0);
  });

  it("files nothing when the pressed element leaves", () => {
    const { row, layout } = fakeLayout();
    press(row);
    release();
    frames(100, () => (layout.scrollTop -= 2));
    row.remove();
    frames(1000);
    expect(faults).toHaveLength(0);
  });

  it("files nothing for a link, a drag, or a press outside any scroller", () => {
    const { row, layout } = fakeLayout();
    const link = document.createElement("a");
    link.href = "#x";
    row.parentElement!.append(link);
    press(link);
    release();
    frames(300, () => (layout.scrollTop -= 2));

    press(row);
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        isPrimary: true,
        clientX: 40,
        clientY: 10,
      }),
    );
    release();
    frames(300, () => (layout.scrollTop -= 2));

    const outside = document.createElement("button");
    document.body.append(outside);
    press(outside);
    release();
    frames(1000, () => (layout.scrollTop -= 2));
    expect(faults).toHaveLength(0);
  });

  it("files nothing when content above reflows with the offset still", () => {
    const { row, layout } = fakeLayout();
    press(row);
    release();
    frames(200, () => (layout.rowAt += 5));
    frames(1000);
    expect(faults).toHaveLength(0);
  });

  it("files nothing for a header growing above the scroller, scrolled by as much", () => {
    // The scroll owner's correct answer: the row stays under the pointer.
    const { row, layout } = fakeLayout();
    press(row);
    release();
    let n = 0;
    frames(1500, () => {
      if (n++ >= 14) return;
      layout.boxAt += 2;
      layout.scrollTop += 2;
    });
    expect(layout.boxAt).toBe(28);
    expect(faults).toHaveLength(0);
  });

  it("files a row its scroller's box carried down the screen", () => {
    const { row, layout } = fakeLayout();
    press(row);
    release();
    frames(100, () => (layout.boxAt = 28));
    frames(1000);
    expect(faults).toHaveLength(1);
    expect(faults[0]!.peak.by).toBe(28);
    expect(faults[0]!.frames.at(-1)).toMatchObject({ viewTop: 28 });
  });

  it("files a row whose scroller is carried by an ancestor's scroll", () => {
    const { scroller, row, layout } = fakeLayout();
    const outer = document.createElement("div");
    scroller.replaceWith(outer);
    outer.append(scroller);
    press(row);
    release();
    // Drawn 40 px up: the outer box scrolled, its content's layout still.
    frames(100, () => {
      outer.scrollTop = 40;
      layout.boxShift = -40;
    });
    frames(1000);
    expect(faults).toHaveLength(1);
    expect(faults[0]!.peak.by).toBe(-40);
  });

  it("files nothing for a scroller repositioned by a transform (a popover)", () => {
    const { row, layout } = fakeLayout();
    press(row);
    release();
    frames(100, () => (layout.boxShift = 60));
    frames(1000);
    expect(faults).toHaveLength(0);
  });

  it("files nothing for a scroller whose fixed layer is put elsewhere (a floating surface)", () => {
    const { scroller, row, layout } = fakeLayout();
    const layer = document.createElement("div");
    scroller.replaceWith(layer);
    layer.append(scroller);
    let layerAt = 0;
    Object.defineProperty(layer, "offsetTop", { get: () => layerAt });
    Object.defineProperty(layer, "offsetParent", { get: () => null });
    Object.defineProperty(scroller, "offsetParent", { get: () => layer });
    press(row);
    release();
    frames(100, () => (layerAt = layout.boxShift = 60));
    frames(1000);
    expect(faults).toHaveLength(0);
  });

  it("files a row a header pushes down inside a fixed layer, whatever scrolls behind it", () => {
    const { scroller, row, layout } = fakeLayout();
    const layer = document.createElement("div");
    const behind = document.createElement("div");
    scroller.replaceWith(behind);
    behind.append(layer);
    layer.append(scroller);
    Object.defineProperty(layer, "offsetTop", { get: () => 50 });
    Object.defineProperty(layer, "offsetParent", { get: () => null });
    Object.defineProperty(scroller, "offsetParent", { get: () => layer });
    press(row);
    release();
    frames(100, () => {
      layout.boxAt = 28;
      behind.scrollTop = 40;
    });
    frames(1000);
    expect(faults).toHaveLength(1);
    expect(faults[0]!.peak.by).toBe(28);
  });

  it("files nothing when a scroller around it is navigated", () => {
    const { scroller, row, layout } = fakeLayout();
    const outer = document.createElement("div");
    outer.setAttribute("data-scroller", "");
    scroller.replaceWith(outer);
    outer.append(scroller);
    press(row);
    release();
    announceNavigation(outer);
    frames(100, () => {
      outer.scrollTop = 40;
      layout.boxShift = -40;
    });
    frames(1000);
    expect(faults).toHaveLength(0);
  });

  it("files nothing for a scroller inside a follower at its end", () => {
    // A streaming transcript scrolls the tool section pressed inside it.
    const { scroller, row, layout } = fakeLayout();
    const outer = document.createElement("div");
    outer.setAttribute("data-scroll-follows", "");
    scroller.replaceWith(outer);
    outer.append(scroller);
    press(row);
    release();
    frames(100, () => {
      outer.scrollTop = 40;
      layout.boxShift = -40;
    });
    frames(1000);
    expect(faults).toHaveLength(0);
  });

  it("files nothing when a phone's keyboard opens or the window's height changes", () => {
    const root = document.createElement("div");
    root.id = "root";
    root.style.setProperty("--keyboard-inset", "0px");
    const { row, layout } = fakeLayout();
    document.body.append(root);
    press(row);
    release();
    root.style.setProperty("--keyboard-inset", "300px");
    frames(100, () => (layout.boxAt = 100));
    frames(1000);
    expect(faults).toHaveLength(0);

    const height = window.innerHeight;
    press(row);
    release();
    window.innerHeight = height - 300;
    frames(100, () => (layout.boxAt = 200));
    frames(1000);
    window.innerHeight = height;
    expect(faults).toHaveLength(0);
  });

  it("watches a tap through its own touchstart", () => {
    const { scroller, row, layout } = fakeLayout();
    press(row);
    scroller.dispatchEvent(new TouchEvent("touchstart", { bubbles: true }));
    release();
    let n = 0;
    frames(1500, () => {
      if (n++ < 20) layout.scrollTop -= 1;
    });
    expect(faults).toHaveLength(1);
  });

  it("files nothing when the scroller's width changes (a resize rewraps)", () => {
    const { row, layout } = fakeLayout();
    press(row);
    release();
    layout.width = 500;
    frames(1000, () => (layout.scrollTop -= 2));
    expect(faults).toHaveLength(0);
  });

  it("does not judge while the pointer is down, and caps a motion that never settles", () => {
    const { row, layout } = fakeLayout();
    press(row);
    frames(4100, () => (layout.scrollTop -= 0.5));
    expect(faults).toHaveLength(1);
    expect(faults[0]!.ended).toBe("capped");
    expect(faults[0]!.releasedAt).toBeNull();
  });
});
