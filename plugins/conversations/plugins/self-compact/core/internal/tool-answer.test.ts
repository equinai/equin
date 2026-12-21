import { describe, expect, test } from "bun:test";
import {
  formatCompactContextAnswer,
  readCompactContextAnswer,
} from "./tool-answer";

describe("compact_context answer", () => {
  test("every answer reads back as written", () => {
    for (const a of [{ kind: "queued" }] as const)
      expect(readCompactContextAnswer(formatCompactContextAnswer(a))).toEqual(
        a,
      );
  });

  test("the answer written before it was typed reads as queued", () => {
    expect(
      readCompactContextAnswer(
        "Compaction queued: it runs once this turn ends. End your turn now.",
      ),
    ).toEqual({ kind: "queued" });
  });

  test("an unknown text stays text", () => {
    expect(readCompactContextAnswer("boom")).toEqual({
      kind: "text",
      text: "boom",
    });
  });
});
