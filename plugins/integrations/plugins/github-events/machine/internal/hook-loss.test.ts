import { describe, expect, test } from "bun:test";
import { HOOK_LOSS_MIN_SLEEP_MS, sleptEnoughToLoseHook } from "./hook-loss";

const at = (asleepMs: number, boot = "b1") => ({ boot, asleepMs });

describe("sleptEnoughToLoseHook", () => {
  test("a short nap since the hook was held asks nothing", () => {
    expect(sleptEnoughToLoseHook(at(1_000), at(1_100))).toBe(false);
    expect(sleptEnoughToLoseHook(at(0), at(HOOK_LOSS_MIN_SLEEP_MS - 1))).toBe(
      false,
    );
  });

  test("enough sleep in total asks, however it was split", () => {
    expect(sleptEnoughToLoseHook(at(0), at(HOOK_LOSS_MIN_SLEEP_MS))).toBe(true);
    expect(sleptEnoughToLoseHook(at(5_000), at(905_000))).toBe(true);
  });

  test("a sleep that cannot be told asks", () => {
    expect(sleptEnoughToLoseHook(null, at(0))).toBe(true);
    expect(sleptEnoughToLoseHook(at(0), null)).toBe(true);
    expect(sleptEnoughToLoseHook(at(0, "b1"), at(10, "b2"))).toBe(true);
  });
});
