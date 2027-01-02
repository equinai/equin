import { expect, test } from "bun:test";
import { hairpinEnds, standColumn, type ColumnItem } from "./column";

const beatToY = (beat: number) => -100 * beat;
const item = (
  id: string,
  beat: number,
  kind: ColumnItem["kind"],
  height = 20,
): ColumnItem => ({ id, beat, kind, height });
const stand = (...items: ColumnItem[]) => standColumn(items, beatToY);

test("words written with a dynamic stand on top of it", () => {
  const out = stand(item("w", 1, "words"), item("f", 1, "dynamic"));
  expect(out.get("f")).toEqual({ foot: -103, top: -123 });
  expect(out.get("w")).toEqual({ foot: -127, top: -147 });
});

test("words too close after a sign are pushed up over it", () => {
  const out = stand(item("f", 1, "dynamic"), item("w", 1.1, "words"));
  expect(out.get("w")!.foot).toBe(-127);
  // Far enough, they stand on their beat.
  const far = stand(item("f", 1, "dynamic"), item("w", 2, "words"));
  expect(far.get("w")!.foot).toBe(-203);
});

test("words are never pushed far off their beat, and a dynamic not by words", () => {
  const out = stand(
    item("w1", 1, "words", 90),
    item("f", 1.1, "dynamic"),
    item("w2", 1.1, "words"),
  );
  expect(out.get("f")!.foot).toBeCloseTo(-113);
  expect(out.get("w2")!.foot).toBeCloseTo(-113 - 44);
});

test("a hairpin is clear of what stands at its two ends", () => {
  const stood = stand(item("p", 0, "dynamic"), item("f", 2, "dynamic"));
  const pin = hairpinEnds({ start: 0, end: 2 }, stood.values(), beatToY);
  expect(pin.foot).toBeLessThan(stood.get("p")!.top);
  expect(pin.top).toBeGreaterThan(stood.get("f")!.foot);
  const free = hairpinEnds({ start: 0, end: 2 }, [], beatToY);
  expect(free).toEqual({ foot: -6, top: -194 });
});

test("a hairpin with no room left between is still drawn, upright", () => {
  const stood = stand(item("p", 0, "dynamic"), item("f", 0.2, "dynamic"));
  const { foot, top } = hairpinEnds(
    { start: 0, end: 0.2 },
    stood.values(),
    beatToY,
  );
  expect(foot - top).toBeGreaterThanOrEqual(14);
});

test("with uneven spacing everything still stands on its own beat", () => {
  // The first beat takes 300 px, the rest 50 each.
  const uneven = (b: number) => (b < 1 ? -300 * b : -300 - 50 * (b - 1));
  const out = standColumn([item("f", 1, "dynamic")], uneven);
  expect(out.get("f")!.foot).toBe(-303);
  const pin = hairpinEnds({ start: 0, end: 3 }, [], uneven);
  expect(pin).toEqual({ foot: -6, top: -394 });
});

test("two dynamics on one beat stand over each other", () => {
  const out = stand(item("p", 1, "dynamic"), item("f", 1, "dynamic"));
  expect(out.get("p")).toEqual({ foot: -103, top: -123 });
  expect(out.get("f")).toEqual({ foot: -127, top: -147 });
});
