import { describe, expect, it } from "bun:test";
import { fingerprintSeries } from "./probe";

describe("fingerprintSeries", () => {
  const broken = { label: "Afro · 19:00", problem: "start: missing" };

  it("moves when an entry breaks and moves back when it is repaired", () => {
    // Otherwise the run is a cache hit and its caveat never appears, or stays.
    const whole = fingerprintSeries([], [], 20_000);
    expect(fingerprintSeries([], [broken], 20_000)).not.toBe(whole);
  });

  it("does not move with how many occurrences of it the window holds", () => {
    expect(fingerprintSeries([], [broken, broken], 20_000)).toBe(
      fingerprintSeries([], [broken], 20_000),
    );
  });
});
