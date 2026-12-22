import { expect, test } from "bun:test";
import type { OpFoldState } from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import { opRowToFoldState, OpRowSchema } from "../../core/internal/schemas";
import { stateToRow } from "./store";

// The columns and the reducer's state say the same thing: what a pass writes is
// what the next one folds on.
test("a live state survives the trip through its row", () => {
  const state: OpFoldState = {
    opId: "op-1",
    completedAt: null,
    waits: [],
    openWait: null,
    cycle: 0,
    closedBy: null,
    outcome: null,
    interrupted: false,
    holdMs: 0,
    totalMs: 0,
    sleeps: [],
    sleepStamp: null,
    identity: {
      kind: "push",
      opSlug: "att-x",
      branch: "claude-web/att-x",
      conversationId: null,
      lane: "interactive",
      mode: "worktree",
      buildId: null,
      pid: 1,
      opportunistic: false,
    },
    requestedAt: "2026-12-22T10:00:00.000Z",
    grantedAt: "2026-12-22T10:00:01.000Z",
    lastSeq: 7,
    steps: [
      { name: "fetch", startMs: 0, durationMs: 5 }, // an older writer's
      { name: "rebase", startMs: 5, durationMs: 5, atMs: 1_005 },
    ],
    openSteps: [{ id: 3, name: "checks", atMs: 1_010 }],
    progress: { done: 1, total: 4 },
  };
  expect(opRowToFoldState(OpRowSchema.parse(stateToRow(state)))).toEqual(state);
});
