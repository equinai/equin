import { describe, expect, test } from "bun:test";
import { eventRendererKey } from "./renderer-key";

const AT = "2026-12-21T15:58:05.004Z";

describe("eventRendererKey", () => {
  test("an event is keyed by its kind", () => {
    expect(eventRendererKey({ kind: "summary", at: AT, text: "s" })).toBe(
      "summary",
    );
  });

  test("a line the parser does not know is keyed by its line type", () => {
    expect(
      eventRendererKey({
        kind: "unknown",
        at: AT,
        type: "call-started",
        raw: { type: "call-started" },
      }),
    ).toBe("unknown:call-started");
  });
});
