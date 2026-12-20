import { describe, expect, test } from "bun:test";
import { judgeStaysUp } from "./stays-up";

describe("judgeStaysUp", () => {
  test("the same process still running is up", () => {
    expect(
      judgeStaysUp(42, { kind: "loaded", pid: 42, lastExit: null }, true),
    ).toEqual({ kind: "up", pid: 42 });
  });

  test("between relaunches (pid null) is stopped", () => {
    const now = { kind: "loaded", pid: null, lastExit: "134" } as const;
    expect(judgeStaysUp(42, now, false)).toEqual({
      kind: "stopped",
      pid: 42,
      now,
    });
  });

  test("relaunched as another process is stopped: the first one died", () => {
    const now = { kind: "loaded", pid: 43, lastExit: "134" } as const;
    expect(judgeStaysUp(42, now, false).kind).toBe("stopped");
  });

  test("given up on by the manager is stopped", () => {
    expect(judgeStaysUp(42, { kind: "not-loaded" }, false).kind).toBe(
      "stopped",
    );
  });

  test("the manager names the pid but it is gone is stopped", () => {
    expect(
      judgeStaysUp(42, { kind: "loaded", pid: 42, lastExit: null }, false).kind,
    ).toBe("stopped");
  });
});
