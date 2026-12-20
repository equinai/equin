import { afterEach, describe, expect, it } from "vitest";
import { yieldFloorPx } from "../internal/bar-yield";

/**
 * A yielding cell whose content reported its narrowest form (`YieldGive`)
 * reserves THAT — the chrome around the giving element, its rigid parts and
 * its label's legible width — instead of a flat 8em the rigid parts would
 * spend. The incident: a file browser's path-bar title kept 8em, its fold
 * crumb, separator, copy and pencil took ~100px of it, and the folder's name
 * read "L…" while the Filter field stayed inline.
 *
 * jsdom has no layout: widths come from inline `width` (read by
 * `layoutWidthPx` through `getComputedStyle`), the label's whole width from a
 * stubbed `scrollWidth`.
 */

function box(widthPx: number, fontPx = 14): HTMLElement {
  const el = document.createElement("div");
  el.style.boxSizing = "border-box";
  el.style.width = `${widthPx}px`;
  el.style.fontSize = `${fontPx}px`;
  el.textContent = "x";
  return el;
}

function label(wholePx: number): HTMLElement {
  const el = box(20);
  Object.defineProperty(el, "scrollWidth", { value: wholePx });
  return el;
}

afterEach(() => {
  document.body.replaceChildren();
});

function cellWith(cellPx: number, elementPx: number) {
  const cell = box(cellPx);
  const element = box(elementPx);
  cell.replaceChildren(element);
  document.body.append(cell);
  return { cell, element };
}

describe("yieldFloorPx", () => {
  it("is 8em of the cell's font with no report", () => {
    const { cell } = cellWith(300, 280);
    expect(yieldFloorPx(cell)).toBe(8 * 14);
  });

  it("keeps 8em of a long label beside the content's rigid parts and chrome", () => {
    const { cell, element } = cellWith(300, 280);
    const text = label(400);
    element.append(text);
    // chrome 20 + rigid 70 + min(400, 8 × 14)
    expect(yieldFloorPx(cell, { element, rigidPx: 70, text })).toBe(
      20 + 70 + 112,
    );
  });

  it("reserves only a short label's own width", () => {
    const { cell, element } = cellWith(300, 280);
    const text = label(40);
    element.append(text);
    expect(yieldFloorPx(cell, { element, rigidPx: 70, text })).toBe(
      20 + 70 + 40,
    );
  });

  it("ignores a report from an element no longer in the cell", () => {
    const { cell } = cellWith(300, 280);
    const stray = box(100);
    const text = label(400);
    stray.append(text);
    expect(yieldFloorPx(cell, { element: stray, rigidPx: 70, text })).toBe(
      8 * 14,
    );
  });
});
