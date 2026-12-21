import { describe, expect, test } from "bun:test";
import { claimOf, type HandoffSuccessorEntry } from "./successor";

const open = async () => {};
const claiming = (id: string): HandoffSuccessorEntry => ({
  id,
  claim: async () => ({ open }),
});
const declining = (id: string): HandoffSuccessorEntry => ({
  id,
  claim: async () => null,
});

describe("claimOf", () => {
  test("no successor claims: the default continuation takes it", async () => {
    expect(await claimOf("task-1", [declining("a")])).toBeNull();
    expect(await claimOf("task-1", [])).toBeNull();
  });

  test("the one claiming successor takes it", async () => {
    const successor = await claimOf("task-1", [declining("a"), claiming("b")]);
    expect(successor?.open).toBe(open);
  });

  test("two claims throw, naming both", async () => {
    await expect(
      claimOf("task-1", [claiming("a"), claiming("b")]),
    ).rejects.toThrow(/"a", "b"/);
  });
});
