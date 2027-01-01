/**
 * A window whose scroller grows with its content (no bounded height) used to
 * draw every row: its viewport was the whole region — Places' phone sheet
 * drew all 449 rows (~15k elements) for weeks, Debug → Traces 200 of 200. It
 * now draws the part of the scroller that shows (`visible-span`: its box
 * clipped by every clipping ancestor and the screen), follows the scrolls of
 * the box that really scrolls it, and reveals rows through that box. The
 * layout bug is still reported (`unboundedWindowReportSink`), once.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { VirtualItem } from "@tanstack/react-virtual";
import type { ReactElement, ReactNode } from "react";
import {
  unboundedOverdraw,
  unboundedWindowReportSink,
  useVirtualRows,
  virtualKeyProps,
} from "../internal/virtual-rows";

function rows(count: number, size: number, from = 0): VirtualItem[] {
  return Array.from({ length: count }, (_, i) => ({
    key: `r${from + i}`,
    index: from + i,
    start: (from + i) * size,
    end: (from + i + 1) * size,
    size,
    lane: 0,
  }));
}

describe("unboundedOverdraw", () => {
  const screenHeight = 844;

  it("flags a scroller as tall as its 449 rows", () => {
    const out = unboundedOverdraw({
      viewportHeight: 449 * 76,
      screenHeight,
      drawn: rows(449, 76),
      pinned: [],
    });
    expect(out).toMatchObject({ rows: 449, extent: 449 * 76 });
  });

  it("passes a scroller no taller than the screen, whatever its overscan", () => {
    // A sheet of music: a 4-system overscan of 400 px systems.
    expect(
      unboundedOverdraw({
        viewportHeight: 800,
        screenHeight,
        drawn: rows(10, 400),
        pinned: [],
      }),
    ).toBeNull();
  });

  it("passes a tall box whose rows all fit in a screen or two", () => {
    expect(
      unboundedOverdraw({
        viewportHeight: 5000,
        screenHeight,
        drawn: rows(20, 40),
        pinned: [],
      }),
    ).toBeNull();
  });

  it("leaves pinned rows out of the drawn extent", () => {
    const drawn = [...rows(20, 40), ...rows(1, 40, 400)];
    expect(
      unboundedOverdraw({
        viewportHeight: 20_000,
        screenHeight,
        drawn,
        pinned: [400],
      }),
    ).toBeNull();
  });

  it("knows nothing before the scroller is measured", () => {
    expect(
      unboundedOverdraw({
        viewportHeight: null,
        screenHeight,
        drawn: rows(449, 76),
        pinned: [],
      }),
    ).toBeNull();
  });
});

function List(props: {
  items: string[];
  revealKey?: string;
  wrap?: (list: ReactNode) => ReactNode;
}): ReactElement {
  const { measureRef, virtualizer, virtualItems, totalSize } = useVirtualRows({
    items: props.items,
    estimateSize: 31,
    getKey: (x) => x,
    revealKey: props.revealKey,
  });
  const list = (
    <div data-scroller style={{ overflowY: "auto" }}>
      <div ref={measureRef} style={{ height: totalSize }}>
        {virtualItems.map((vi) => (
          <div
            key={vi.key}
            {...virtualKeyProps(String(vi.key))}
            data-row
            ref={virtualizer.measureElement}
          >
            {props.items[vi.index]}
          </div>
        ))}
      </div>
    </div>
  );
  return <>{props.wrap ? props.wrap(list) : list}</>;
}

/**
 * Stub the boxes: a 31 px row, a scroller `scrollerHeight` tall and, around
 * it, a `data-pane` (the box that really scrolls) 600 px tall, scrolled by
 * `pane.scroll` — which moves the scroller's top up by as much.
 */
function stubBoxes(
  scrollerHeight: number,
  pane = { scroll: 0 },
): { scroll: number } {
  const heightOf = (el: Element) =>
    el.hasAttribute("data-row")
      ? 31
      : el.hasAttribute("data-scroller")
        ? scrollerHeight
        : el.hasAttribute("data-pane")
          ? 600
          : 0;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const h = heightOf(this);
      const top = this.hasAttribute("data-scroller") ? -pane.scroll : 0;
      return { top, bottom: top + h, height: h, width: 100 } as DOMRect;
    },
  );
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(
    function (this: Element) {
      return this.hasAttribute("data-pane") ? scrollerHeight : heightOf(this);
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return heightOf(this);
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return heightOf(this);
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
  return pane;
}

function drawnRows(view: ReturnType<typeof render>): number[] {
  return [...view.container.querySelectorAll("[data-row]")].map((el) =>
    Number(el.textContent!.slice(1)),
  );
}

const inPane = (list: ReactNode) => (
  <div data-pane style={{ overflowY: "auto" }}>
    {list}
  </div>
);

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe("useVirtualRows — an unbounded scroller is reported", () => {
  const items = Array.from({ length: 400 }, (_, i) => `r${i}`);

  it("reports once when the scroller is as tall as every row", () => {
    stubBoxes(400 * 31);
    vi.spyOn(window.screen, "height", "get").mockReturnValue(844);
    const emitted = vi
      .spyOn(unboundedWindowReportSink, "emit")
      .mockImplementation(() => {});
    const view = render(<List items={items} />);
    view.rerender(<List items={[...items]} />);
    expect(emitted).toHaveBeenCalledTimes(1);
    expect(emitted.mock.calls[0]![0]).toMatchObject({
      rows: 400,
      items: 400,
      screenHeight: 844,
      scroller: "div",
    });
  });

  it("draws only the part on screen, not the scroller's whole box", () => {
    stubBoxes(400 * 31);
    vi.spyOn(window.screen, "height", "get").mockReturnValue(844);
    vi.spyOn(unboundedWindowReportSink, "emit").mockImplementation(() => {});
    const view = render(<List items={items} />);
    // jsdom's screen (innerHeight) is 768 px: 768 + 320 px of overscan.
    const drawn = drawnRows(view);
    expect(drawn[0]).toBe(0);
    expect(drawn.length).toBe(Math.ceil((768 + 320) / 31));
  });
});

describe("useVirtualRows — a scroller clipped by the box that scrolls it", () => {
  const items = Array.from({ length: 400 }, (_, i) => `r${i}`);

  it("windows by the clip, and follows its scrolls", () => {
    const pane = stubBoxes(400 * 31);
    vi.spyOn(unboundedWindowReportSink, "emit").mockImplementation(() => {});
    const view = render(<List items={items} wrap={inPane} />);
    expect(drawnRows(view).length).toBe(Math.ceil((600 + 320) / 31));

    pane.scroll = 6200;
    const paneEl = view.container.querySelector("[data-pane]")!;
    act(() => {
      paneEl.dispatchEvent(new Event("scroll"));
    });
    const drawn = drawnRows(view);
    // [6200, 6800) shown, 320 px of overscan each side.
    expect(drawn[0]).toBe(Math.floor((6200 - 320) / 31));
    expect(drawn.at(-1)).toBe(Math.floor((6800 + 320) / 31));
  });

  it("reveals a row by scrolling the box that really scrolls", () => {
    stubBoxes(400 * 31);
    vi.spyOn(unboundedWindowReportSink, "emit").mockImplementation(() => {});
    const scrollBy = vi.fn();
    Element.prototype.scrollBy = scrollBy;
    const view = render(<List items={items} wrap={inPane} revealKey="r300" />);
    const paneEl = view.container.querySelector("[data-pane]")!;
    // Row 300 ends at 9331 px; the pane shows [0, 600): scroll it 8731 px.
    expect(scrollBy.mock.contexts).toEqual([paneEl]);
    expect(scrollBy).toHaveBeenCalledWith({
      top: 300 * 31 + 31 - 600,
      behavior: "auto",
    });
  });

  it("says nothing for a scroller bounded by the screen", () => {
    stubBoxes(300);
    vi.spyOn(window.screen, "height", "get").mockReturnValue(844);
    const emitted = vi
      .spyOn(unboundedWindowReportSink, "emit")
      .mockImplementation(() => {});
    render(<List items={items} />);
    expect(emitted).not.toHaveBeenCalled();
  });
});
