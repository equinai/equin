import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { DataViewSection } from "../../core";
import { GroupedSections } from "../internal/grouped-sections";
import { bodyEstimate } from "../internal/section-window";

/** The surface's observers: what each observes, and a way to answer. */
class FakeIntersectionObserver {
  static all: FakeIntersectionObserver[] = [];
  static of(el: Element): FakeIntersectionObserver {
    const io = FakeIntersectionObserver.all.find((o) => o.observed.has(el));
    if (!io) throw new Error("nobody observes it");
    return io;
  }
  observed = new Set<Element>();
  constructor(public cb: IntersectionObserverCallback) {
    FakeIntersectionObserver.all.push(this);
  }
  observe(el: Element): void {
    this.observed.add(el);
  }
  unobserve(el: Element): void {
    this.observed.delete(el);
  }
  disconnect(): void {
    this.observed.clear();
  }
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
  answer(el: Element, on: boolean): void {
    const entry = { target: el, isIntersecting: on };
    act(() =>
      this.cb(
        [entry as unknown as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      ),
    );
  }
}

const ROW_PX = 20;
/** How far the fake page is scrolled, in px. */
let scrolled = 0;

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  // jsdom lays nothing out: an element's place is its document order, so
  // only the first elements are within the near band (the viewport ± its
  // height).
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const i = [...document.body.querySelectorAll("*")].indexOf(this);
      const top = i * ROW_PX - scrolled;
      return {
        top,
        bottom: top + ROW_PX,
        left: 0,
        right: 100,
        width: 100,
        height: ROW_PX,
        x: 0,
        y: top,
        toJSON: () => ({}),
      } as DOMRect;
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  scrolled = 0;
  FakeIntersectionObserver.all = [];
});

const sections = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    key: `s${i}`,
    label: `Section ${i}`,
    count: { kind: "exact", n: 1 },
    entries: [{ key: `r${i}`, row: {} }],
  })) as unknown as DataViewSection<unknown>[];

const drawn = () =>
  [...document.querySelectorAll("[data-body-of]")].map((e) =>
    e.getAttribute("data-body-of"),
  );

describe("GroupedSections — section window", () => {
  it("below the minimum, draws every section and observes nothing", () => {
    render(
      <GroupedSections sections={sections(10)}>
        {(s) => <div data-body-of={s.key} />}
      </GroupedSections>,
    );
    expect(drawn()).toHaveLength(10);
    expect(document.querySelector("[data-section-stand-in]")).toBeNull();
    expect(FakeIntersectionObserver.all).toHaveLength(0);
  });

  it("draws the sections near the screen and one stand-in for each of the others", () => {
    render(
      <GroupedSections sections={sections(300)}>
        {(s) => <div data-body-of={s.key} />}
      </GroupedSections>,
    );
    const keys = drawn();
    expect(keys[0]).toBe("s0");
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.length).toBeLessThan(300);
    expect(keys).not.toContain("s299");
    expect(
      document.querySelectorAll("[data-section-stand-in]").length + keys.length,
    ).toBe(300);
  });

  it("draws a far section once the observer says its stand-in came near", () => {
    render(
      <GroupedSections sections={sections(300)}>
        {(s) => <div data-body-of={s.key} />}
      </GroupedSections>,
    );
    const standIns = document.querySelectorAll("[data-section-stand-in]");
    const last = standIns[standIns.length - 1]!;
    // Scrolled to the end: the last stand-in is on screen.
    scrolled = (document.body.querySelectorAll("*").length - 10) * ROW_PX;
    FakeIntersectionObserver.of(last).answer(last, true);
    expect(drawn()).toContain("s299");
  });

  it("keeps the section holding the selected row drawn wherever it is", () => {
    render(
      <GroupedSections sections={sections(300)} selectedRowId="r250">
        {(s) => <div data-body-of={s.key} />}
      </GroupedSections>,
    );
    expect(drawn()).toContain("s250");
  });
});

describe("bodyEstimate", () => {
  it("is the measured height for a count measured", () => {
    expect(bodyEstimate(new Map([[3, 120]]), 3)).toBe(120);
  });
  it("interpolates between the nearest counts measured", () => {
    expect(
      bodyEstimate(
        new Map([
          [2, 100],
          [6, 300],
        ]),
        4,
      ),
    ).toBe(200);
  });
  it("scales the nearest count past the ends, else a default per entry", () => {
    expect(bodyEstimate(new Map([[2, 100]]), 4)).toBe(200);
    expect(bodyEstimate(new Map(), 3)).toBe(120);
  });
});
