import { describe, expect, test } from "bun:test";
import type { LaunchVerdict } from "@plugins/conversations/plugins/launch-timeline/core";
import { launchSlowOp } from "./slow-op";

const BUDGETS = { firstTokenMs: 10_000, setupMs: 60_000 };

function judged(
  check: "first-token" | "setup",
  awakeMs: number,
): LaunchVerdict {
  return {
    kind: "judged",
    check,
    span: { wallMs: awakeMs, sleptMs: 0, awakeMs },
    endedAtMs: 1_000_000,
    split: { queue: 200, "step dep-store": awakeMs - 200 },
    slowestStep: { step: "dep-store", ms: awakeMs - 200 },
  };
}

describe("launchSlowOp", () => {
  test("first token over 10 s files one launch item with its split", () => {
    expect(
      launchSlowOp("conv-a", "fresh", judged("first-token", 12_000), BUDGETS),
    ).toEqual({
      timing: { clock: "awake", endedAtMs: 1_000_000 },
      operationKind: "launch",
      operation: "first-token (fresh checkout)",
      durationMs: 12_000,
      ownMs: 12_000,
      thresholdMs: 10_000,
      source: "server-slow-op",
      caller: { kind: "job", label: "conversations.spawn" },
      waits: { queue: 200, "step dep-store": 11_800 },
      detail: { variant: "conv-a" },
    });
  });

  test("within its budget files nothing", () => {
    expect(
      launchSlowOp("conv-a", "spare", judged("first-token", 9_999), BUDGETS),
    ).toBeNull();
    expect(
      launchSlowOp("conv-a", "spare", judged("setup", 59_999), BUDGETS),
    ).toBeNull();
  });

  test("setup over a minute, per checkout source", () => {
    expect(
      launchSlowOp("conv-a", "spare", judged("setup", 61_000), BUDGETS)
        ?.operation,
    ).toBe("setup (spare checkout)");
    expect(
      launchSlowOp("conv-a", null, judged("first-token", 11_000), BUDGETS)
        ?.operation,
    ).toBe("first-token (no checkout)");
  });

  test("a skipped launch files nothing", () => {
    expect(
      launchSlowOp(
        "conv-a",
        "fresh",
        { kind: "skipped", reason: "rebooted" },
        BUDGETS,
      ),
    ).toBeNull();
  });
});
