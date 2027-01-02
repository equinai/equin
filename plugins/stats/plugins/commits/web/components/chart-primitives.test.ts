import { describe, expect, it } from "bun:test";
import { chartBuckets } from "./chart-primitives";

describe("chartBuckets", () => {
  it("drops the year of a day or an hour on the axis, and keeps the key", () => {
    expect(
      chartBuckets(["2026-12-03", "2026-12-03 14:00", "2026-12", "2026"]),
    ).toEqual([
      { short: "12-03", label: "2026-12-03" },
      { short: "12-03 14:00", label: "2026-12-03 14:00" },
      { short: "2026-12", label: "2026-12" },
      { short: "2026", label: "2026" },
    ]);
  });
});
