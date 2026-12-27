import { afterAll, expect, spyOn, test } from "bun:test";
import { installSleepClock } from "@plugins/packages/plugins/sleep-clock/plugins/history/core";
import { createQuotaPacer } from "./pacer";

const realNow = Date.now.bind(Date);
let asleepMs = 0;
const wall = spyOn(Date, "now").mockImplementation(() => realNow() + asleepMs);
afterAll(() => wall.mockRestore());

// Main, 2026-12-27 08:05 UTC: on `performance.now`, which pauses in a sleep,
// a one-minute wait lasted 60 s of AWAKE time, most of an hour of short wakes.
test("on its own clock, a charge ages out of the minute while the machine sleeps", async () => {
  installSleepClock(() => ({
    supported: true,
    boot: "b",
    asleepMs,
    wakeAtMs: null,
    sleepAtMs: null,
    atMs: Date.now(),
    darkWake: null,
  }));
  const pacer = createQuotaPacer({ unitsPerMinute: 100 });
  await pacer.acquire(100, { priority: "foreground" });
  expect(pacer.stats().windowUnits).toBe(100);
  pacer.pause(30_000);
  asleepMs += 61_000;
  expect(pacer.stats()).toMatchObject({ windowUnits: 0, pausedForMs: null });
  let waited = false;
  await pacer.acquire(100, {
    priority: "foreground",
    onQueued: () => {
      waited = true;
      return () => {};
    },
  });
  expect(waited).toBe(false);
});
