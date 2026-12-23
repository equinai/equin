import { describe, expect, test } from "bun:test";
import {
  boundCamera,
  dragCamera,
  farthestKmPerPx,
  NEAREST_KM_PER_PX,
  placeAt,
  projectionOf,
  zoomCamera,
  type AtlasCamera,
} from "./camera";

const size = { width: 400, height: 260 };
const austria: AtlasCamera = { centre: [14, 47.6], kmPerPx: 5 };

describe("the atlas camera", () => {
  test("placeAt reads what the projection draws there", () => {
    const at = placeAt(austria, 60, -40)!;
    const [x, y] = projectionOf(austria, size)(at)!;
    expect(x).toBeCloseTo(260, 6);
    expect(y).toBeCloseTo(90, 6);
  });

  test("off the globe there is no place", () => {
    const far = { ...austria, kmPerPx: farthestKmPerPx(size) };
    expect(placeAt(far, 190, 120)).toBeNull();
    expect(placeAt(far, 0, 0)![1]).toBeCloseTo(47.6, 6);
  });

  test("a drag brings what was dragged with it", () => {
    const next = dragCamera(austria, 50, 30, size);
    const [x, y] = projectionOf(next, size)([14, 47.6])!;
    expect(Math.abs(x - 250)).toBeLessThan(2);
    expect(Math.abs(y - 160)).toBeLessThan(2);
  });

  test("zooming keeps the place under the pointer", () => {
    const at = placeAt(austria, 80, 50)!;
    const next = zoomCamera(austria, 2.5, 80, 50, size);
    const [x, y] = projectionOf(next, size)(at)!;
    expect(Math.abs(x - 280)).toBeLessThan(0.5);
    expect(Math.abs(y - 180)).toBeLessThan(0.5);
  });

  test("bounded: the whole globe at the farthest, north up, longitudes wrapped", () => {
    const b = boundCamera({ centre: [190, 120], kmPerPx: 1e6 }, size);
    expect(b.kmPerPx).toBe(farthestKmPerPx(size));
    expect(b.centre).toEqual([-170, 88]);
    expect(boundCamera({ ...austria, kmPerPx: 0 }, size).kmPerPx).toBe(
      NEAREST_KM_PER_PX,
    );
  });
});
