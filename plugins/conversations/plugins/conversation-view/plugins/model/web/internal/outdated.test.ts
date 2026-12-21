import { describe, expect, test } from "bun:test";
import { ConversationModelSchema } from "@plugins/conversations/plugins/model-provider/core";
import { outdatedIds } from "./outdated";

describe("outdatedIds", () => {
  test("names the family's conversations on any other version", () => {
    const open = [
      { id: "old", model: "opus-5-5" },
      { id: "older", model: "opus-5" },
      { id: "current", model: "opus-5-6" },
      { id: "other-family", model: "sonnet-5-5" },
    ];
    expect(
      outdatedIds(open, ConversationModelSchema.parse("opus-5-6")),
    ).toEqual(["old", "older"]);
  });
});
