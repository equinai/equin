import { describe, expect, test } from "bun:test";
import type { Grant } from "@plugins/infra/plugins/host/plugins/host-admission/core";
import {
  recordWorkerMemory,
  type WorkerMemoryRecord,
} from "../../shared/worker-memory-log";
import { batchedTreePeak, workerUnits } from "./worker-units";

// The cold run of 2027-01-01: 0.7 GB beside its largest batch, 2.7 GB in the
// worker's end phase, four minutes later.
const run: WorkerMemoryRecord = {
  t: "2027-01-01T15:57:45.536Z",
  worktree: "w",
  admission: "escalated",
  profile: "full",
  mode: "keyed",
  workerBytes: 2.7e9,
  batches: { count: 12, concurrentBytes: 5.3e9, treeBytes: 6.0e9 },
};

describe("batchedTreePeak", () => {
  test("what was held at once, never the sum of two peaks minutes apart", () => {
    expect(batchedTreePeak(run)).toBe(6.0e9);
  });
  test("the worker alone when its end phase outgrows its batches", () => {
    expect(batchedTreePeak({ ...run, workerBytes: 8e9 })).toBe(8e9);
  });
  test("a record that does not say what was held at once says nothing", () => {
    expect(
      batchedTreePeak({
        ...run,
        batches: { count: 12, concurrentBytes: 5.3e9 },
      }),
    ).toBeNull();
  });
  test("a light, unbatched, one-unit or dual run is not the run the weight is for", () => {
    expect(batchedTreePeak({ ...run, admission: "light" })).toBeNull();
    expect(batchedTreePeak({ ...run, batches: null })).toBeNull();
    expect(batchedTreePeak({ ...run, profile: "one-unit" })).toBeNull();
    expect(batchedTreePeak({ ...run, mode: "dual" })).toBeNull();
  });
});

describe("workerUnits", () => {
  const grant = { units: 6 } as unknown as Grant;
  test("a light run weighs its own, a dual run its holder's whole grant", async () => {
    expect(await workerUnits("keyed", "light", grant)).toBe(1);
    expect(await workerUnits("dual", "heavy", grant)).toBe(6);
  });
  test("a batched run follows this host's log, from the seed on", async () => {
    // The test run's own data root: an empty log, then ten heavier runs.
    expect(await workerUnits("keyed", "heavy", grant)).toBe(2);
    for (let i = 0; i < 10; i++)
      await recordWorkerMemory({
        ...run,
        t: new Date().toISOString(),
        batches: { count: 12, concurrentBytes: 8e9, treeBytes: 9e9 },
      });
    expect(await workerUnits("keyed", "heavy", grant)).toBe(3);
  });
});
