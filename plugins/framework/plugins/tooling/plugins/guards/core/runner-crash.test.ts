import { describe, expect, mock, test } from "bun:test";
import type { ProcessReport } from "@plugins/reports/plugins/outbox/plugins/file/core";
import type { Guard } from "./types";

// One guard that throws, in place of the registry: the runner must file it and
// rethrow, never answer for the call.
const crashing: Guard<unknown> = {
  name: "crashing-probe",
  matcher: "Bash",
  check: () => {
    throw new TypeError("probe exploded");
  },
} as unknown as Guard<unknown>;
void mock.module("./load-guards", () => ({
  loadGuards: async () => [crashing],
}));
const { runHook } = await import("./runner");

describe("a guard that throws", () => {
  test("is filed, and the call fails with a guard-bug error", async () => {
    const filed: ProcessReport[] = [];
    const run = runHook(
      {
        tool_name: "Bash",
        tool_input: { command: "echo hi" },
        cwd: "/",
        session_id: `runner-crash-${process.pid}`,
      },
      {
        writableDataDirs: [],
        workspaceRoot: null,
        scratchDir: null,
        launchPlaces: null,
        crashSink: async () => ({
          async file(r) {
            filed.push(r);
            return { outcome: "written" };
          },
          async mergeBase() {
            return { ok: false, reason: "test" };
          },
          async changedSince() {
            return false;
          },
        }),
        bypassSink: () =>
          Promise.reject(new Error("no bypass is used in this test")),
      },
    );
    await expect(run).rejects.toThrow(
      "guard `crashing-probe` crashed judging this Bash call — a bug in the guard, not in your command. It was filed",
    );
    await run.catch((err: unknown) => {
      if (!(err instanceof Error)) throw err;
    });
    expect(filed).toHaveLength(1);
    expect(filed[0]!.kind).toBe("guard-crashed");
    expect(filed[0]!.data).toMatchObject({
      guard: "crashing-probe",
      tool: "Bash",
      errorName: "TypeError",
      toolInput: '{"command":"echo hi"}',
    });
  });
});
