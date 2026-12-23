import { describe, expect, test } from "bun:test";
import type { ParentOp } from "@plugins/packages/plugins/wait-record/core";
import { reportPassTo } from "./last-checks";

function pass(total: number) {
  const counts: string[] = [];
  const steps: string[] = [];
  const parent: ParentOp = {
    count: ({ done, total }) => counts.push(`${done}/${total}`),
    slowSteps: () => (name) => ({
      begin: () => steps.push(`begin ${name}`),
      end: () => steps.push(`end ${name}`),
    }),
  };
  const report = reportPassTo(parent);
  let done = 0;
  report.onProgress({ done, total });
  return {
    counts,
    steps,
    start: (id: string) => {
      const settled = report.onCheckStart(id);
      // The runner's order: the check has settled, then the pass advances.
      return () => {
        settled();
        report.onProgress({ done: ++done, total });
      };
    },
  };
}

const begun = (steps: string[]) => steps.filter((s) => s.startsWith("begin"));

describe("reportPassTo", () => {
  test("a check is timed from when the pass is down to its last three", () => {
    const p = pass(5);
    const [a, b] = ["a", "b", "c", "d", "e"].map(p.start);
    a!();
    expect(begun(p.steps)).toEqual([]);
    b!();
    expect(begun(p.steps)).toEqual([
      "begin check/c",
      "begin check/d",
      "begin check/e",
    ]);
    expect(p.counts).toEqual(["0/5", "1/5", "2/5"]);
  });

  test("one that starts once so few are left is timed from its start", () => {
    const p = pass(4);
    p.start("a")();
    expect(begun(p.steps)).toEqual([]);
    p.start("b");
    expect(begun(p.steps)).toEqual(["begin check/b"]);
  });

  test("a check that has settled is never begun after it", () => {
    const p = pass(4);
    p.start("a")();
    p.start("b")();
    p.start("c");
    expect(p.steps.slice(p.steps.indexOf("end check/b"))).toEqual([
      "end check/b",
      "begin check/c",
    ]);
  });
});
