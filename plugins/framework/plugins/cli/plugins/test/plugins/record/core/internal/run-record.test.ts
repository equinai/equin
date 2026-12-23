import { describe, expect, test } from "bun:test";
import { parseTestRunRecord, TEST_RUN_RECORD_VERSION } from "./run-record";

const base = {
  opId: "op-1",
  repo: "/repo",
  slug: "main",
  origin: "agent",
  head: null,
  treeHash: "tree",
  startedAt: "2026-12-01T00:00:00.000Z",
  finishedAt: "2026-12-01T00:01:00.000Z",
  digestVersion: "d",
  runners: [],
  failures: [],
};
const file = {
  path: "a.test.ts",
  runner: "bun:test",
  digest: "x",
  outcome: "passed",
  cases: 2,
  failedCases: 0,
  durationMs: 12,
};

describe("parseTestRunRecord", () => {
  test("the DOM suites' runner is read under either of its names", () => {
    for (const runner of ["bun:dom", "vitest"])
      expect(
        parseTestRunRecord({
          ...base,
          v: TEST_RUN_RECORD_VERSION,
          scope: null,
          files: [{ ...file, runner, slowCases: null }],
        }).kind,
      ).toBe("record");
  });

  test("a v2 record reads as written", () => {
    const json = {
      ...base,
      v: 2,
      origin: "push",
      scope: "all",
      files: [
        {
          ...file,
          slowCases: [{ caseId: "x", outcome: "passed", durationMs: 9 }],
        },
      ],
    };
    const r = parseTestRunRecord(json);
    expect(r.kind).toBe("record");
    if (r.kind !== "record") return;
    expect(r.record.origin).toBe("push");
    expect(r.record.scope).toBe("all");
    expect(r.record.files[0]!.slowCases).toEqual([
      { caseId: "x", outcome: "passed", durationMs: 9 },
    ]);
  });

  test("a v1 record reads as a current one that says nothing of its scope and cases", () => {
    const r = parseTestRunRecord({ ...base, v: 1, files: [file] });
    expect(r).toEqual({
      kind: "record",
      record: {
        ...base,
        v: TEST_RUN_RECORD_VERSION,
        origin: "agent",
        scope: null,
        files: [
          { ...file, runner: "bun:test", outcome: "passed", slowCases: null },
        ],
      },
    });
  });

  test("a v1 record cannot carry the origins v1 did not have", () => {
    expect(
      parseTestRunRecord({ ...base, v: 1, origin: "push", files: [] }).kind,
    ).toBe("malformed");
  });

  test("a newer version is left for a newer reader", () => {
    expect(parseTestRunRecord({ ...base, v: 99, files: [] })).toEqual({
      kind: "newer",
    });
  });

  test("anything else is malformed", () => {
    expect(parseTestRunRecord({ v: 2 }).kind).toBe("malformed");
    expect(parseTestRunRecord("nope").kind).toBe("malformed");
  });
});
