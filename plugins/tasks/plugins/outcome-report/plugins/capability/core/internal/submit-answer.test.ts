import { describe, expect, test } from "bun:test";
import { readSubmitOutcomeReportAnswer } from "./submit-answer";

describe("submit_outcome_report answer", () => {
  test("a saved report reads its standing and next step", () => {
    // As written by the tool before it was retired (conv-1795431596-edpypv).
    const text = JSON.stringify({
      ok: true,
      standing: "landed",
      next: "Report saved. Close this conversation with `exit_clean`.",
    });
    expect(readSubmitOutcomeReportAnswer(text)).toEqual({
      kind: "saved",
      standing: "landed",
      next: "Report saved. Close this conversation with `exit_clean`.",
    });
  });

  test("every standing reads", () => {
    for (const standing of ["none", "pending", "landed"] as const)
      expect(
        readSubmitOutcomeReportAnswer(
          JSON.stringify({ ok: true, standing, next: "x" }),
        ),
      ).toEqual({ kind: "saved", standing, next: "x" });
  });

  test("an unknown standing, other JSON or prose stays text", () => {
    for (const text of [
      JSON.stringify({ ok: true, standing: "shipped", next: "x" }),
      JSON.stringify({ ok: false }),
      "MCP error -32602: Input validation error",
    ])
      expect(readSubmitOutcomeReportAnswer(text)).toEqual({
        kind: "text",
        text,
      });
  });
});
