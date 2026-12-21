import { describe, expect, test } from "bun:test";
import { readThinkingDrop } from "./read";

/** As Claude Code wrote it (conv-1797695038-25lenn), the hashes and model cut. */
const PREFIX_MISMATCH = {
  type: "thinking_drop",
  requestId: "req_011CiBRMMCrEXw1JTTbCqKr6",
  querySource: "sdk",
  thinkingBlocksSent: 47,
  thinkingTurnsSent: 41,
  newlyDropped: {
    blockCount: 1,
    turnCount: 1,
    reason: "prefix_mismatch",
    first: { messageIndex: 119, blockIndex: 0 },
    last: { messageIndex: 119, blockIndex: 0 },
    reasonCounts: { prefix_mismatch: 1 },
  },
  blockHashes: ["7aiwkg8zldqd"],
  firstReportForThreadInProcess: false,
  clientChange: {
    kinds: "messagesHistoryChanged",
    firstChangedMessageIndex: 118,
    baseline: "memory",
    callNumber: 59,
  },
};

describe("readThinkingDrop", () => {
  test("reads what was sent and dropped, and why", () => {
    expect(readThinkingDrop(PREFIX_MISMATCH)).toEqual({
      blocksSent: 47,
      blocksDropped: 1,
      turnsDropped: 1,
      reasons: [{ reason: "prefix mismatch", blocks: 1 }],
    });
  });

  test("several reasons, most blocks first, none at zero", () => {
    const drop = readThinkingDrop({
      ...PREFIX_MISMATCH,
      newlyDropped: {
        ...PREFIX_MISMATCH.newlyDropped,
        blockCount: 5,
        reasonCounts: { prefix_mismatch: 1, other: 4, stale: 0 },
      },
    });
    expect(drop.reasons).toEqual([
      { reason: "other", blocks: 4 },
      { reason: "prefix mismatch", blocks: 1 },
    ]);
  });

  test("a payload missing a drawn field throws", () => {
    expect(() =>
      readThinkingDrop({ type: "thinking_drop", thinkingBlocksSent: 3 }),
    ).toThrow(/thinking_drop attachment does not read/);
  });
});
