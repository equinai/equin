import { describe, expect, test } from "bun:test";
import { clockStamp } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import { RUN_CUTTING_SLEEP_MS, sleepThatCutRun } from "./slept-through";

const at = (wallMs: number, asleepMs: number, boot = "B") =>
  clockStamp(wallMs, { boot, asleepMs });

describe("sleepThatCutRun", () => {
  test("the 1,004 s sleep of report-1798492902-mrm4xd cut its run", () => {
    expect(sleepThatCutRun(at(0, 7), at(1_019_706, 7 + 1_004_270))).toBe(
      1_004_270,
    );
  });
  test("a run with no sleep, or one too short to spend a timeout, stands", () => {
    expect(sleepThatCutRun(at(0, 7), at(60_000, 7))).toBeNull();
    expect(
      sleepThatCutRun(at(0, 0), at(60_000, RUN_CUTTING_SLEEP_MS - 1)),
    ).toBeNull();
  });
  test("a sleep that cannot be told excuses nothing", () => {
    expect(
      sleepThatCutRun(clockStamp(0, null), clockStamp(9_000_000, null)),
    ).toBeNull();
    expect(sleepThatCutRun(at(0, 0), at(9_000_000, 8_000_000, "C"))).toBeNull();
  });
});
