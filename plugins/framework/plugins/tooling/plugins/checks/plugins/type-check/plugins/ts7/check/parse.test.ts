import { describe, expect, test } from "bun:test";
import { parseBunCheckOutput } from "./parse";

describe("parseBunCheckOutput", () => {
  test("reads each error with its file, and its indented continuation", () => {
    const out = [
      "a/b.ts(3,7): error TS2578: Unused '@ts-expect-error' directive.",
      "c.tsx(10,1): error TS2769: No overload matches this call.",
      "  The last overload gave the following error.",
      "error TS5023: Unknown compiler option 'x'.",
      "",
      "Found 3 errors in 2 files.",
    ].join("\n");
    expect(parseBunCheckOutput(out).errors).toEqual([
      {
        file: "a/b.ts",
        line: "a/b.ts(3,7): error TS2578: Unused '@ts-expect-error' directive.",
      },
      {
        file: "c.tsx",
        line: "c.tsx(10,1): error TS2769: No overload matches this call.\n  The last overload gave the following error.",
      },
      { file: "", line: "error TS5023: Unknown compiler option 'x'." },
    ]);
  });

  test("the summary table after the last error is no part of it", () => {
    const out = [
      "a.ts(1,1): error TS2578: Unused '@ts-expect-error' directive.",
      "  More detail.",
      "     1  a.ts:1",
    ].join("\n");
    expect(parseBunCheckOutput(out).errors).toEqual([
      {
        file: "a.ts",
        line: "a.ts(1,1): error TS2578: Unused '@ts-expect-error' directive.\n  More detail.",
      },
    ]);
  });

  test("clean output has no errors", () => {
    expect(parseBunCheckOutput("Checked 22545 files in 24s\n").errors).toEqual(
      [],
    );
  });
});
