import { expect, test } from "bun:test";
import { withStuckFiles } from "./dom-outcome";
import { parseJunit } from "./junit";

const stuck = (file: string) => ({
  pid: 1,
  file,
  kind: "loop" as const,
  why: "an endless loop",
  sample: null,
});
// As bun 1.5 writes a killed worker's file: the cases before it, then the crash.
const REPORT = parseJunit(`<testsuites>
  <testsuite name="a.test.ts" file="a.test.ts"><testcase name="ok" file="a.test.ts" /></testsuite>
  <testsuite name="b.test.ts" file="b.test.ts"><testcase name="ok" file="b.test.ts" />
    <testcase name="(worker crashed)" file="b.test.ts"><failure type="Error" message="worker process crashed before reporting results" /></testcase>
  </testsuite></testsuites>`);

test("the crash bun reports says why; the other files are untouched", () => {
  const r = withStuckFiles(
    REPORT,
    ["a.test.ts", "b.test.ts"],
    [stuck("b.test.ts")],
  )!;
  expect(r.failures).toEqual(["b.test.ts > (stuck)"]);
  expect(r.failureDetails).toHaveLength(1);
  expect(r.failureDetails[0]!.message).toContain("an endless loop");
  expect(r.byFile["b.test.ts"]).toMatchObject({ cases: 2, failed: 1 });
  expect(r.byFile["a.test.ts"]).toEqual(REPORT.byFile["a.test.ts"]!);
});

test("a file bun did not fail (it looped after its tests) is failed too", () => {
  const r = withStuckFiles(
    REPORT,
    ["a.test.ts", "b.test.ts"],
    [stuck("a.test.ts")],
  )!;
  expect(r.byFile["a.test.ts"]).toMatchObject({ cases: 2, failed: 1 });
  expect(r.failures).toEqual([
    "b.test.ts > (worker crashed)",
    "a.test.ts > (stuck)",
  ]);
});

test("no report: built for a run of the one file, never for a longer one", () => {
  const one = withStuckFiles(null, ["b.test.ts"], [stuck("b.test.ts")])!;
  expect(one.files).toEqual(["b.test.ts"]);
  expect(one.byFile["b.test.ts"]).toEqual({ cases: 1, failed: 1, timeMs: 0 });
  expect(
    withStuckFiles(null, ["a.test.ts", "b.test.ts"], [stuck("b.test.ts")]),
  ).toBeNull();
  expect(withStuckFiles(null, ["b.test.ts"], [])).toBeNull();
});
