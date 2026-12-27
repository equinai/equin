import { afterEach, expect, spyOn, test } from "bun:test";
import { continuousNow, installSleepClock } from "./history";

const realNow = Date.now.bind(Date);
let asleepMs = 5_000_000;
let wallShift = 0;
const wall = spyOn(Date, "now").mockImplementation(() => realNow() + wallShift);
afterEach(() => {
  wallShift = 0;
});

test("continuousNow runs through a sleep and never steps back with the wall clock", () => {
  // No sleep clock: the awake clock.
  expect(Math.abs(continuousNow() - performance.now())).toBeLessThan(1_000);
  installSleepClock(() => ({
    supported: true,
    boot: "b",
    asleepMs,
    wakeAtMs: null,
    sleepAtMs: null,
    atMs: Date.now(),
    darkWake: null,
  }));
  const before = continuousNow();
  // A 10 min sleep: the wall clock and the sleep clock move, performance.now does not.
  asleepMs += 600_000;
  wallShift = 600_000;
  const woke = continuousNow();
  expect(woke - before).toBeGreaterThanOrEqual(600_000);
  expect(woke - before).toBeLessThan(605_000);
  // The wall clock stepped back an hour, no sleep.
  wallShift -= 3_600_000;
  const stepped = continuousNow();
  expect(stepped).toBeGreaterThanOrEqual(woke);
  expect(stepped - woke).toBeLessThan(5_000);
  // A sleep reading that comes out low (preempted between its two clocks).
  asleepMs -= 50;
  wallShift += 1_000;
  expect(continuousNow()).toBeGreaterThanOrEqual(stepped);
  wall.mockRestore();
});
