import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  onOneFingerZoom,
  type OneFingerZoomTarget,
} from "../internal/one-finger-zoom";

let el: HTMLElement;
let inner: HTMLElement;
let detach: () => void;
let calls: string[];
let seen: string[];
let begins: boolean;

/** When every event happens, ms. */
const AT = 1000;

function pointer(type: string, x: number, y: number): PointerEvent {
  const e = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    clientX: x,
    clientY: y,
  });
  // All at one instant, so no drag has a speed and none coasts on. jsdom stamps
  // `Date.now()`: a millisecond passing mid-drag made it a fling.
  Object.defineProperty(e, "timeStamp", { value: AT });
  return e;
}

function tap(x: number, y: number): void {
  inner.dispatchEvent(pointer("pointerdown", x, y));
  inner.dispatchEvent(pointer("pointerup", x, y));
}

beforeEach(() => {
  el = document.createElement("div");
  inner = document.createElement("div");
  el.append(inner);
  document.body.append(el);
  calls = [];
  seen = [];
  begins = true;
  for (const type of ["pointerdown", "pointermove", "pointerup"])
    inner.addEventListener(type, () => seen.push(type));
  const target: OneFingerZoomTarget = {
    begin: (a) => {
      calls.push(`begin ${a.clientX},${a.clientY}`);
      return begins ? { zoom: 3, min: 0, max: 10 } : null;
    },
    zoomTo: (z) => calls.push(`zoomTo ${z.toFixed(2)}`),
    settle: (z, glide) => calls.push(`settle ${z.toFixed(2)} ${glide}`),
    doubleTap: (a) => calls.push(`doubleTap ${a.clientX},${a.clientY}`),
  };
  detach = onOneFingerZoom(el, target);
});

afterEach(() => {
  detach();
  el.remove();
});

describe("onOneFingerZoom", () => {
  it("a tap, then a press dragged down, zooms in around the first tap", () => {
    tap(100, 100);
    seen = [];
    inner.dispatchEvent(pointer("pointerdown", 104, 102));
    inner.dispatchEvent(pointer("pointermove", 104, 228));
    inner.dispatchEvent(pointer("pointerup", 104, 228));
    expect(calls).toEqual(["begin 100,100", "zoomTo 4.00", "settle 4.00 true"]);
    // The second press is the zoom's: the content never sees it.
    expect(seen).toEqual([]);
  });

  it("a drag up zooms out, held within the bounds", () => {
    tap(100, 100);
    inner.dispatchEvent(pointer("pointerdown", 100, 100));
    inner.dispatchEvent(pointer("pointermove", 100, -1000));
    inner.dispatchEvent(pointer("pointerup", 100, -1000));
    expect(calls.slice(1)).toEqual(["zoomTo 0.00", "settle 0.00 true"]);
  });

  it("a second tap without a drag is a double tap at the first", () => {
    tap(100, 100);
    tap(110, 95);
    expect(calls).toEqual(["begin 100,100", "doubleTap 100,100"]);
  });

  it("a declined begin leaves the press to the content", () => {
    begins = false;
    tap(100, 100);
    seen = [];
    tap(100, 100);
    expect(seen).toEqual(["pointerdown", "pointerup"]);
    expect(calls).toEqual(["begin 100,100"]);
  });

  it("taps far apart are not a pair", () => {
    tap(100, 100);
    tap(300, 100);
    expect(calls).toEqual([]);
  });
});
