import { describe, expect, test } from "bun:test";
import { createInternetMonitor, type ProbeResult } from "./monitor";

/** A monitor whose probes the test answers by hand, on a clock it moves. */
function harness() {
  let clock = 1_000;
  const pending: Array<(r: ProbeResult) => void> = [];
  let changes = 0;
  let reprobes = 0;
  const monitor = createInternetMonitor({
    probe: () => new Promise<ProbeResult>((resolve) => pending.push(resolve)),
    now: () => clock,
    changed: () => {
      changes++;
    },
    scheduleReprobe: () => {
      reprobes++;
    },
  });
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));
  return {
    monitor,
    tick: (ms: number) => {
      clock += ms;
    },
    get now() {
      return clock;
    },
    get probes() {
      return pending.length;
    },
    /** Answer the oldest unanswered probe, then let the monitor settle. */
    answer: async (r: ProbeResult) => {
      const next = pending.shift();
      if (next === undefined) throw new Error("no probe in flight");
      next(r);
      await flush();
    },
    get changes() {
      return changes;
    },
    get reprobes() {
      return reprobes;
    },
  };
}

describe("internet monitor", () => {
  test("a failure the probe confirms opens an outage at the failure's time", async () => {
    const h = harness();
    void h.monitor.noteUnreachable(900);
    expect(h.probes).toBe(1);
    await h.answer("offline");
    expect(h.monitor.outages()).toEqual([{ from: 900 }]);
    expect(h.changes).toBe(1);
    expect(h.reprobes).toBe(1);
  });

  test("a failure the probe contradicts opens nothing (the host itself is away)", async () => {
    const h = harness();
    void h.monitor.noteUnreachable(900);
    await h.answer("online");
    expect(h.monitor.outages()).toEqual([]);
    expect(h.changes).toBe(0);
    expect(h.reprobes).toBe(0);
  });

  test("a burst of failures shares the probe in flight", async () => {
    const h = harness();
    void h.monitor.noteUnreachable(1_000);
    void h.monitor.noteUnreachable(950);
    void h.monitor.noteUnreachable(1_000);
    expect(h.probes).toBe(1);
    await h.answer("offline");
    expect(h.probes).toBe(0);
    expect(h.monitor.outages()).toEqual([{ from: 950 }]);
  });

  test("a failure after the probe started asks one more probe once it ends", async () => {
    const h = harness();
    void h.monitor.noteUnreachable(1_000);
    h.tick(500);
    void h.monitor.noteUnreachable(1_500);
    void h.monitor.noteUnreachable(1_500);
    await h.answer("online");
    // The first probe answered the failure before it; the later one is the next probe's.
    expect(h.monitor.outages()).toEqual([]);
    expect(h.probes).toBe(1);
    await h.answer("offline");
    expect(h.monitor.outages()).toEqual([{ from: 1_500 }]);
  });

  test("a failure inside a known outage asks nothing", async () => {
    const h = harness();
    void h.monitor.noteUnreachable(1_000);
    await h.answer("offline");
    h.tick(5_000);
    void h.monitor.noteUnreachable(h.now);
    expect(h.probes).toBe(0);
  });

  test("a failure inside a past outage, reported late, asks nothing", async () => {
    const h = harness();
    void h.monitor.noteUnreachable(1_000);
    await h.answer("offline");
    h.tick(5_000);
    void h.monitor.noteNetworkChange();
    await h.answer("online");
    expect(h.monitor.outages()).toEqual([{ from: 1_000, to: 6_000 }]);
    void h.monitor.noteUnreachable(3_000);
    expect(h.probes).toBe(0);
  });

  test("a network change probes whatever the state: going offline opens at the probe's start", async () => {
    const h = harness();
    void h.monitor.noteNetworkChange();
    expect(h.probes).toBe(1);
    await h.answer("offline");
    expect(h.monitor.outages()).toEqual([{ from: 1_000 }]);
  });

  test("a failure from before a network-opened outage, confirmed, moves its start back", async () => {
    const h = harness();
    void h.monitor.noteNetworkChange();
    await h.answer("offline");
    void h.monitor.noteUnreachable(400);
    expect(h.probes).toBe(1);
    await h.answer("offline");
    expect(h.monitor.outages()).toEqual([{ from: 400 }]);
  });

  test("coming back: a network change closes the outage at the probe's answer", async () => {
    const h = harness();
    void h.monitor.noteUnreachable(1_000);
    await h.answer("offline");
    h.tick(60_000);
    void h.monitor.noteNetworkChange();
    h.tick(200);
    await h.answer("online");
    expect(h.monitor.outages()).toEqual([{ from: 1_000, to: 61_200 }]);
    expect(h.changes).toBe(2);
  });

  test("a reached call and the re-probe probe only while an outage is open", async () => {
    const h = harness();
    void h.monitor.noteReached();
    void h.monitor.reprobe();
    expect(h.probes).toBe(0);

    void h.monitor.noteUnreachable(1_000);
    await h.answer("offline");
    h.tick(30_000);
    void h.monitor.reprobe();
    expect(h.probes).toBe(1);
    await h.answer("offline");
    // Still down: asked again later, the outage unchanged.
    expect(h.reprobes).toBe(2);
    expect(h.monitor.outages()).toEqual([{ from: 1_000 }]);

    h.tick(1_000);
    void h.monitor.noteReached();
    await h.answer("online");
    expect(h.monitor.outages()).toEqual([{ from: 1_000, to: 32_000 }]);
    void h.monitor.reprobe();
    expect(h.probes).toBe(0);
  });

  test("a new outage after one closed is a new entry", async () => {
    const h = harness();
    void h.monitor.noteUnreachable(1_000);
    await h.answer("offline");
    h.tick(1_000);
    void h.monitor.noteNetworkChange();
    await h.answer("online");
    h.tick(10_000);
    void h.monitor.noteUnreachable(h.now);
    await h.answer("offline");
    expect(h.monitor.outages()).toEqual([
      { from: 1_000, to: 2_000 },
      { from: 12_000 },
    ]);
  });

  test("a failure from before a probe got through asks nothing: the internet was up after it", async () => {
    const h = harness();
    void h.monitor.noteUnreachable(1_000);
    h.tick(100);
    await h.answer("online");
    void h.monitor.noteUnreachable(1_050);
    expect(h.probes).toBe(0);
  });

  test("an outage never starts before the last probe that got through", async () => {
    const h = harness();
    void h.monitor.noteUnreachable(1_000);
    h.tick(1_000);
    await h.answer("online"); // up at 2_000
    h.tick(1_000);
    void h.monitor.noteNetworkChange();
    await h.answer("offline"); // outage from 3_000
    // An old error noted late, from before the internet was last seen up:
    void h.monitor.noteUnreachable(1_500);
    expect(h.probes).toBe(0);
    // One between that answer and the outage's start moves it back, no further.
    void h.monitor.noteUnreachable(2_500);
    await h.answer("offline");
    expect(h.monitor.outages()).toEqual([{ from: 2_500 }]);
  });

  test("a probe that throws (a bug) rejects and leaves the state as it was", async () => {
    let calls = 0;
    const monitor = createInternetMonitor({
      probe: () => {
        calls++;
        return Promise.reject(new Error("bug"));
      },
      now: () => 1_000,
      changed: () => {},
      scheduleReprobe: () => {},
    });
    await expect(monitor.noteUnreachable(1_000)).rejects.toThrow("bug");
    await new Promise((r) => setTimeout(r, 0));
    expect(monitor.outages()).toEqual([]);
    // Not stuck: the next failure probes again.
    await expect(monitor.noteUnreachable(1_000)).rejects.toThrow("bug");
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toBe(2);
  });
});
