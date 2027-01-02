import { expect, test } from "bun:test";
import { chunkOf, nearby, signsBetween, signsNear } from "./near";

const LANE = 600;

test("everything that can be on screen is near, wherever the playhead is in its chunk", () => {
  for (const y of [0, -1, -299, -300, -301, -12345.6, 450]) {
    const { top, bottom } = nearby(chunkOf(y, LANE), LANE);
    expect(top).toBeLessThanOrEqual(y - LANE);
    expect(bottom).toBeGreaterThanOrEqual(y);
    // And not much more: two lanes at the most.
    expect(bottom - top).toBeLessThan(2 * LANE);
  }
});

test("playing on within half a screen keeps the same signs", () => {
  expect(chunkOf(-10, LANE)).toBe(chunkOf(-290, LANE));
  expect(chunkOf(-10, LANE)).not.toBe(chunkOf(-310, LANE));
});

test("a sign is taken when any of it is between the beats", () => {
  const signs = [
    { from: 0, to: 1 },
    { from: 0, to: 20 },
    { from: 4, to: 4 },
    { from: 9, to: 12 },
  ];
  expect(signsBetween(signs, 4, 8)).toEqual([signs[1]!, signs[2]!]);
});

test("zoomed out until signs would pile up, none is drawn", () => {
  const signs = [{ from: 1, to: 1 }];
  const span = nearby(0, LANE);
  const at = (pxPerBeat: number) =>
    signsNear(signs, span, (y) => -y / pxPerBeat).length;
  expect(at(60)).toBe(1);
  expect(at(11)).toBe(1);
  expect(at(4)).toBe(0);
});
