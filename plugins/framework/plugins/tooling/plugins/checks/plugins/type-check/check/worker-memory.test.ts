import { describe, expect, test } from "bun:test";
import { TYPE_CHECK_LIGHT_PEAK_BYTES } from "../core";
import {
  judgeLightWeight,
  judgeLog,
  lightTreePeak,
  MIN_SAMPLES,
  type WorkerMemoryRecord,
} from "./worker-memory";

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
  test("too few runs is inconclusive, not a pass", () => {
    expect(
      judgeLightWeight(PEAKS.slice(0, MIN_SAMPLES - 1), 1.2e9),
    ).toMatchObject({ ok: false, inconclusive: true });
  });
  test("a stale light peak fails, naming its constant", () => {
    const r = judgeLightWeight(PEAKS, 3.4e9);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("TYPE_CHECK_LIGHT_PEAK_BYTES");
  });
});

describe("judgeLog", () => {
  const records = Array.from({ length: MIN_SAMPLES }, () => ({
    t: "2026-12-15T16:00:00.000Z",
    worktree: "main",
    admission: "light" as const,
    workerBytes: TYPE_CHECK_LIGHT_PEAK_BYTES,
    batches: null,
  }));
  test("a readable log is judged on its light runs", () => {
    expect(judgeLog({ records, unreadable: 0 })).toEqual({ ok: true });
  });
  test("an unreadable line fails, with the light verdict beside it", () => {
    expect(judgeLog({ records, unreadable: 2 })).toMatchObject({ ok: false });
    const r = judgeLog({ records: [], unreadable: 2 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toContain("2 line(s)");
      expect(r.message).toContain("only 0 light type-check runs");
    }
  });
});
