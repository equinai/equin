import { expect, test } from "bun:test";
import { harvestable } from "./harvest";

const files = [
  { path: "a.test.ts", outcome: "passed" },
  { path: "b.test.ts", outcome: "failed" },
  { path: "c.test.ts", outcome: "not-loaded" },
  { path: "d.test.ts", outcome: "passed" },
];
const failures = [
  { path: "b.test.ts", caseId: "x" },
  { path: "b.test.ts", caseId: "y" },
];
const filesWithSkips = new Set(["d.test.ts"]);

test("a run that is evidence files everything", () => {
  expect(
    harvestable(files, failures, { isEvidence: true, filesWithSkips }),
  ).toEqual({ files, failures, dropped: [] });
});

test("a sandboxed run files only its passes with no case skipped", () => {
  expect(
    harvestable(files, failures, { isEvidence: false, filesWithSkips }),
  ).toEqual({
    files: [files[0]!],
    failures: [],
    dropped: ["b.test.ts", "c.test.ts", "d.test.ts"],
  });
});
