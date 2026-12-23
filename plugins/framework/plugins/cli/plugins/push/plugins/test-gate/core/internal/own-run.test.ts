import { describe, expect, test } from "bun:test";
import type { TestRunRecord } from "@plugins/framework/plugins/cli/plugins/test/plugins/record/core";
import {
  buildVerdictIndex,
  judgeFailure,
} from "@plugins/framework/plugins/cli/plugins/test/plugins/main-standing/core";
import { ownRunDigest } from "./own-run";

const FILE = "suite.db.test.ts";
// What the gate computes for the merge base in its own process (HEAD's Bun),
// and what the scratch checkout of the merge base records (the base's Bun).
const GATE_KEY = "digest-under-bun-1.5.0";
const RUN_KEY = "digest-under-bun-1.4.5";

function baseRun(
  files: Array<{
    digest: string;
    outcome: "passed" | "failed";
    failed?: string[];
  }>,
): TestRunRecord {
  return {
    v: 3,
    opId: "base-run",
    repo: "/r",
    slug: "gate-base-1234abcd",
    origin: "push",
    scope: "paths",
    head: null,
    treeHash: "base-tree",
    startedAt: "2026-12-21T16:30:13Z",
    finishedAt: "2026-12-21T16:30:20Z",
    digestVersion: "d",
    runners: [],
    files: files.map((f) => ({
      path: FILE,
      runner: "bun:test",
      digest: f.digest,
      outcome: f.outcome,
      cases: 23,
      failedCases: f.failed?.length ?? 0,
      durationMs: 100,
      slowCases: null,
    })),
    failures: files.flatMap((f) =>
      (f.failed ?? []).map((caseId) => ({
        path: FILE,
        caseId,
        message: "",
        detail: "",
      })),
    ),
  };
}

describe("ownRunDigest", () => {
  test("a base run on another runtime is found under the key it recorded, not the gate's", () => {
    const run = buildVerdictIndex(
      [baseRun([{ digest: RUN_KEY, outcome: "passed" }])],
      "main",
    );
    // The lookup that refused the bun 1.5.0 push: nothing under the gate's key.
    expect(judgeFailure(FILE, GATE_KEY, ["a > b"], run).reason).toBe(
      "no-evidence",
    );
    expect(ownRunDigest(run, FILE)).toBe(RUN_KEY);
  });

  test("a real break still refuses: the base run passed, so the failure is the change's", () => {
    const run = buildVerdictIndex(
      [baseRun([{ digest: RUN_KEY, outcome: "passed" }])],
      "main",
    );
    const j = judgeFailure(FILE, ownRunDigest(run, FILE)!, ["a > b"], run);
    expect(j).toMatchObject({ kind: "new", reason: "passed-at-base" });
  });

  test("a base run that fails settles the file as pre-existing", () => {
    const run = buildVerdictIndex(
      [baseRun([{ digest: RUN_KEY, outcome: "failed", failed: ["a > b"] }])],
      "main",
    );
    const j = judgeFailure(FILE, ownRunDigest(run, FILE)!, ["a > b"], run);
    expect(j).toMatchObject({ kind: "pre-existing", reason: "failed-at-base" });
  });

  test("a file the run recorded nothing for has no digest", () => {
    const run = buildVerdictIndex([], "main");
    expect(ownRunDigest(run, FILE)).toBeNull();
  });

  test("records of more than one digest are not one run's: refused loudly", () => {
    const run = buildVerdictIndex(
      [
        baseRun([
          { digest: RUN_KEY, outcome: "passed" },
          { digest: GATE_KEY, outcome: "failed", failed: ["a > b"] },
        ]),
      ],
      "main",
    );
    expect(() => ownRunDigest(run, FILE)).toThrow(/2 digests/);
  });
});
