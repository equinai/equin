import { describe, expect, test } from "bun:test";
import { failsAsInRelease } from "./release";

const failed = (failedCaseIds: string[]) => ({
  outcome: "failed" as const,
  failedCaseIds,
});

describe("failsAsInRelease", () => {
  test("a pass at the release never settles", () => {
    expect(
      failsAsInRelease({ outcome: "passed", failedCaseIds: [] }, ["a"]),
    ).toBe(false);
  });

  test("a run that never loaded the file never settles", () => {
    expect(
      failsAsInRelease({ outcome: "not-loaded", failedCaseIds: [] }, ["a"]),
    ).toBe(false);
  });

  test("the release failing every case that fails at HEAD settles it", () => {
    expect(failsAsInRelease(failed(["a", "b", "c"]), ["a", "b"])).toBe(true);
  });

  test("a case failing only at HEAD is still the merge's", () => {
    expect(failsAsInRelease(failed(["a"]), ["a", "b"])).toBe(false);
  });

  test("a load error at HEAD is settled only by a load error at the release", () => {
    expect(failsAsInRelease(failed([]), [])).toBe(true);
    expect(failsAsInRelease(failed(["a"]), [])).toBe(false);
  });
});
