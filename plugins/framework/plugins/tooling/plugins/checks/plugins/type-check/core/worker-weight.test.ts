import { describe, expect, test } from "bun:test";
import {
  batchedRunUnits,
  TYPE_CHECK_FULL_PROFILE,
  TYPE_CHECK_ONE_UNIT_PROFILE,
  TYPE_CHECK_LIGHT_UNITS,
  typeCheckProfileFor,
} from "./worker-weight";

const runs = (n: number, peak: number): number[] =>
  Array.from({ length: n }, () => peak);

test("a light run weighs one unit, below a batched run's weight", () => {
  // On a 2-unit build grant a light run must fit beside another heavy
  // child's unit, not wait for the whole grant (report-1796865882-st0x92).
  expect(TYPE_CHECK_LIGHT_UNITS).toBe(1);
  expect(batchedRunUnits([])).toBeGreaterThan(TYPE_CHECK_LIGHT_UNITS);
});

describe("batchedRunUnits", () => {
  test("a host with fewer than ten recorded runs spends the seed, whatever they say", () => {
    expect(batchedRunUnits([])).toBe(2);
    expect(batchedRunUnits(runs(9, 12e9))).toBe(2);
  });
  test("the units follow the record, up and back down", () => {
    expect(batchedRunUnits(runs(20, 6.2e9))).toBe(2);
    expect(batchedRunUnits(runs(20, 7.3e9))).toBe(3);
    expect(batchedRunUnits(runs(20, 11e9))).toBe(4);
  });
  test("the typical run sets them, never its tail", () => {
    expect(batchedRunUnits([...runs(20, 6.2e9), ...runs(5, 30e9)])).toBe(2);
  });
  test("never one unit: that share runs the other profile", () => {
    expect(batchedRunUnits(runs(20, 2e9))).toBe(2);
    expect(typeCheckProfileFor(batchedRunUnits(runs(20, 2e9)))).toBe(
      TYPE_CHECK_FULL_PROFILE,
    );
  });
});

describe("typeCheckProfileFor", () => {
  test("more than one unit runs the full profile, whatever the record weighs it", () => {
    expect(typeCheckProfileFor(2)).toBe(TYPE_CHECK_FULL_PROFILE);
    expect(typeCheckProfileFor(5)).toBe(TYPE_CHECK_FULL_PROFILE);
  });
  test("a share the grant clamped to one unit runs the one-unit profile", () => {
    expect(typeCheckProfileFor(1)).toBe(TYPE_CHECK_ONE_UNIT_PROFILE);
  });
  test("the one-unit profile is the smaller one on both axes", () => {
    expect(TYPE_CHECK_ONE_UNIT_PROFILE.batchFiles).toBeLessThan(
      TYPE_CHECK_FULL_PROFILE.batchFiles,
    );
    expect(TYPE_CHECK_ONE_UNIT_PROFILE.heapRamBytes).toBeLessThan(
      TYPE_CHECK_FULL_PROFILE.heapRamBytes,
    );
  });
  test("a share of no units is a bug, never a profile", () => {
    expect(() => typeCheckProfileFor(0)).toThrow(/positive integer/);
    expect(() => typeCheckProfileFor(1.5)).toThrow(/positive integer/);
  });
});
