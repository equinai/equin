import { expect, test } from "bun:test";
import { clockStamp } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import { sleepBehindFailure } from "./sleep-behind-failure";

const from = clockStamp(0, { boot: "B", asleepMs: 0 });
const slept = clockStamp(1_000_000, { boot: "B", asleepMs: 939_000 });
const awake = clockStamp(1_000_000, { boot: "B", asleepMs: 0 });

test("only an e2e script's failure in a run the machine slept through is excused", () => {
  const run = { kind: "e2e", exitCode: 1, from, to: slept } as const;
  expect(sleepBehindFailure(run)).toBe(939_000);
  expect(sleepBehindFailure({ ...run, to: awake })).toBeNull();
  expect(sleepBehindFailure({ ...run, kind: "script" })).toBeNull();
  // A pass, and a usage refusal.
  expect(sleepBehindFailure({ ...run, exitCode: 0 })).toBeNull();
  expect(sleepBehindFailure({ ...run, exitCode: 2 })).toBeNull();
});
