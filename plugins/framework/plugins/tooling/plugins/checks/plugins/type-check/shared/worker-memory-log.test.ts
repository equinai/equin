import { describe, expect, test } from "bun:test";
import { parseWorkerMemory } from "./worker-memory-log";

const line = (t: string): string =>
  JSON.stringify({
    t,
    worktree: "w",
    admission: "light",
    workerBytes: 1e9,
    batches: null,
  });
const SINCE = Date.parse("2027-01-01T00:00:00.000Z");

describe("parseWorkerMemory", () => {
  test("the window's records, oldest first", () => {
    const { records, unreadable } = parseWorkerMemory(
      [
        line("2027-01-03T00:00:00.000Z"),
        line("2027-01-02T00:00:00.000Z"),
        line("2026-12-31T00:00:00.000Z"),
      ],
      SINCE,
    );
    expect(records.map((r) => r.t)).toEqual([
      "2027-01-02T00:00:00.000Z",
      "2027-01-03T00:00:00.000Z",
    ]);
    expect(unreadable).toBe(0);
  });
  test("a torn line and an unknown shape are counted, and only inside the window", () => {
    const { records, unreadable } = parseWorkerMemory(
      [
        line("2027-01-03T00:00:00.000Z"),
        '{"t":"2027-01-02T',
        '{"shape":"unknown"}',
        line("2027-01-02T00:00:00.000Z"),
        line("2026-12-31T00:00:00.000Z"),
        "older than the window",
      ],
      SINCE,
    );
    expect(records).toHaveLength(2);
    expect(unreadable).toBe(2);
  });
});
