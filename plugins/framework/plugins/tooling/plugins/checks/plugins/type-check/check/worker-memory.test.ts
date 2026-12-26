import { describe, expect, test } from "bun:test";
import {
  combineVerdicts,
  heavyTreePeak,
  judgeLightWeight,
  judgeWorkerWeight,
  lightTreePeak,
  MIN_SAMPLES,
  type WorkerMemoryRecord,
} from "./worker-memory";

const C = { peakBytes: 7.0e9, units: 2, perUnitBytes: 3.6e9 };
// The 2026-11-13 heavy runs (worker + batches at once).
const MEASURED = [7.0e9, 6.7e9, 8.1e9, 6.7e9, 6.4e9, 6.7e9, 7.2e9, 6.9e9];

describe("heavyTreePeak", () => {
  const base: WorkerMemoryRecord = {
    t: "2026-11-13T16:00:00.000Z",
    worktree: "w",
    admission: "heavy",
    workerBytes: 2e9,
    batches: { count: 9, concurrentBytes: 5e9 },
  };
  test("a heavy batched run is the worker plus its batches at once", () => {
    expect(heavyTreePeak(base)).toBe(7e9);
    expect(heavyTreePeak({ ...base, admission: "escalated" })).toBe(7e9);
  });
  test("a light or unbatched run is not the run the weight is for", () => {
    expect(heavyTreePeak({ ...base, admission: "light" })).toBeNull();
    expect(heavyTreePeak({ ...base, batches: null })).toBeNull();
  });
  test("a dual run's batched phase counts too", () => {
    expect(heavyTreePeak({ ...base, mode: "dual", fullCheckBytes: 11e9 })).toBe(
      7e9,
    );
  });
  test("only a full-profile run judges the full weight; a record from before profiles was full", () => {
    expect(heavyTreePeak({ ...base, profile: "full" })).toBe(7e9);
    expect(heavyTreePeak({ ...base, profile: "one-unit" })).toBeNull();
  });
});

describe("judgeWorkerWeight", () => {
  test("the measured runs agree with the constants", () => {
    expect(judgeWorkerWeight(MEASURED, C)).toEqual({ ok: true });
  });
  test("too few runs is inconclusive, not a pass", () => {
    const r = judgeWorkerWeight(MEASURED.slice(0, MIN_SAMPLES - 1), C);
    expect(r).toMatchObject({ ok: false, inconclusive: true });
  });
  test("a heavier worker is fixed by re-deriving its peak alone", () => {
    const heavier = MEASURED.map((p) => p * 1.3); // mean ~9 GB
    expect(judgeWorkerWeight(heavier, C).ok).toBe(false);
    // Re-derived: 9 GB is 3 units of 3.6, 3.0 GB a unit — within the quantum.
    expect(
      judgeWorkerWeight(heavier, { ...C, peakBytes: 9.0e9, units: 3 }),
    ).toEqual({ ok: true });
  });
  test("the old maxRSS-sized peak would still pass, a far one fails", () => {
    expect(judgeWorkerWeight(MEASURED, { ...C, peakBytes: 7.2e9 }).ok).toBe(
      true,
    );
    const r = judgeWorkerWeight(MEASURED, { ...C, peakBytes: 10e9 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("TYPE_CHECK_WORKER_PEAK_BYTES");
  });
  test("a lighter worker flags the peak and the quantum, each on its own", () => {
    const r = judgeWorkerWeight(
      MEASURED.map((p) => p / 2),
      C,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toContain("TYPE_CHECK_WORKER_PEAK_BYTES is");
      expect(r.message).toContain("PER_UNIT_BYTES is");
    }
  });
});

describe("lightTreePeak", () => {
  const light: WorkerMemoryRecord = {
    t: "2026-12-15T16:00:00.000Z",
    worktree: "main",
    admission: "light",
    profile: "full",
    mode: "keyed",
    workerBytes: 1.1e9,
    batches: null,
  };
  test("a keyed light run's worker", () => {
    expect(lightTreePeak(light)).toBe(1.1e9);
    // A record written before the spawner recorded the mode was keyed.
    expect(lightTreePeak({ ...light, mode: undefined })).toBe(1.1e9);
  });
  test("a heavy or escalated run is not a light one", () => {
    expect(lightTreePeak({ ...light, admission: "heavy" })).toBeNull();
    expect(lightTreePeak({ ...light, admission: "escalated" })).toBeNull();
  });
});

describe("judgeLightWeight", () => {
  const PEAKS = [0.8e9, 1.2e9, 1.0e9, 1.5e9, 1.1e9];
  test("agrees within the tolerance", () => {
    expect(judgeLightWeight(PEAKS, 1.2e9)).toEqual({ ok: true });
  });
  test("a stale light peak fails, naming its constant", () => {
    const r = judgeLightWeight(PEAKS, 3.4e9);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("TYPE_CHECK_LIGHT_PEAK_BYTES");
  });
});

describe("combineVerdicts", () => {
  test("a real failure wins over an inconclusive one", () => {
    const r = combineVerdicts([
      { ok: false, inconclusive: true, message: "few" },
      { ok: false, message: "stale" },
    ]);
    expect(r).toEqual({ ok: false, message: "stale" });
  });
  test("a judged pass is not hidden by a weight still short of samples", () => {
    expect(
      combineVerdicts([
        { ok: true },
        { ok: false, inconclusive: true, message: "few" },
      ]),
    ).toEqual({ ok: true });
    expect(combineVerdicts([{ ok: true }, { ok: true }])).toEqual({ ok: true });
  });
  test("inconclusive only when no weight could be judged", () => {
    expect(
      combineVerdicts([
        { ok: false, inconclusive: true, message: "a" },
        { ok: false, inconclusive: true, message: "b" },
      ]),
    ).toEqual({ ok: false, inconclusive: true, message: "a\nb" });
  });
});
