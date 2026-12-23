import { expect, test } from "bun:test";
import { nameY, placeLabels } from "./labels";

const size = { width: 576, height: 290 };
const covered = { width: 112, height: 112 };
const camera = { centre: [10, 47] as const, kmPerPx: 2 };
const place = (
  at: readonly [number, number],
  capitalAt: readonly [number, number],
) =>
  placeLabels({
    name: "Somewhere",
    at,
    capital: { name: "Town", at: capitalAt },
    camera,
    size,
    covered,
  });

test("a click on the capital itself keeps the two names apart", () => {
  for (const lat of [47, 48, 49, 49.4, 45, 44.6]) {
    const { name, capital } = place([10, lat], [10, lat]);
    expect(Math.abs(name!.y - capital!.y)).toBeGreaterThanOrEqual(19.9);
    expect(name!.y).toBeGreaterThanOrEqual(16);
  }
});

test("a click leaves the name where it was hovered", () => {
  // The middle of the view, the capital 24 px under the name, then far off it.
  for (const capitalAt of [
    [10, 46.9],
    [14, 47.3],
  ] as const)
    expect(place([10, 47], capitalAt).name).toEqual({
      x: 288,
      y: nameY(145),
      anchor: "middle",
    });
});

test("a capital out of view, behind the globe or under the corner has no dot", () => {
  expect(place([10, 47], [30, 47]).capital).toBeNull();
  expect(place([10, 47], [-170, -47]).capital).toBeNull();
  expect(place([10, 47], [3.5, 45]).capital).toBeNull();
  expect(place([10, 47], [12, 47]).capital).not.toBeNull();
});

test("the name leaves with the place it was put on", () => {
  expect(place([30, 47], [10, 47]).name).toBeNull();
});
