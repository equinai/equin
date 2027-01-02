import { describe, expect, it } from "vitest";
import { actedBox, firstOnScreen } from "../internal/owner-sight";

/** A box laid out at [top, top + height) — jsdom lays nothing out. */
function box(top: number, height: number, attrs: Record<string, string> = {}) {
  const el = document.createElement("div");
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.getBoundingClientRect = () =>
    ({
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 100,
      width: 100,
    }) as DOMRect;
  return el;
}

const view = { top: 0, bottom: 700 };

describe("firstOnScreen", () => {
  it("descends into a box that only starts on screen, to the row the reader sees", () => {
    // A transcript at its top: the region starts on screen and holds every
    // row; older pages land inside it, above the first row.
    const scroller = box(0, 700);
    const sentinel = box(0, 0);
    const region = box(0, 3000);
    const first = box(8, 200);
    region.append(first, box(208, 400));
    scroller.append(sentinel, region);
    expect(firstOnScreen(scroller, null, view)).toBe(first);
  });

  it("stops at a box wholly on screen", () => {
    const scroller = box(0, 700);
    const card = box(20, 300);
    card.append(box(20, 40), box(60, 260));
    scroller.append(card);
    expect(firstOnScreen(scroller, null, view)).toBe(card);
  });

  it("skips a loader: it is replaced by the content it stands for", () => {
    const scroller = box(0, 700);
    const region = box(0, 3000);
    const row = box(40, 200);
    region.append(box(0, 40, { "aria-busy": "true" }), row);
    scroller.append(region);
    expect(firstOnScreen(scroller, null, view)).toBe(row);
  });

  it("skips a deferred keyed box (a released page), not a deferred section", () => {
    const at = (attrs: Record<string, string>) => {
      const scroller = box(0, 700);
      const first = box(0, 40, { "data-deferred": "", ...attrs });
      const row = box(40, 200);
      scroller.append(first, row);
      return { found: firstOnScreen(scroller, null, view), first, row };
    };
    const page = at({ "data-row-key": "page-0" });
    expect(page.found).toBe(page.row);
    const section = at({});
    expect(section.found).toBe(section.first);
  });

  it("never descends into a nested scroller: it is one box, its rows move with its own offset", () => {
    // An owned pane holding a card whose tree scrolls (max-height), the card
    // straddling the pane's top: a row inside the tree is not the anchor.
    const scroller = box(0, 700);
    const inner = nestedScroller(box(-100, 400));
    inner.append(box(-100, 40), box(-60, 140, { "data-row-key": "a" }));
    scroller.append(inner, box(300, 200));
    document.body.append(scroller);
    expect(firstOnScreen(scroller, null, view)).toBe(inner);
  });
});

/** `el` made a vertical scroller holding more than it shows. */
function nestedScroller(el: HTMLElement): HTMLElement {
  el.style.overflowY = "auto";
  Object.defineProperty(el, "scrollHeight", { value: 2000 });
  Object.defineProperty(el, "clientHeight", { value: 400 });
  return el;
}

describe("actedBox", () => {
  it("is the outermost scroller between a pressed element and the owner's scroller", () => {
    const scroller = box(0, 700);
    const outer = nestedScroller(box(0, 400));
    const inner = nestedScroller(box(0, 200));
    const row = box(10, 40);
    inner.append(row);
    outer.append(inner);
    scroller.append(outer);
    document.body.append(scroller);
    expect(actedBox(row, scroller)).toBe(outer);
  });

  it("is the pressed element itself outside any nested scroller", () => {
    const scroller = box(0, 700);
    const wrap = box(0, 300);
    const row = box(10, 40);
    wrap.append(row);
    scroller.append(wrap);
    expect(actedBox(row, scroller)).toBe(row);
  });

  it("is the control a press landed in, not the glyph drawn inside it", () => {
    // A fold chevron: the press lands on its <svg>, which turns as the fold
    // runs, its box growing and shrinking. The button is what was pressed.
    const scroller = box(0, 700);
    const button = document.createElement("button");
    const glyph = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    button.append(glyph);
    scroller.append(button);
    expect(actedBox(glyph, scroller)).toBe(button);
  });

  it("lifts a control inside a nested scroller to that scroller", () => {
    const scroller = box(0, 700);
    const inner = nestedScroller(box(0, 300));
    const button = document.createElement("button");
    const glyph = document.createElement("span");
    button.append(glyph);
    inner.append(button);
    scroller.append(inner);
    document.body.append(scroller);
    expect(actedBox(glyph, scroller)).toBe(inner);
  });
});

describe("layoutMotionRuns", () => {
  /** A running, finite keyframe animation over `props` (jsdom has no Web
   *  Animations: the effect class is stubbed for `instanceof`). */
  class StubKeyframeEffect {
    constructor(private readonly props: string[]) {}
    getComputedTiming() {
      return { iterations: 1 };
    }
    getKeyframes() {
      return [Object.fromEntries(this.props.map((p) => [p, "0px"]))];
    }
  }

  function scrollerAnimating(props: string[]): HTMLElement {
    const el = document.createElement("div");
    el.getAnimations = () =>
      [
        { playState: "running", effect: new StubKeyframeEffect(props) },
      ] as unknown as Animation[];
    return el;
  }

  it("counts a width tween: text re-wraps, so boxes move", async () => {
    const g = globalThis as { KeyframeEffect?: unknown };
    const had = g.KeyframeEffect;
    g.KeyframeEffect = StubKeyframeEffect;
    try {
      const { layoutMotionRuns } = await import("../internal/owner-sight");
      expect(layoutMotionRuns(scrollerAnimating(["width", "minWidth"]))).toBe(
        true,
      );
      expect(layoutMotionRuns(scrollerAnimating(["height"]))).toBe(true);
      expect(layoutMotionRuns(scrollerAnimating(["opacity"]))).toBe(false);
    } finally {
      g.KeyframeEffect = had;
    }
  });
});
