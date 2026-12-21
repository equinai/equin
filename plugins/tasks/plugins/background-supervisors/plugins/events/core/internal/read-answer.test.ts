import { describe, expect, test } from "bun:test";
import {
  type EventMessageAnswer,
  formatEventMessageAnswer,
  readEventMessageAnswer,
} from "./read-answer";

describe("read_event_message answer", () => {
  test("every answer reads back as written", () => {
    const answers: EventMessageAnswer[] = [
      {
        kind: "message",
        id: "sevmsg-1",
        events: 23,
        lines: 2,
        sentAt: "2026-11-26T16:46:42.562Z",
        outcome: "sent",
        body: "\n## Slow-op reports\n- ×1 op-rate · a\n  multi-line\n- ×2 b",
      },
      {
        kind: "message",
        id: "sevmsg-2",
        events: 0,
        lines: 0,
        sentAt: "2026-11-26T16:46:42.562Z",
        outcome: "dropped",
        body: "",
      },
      { kind: "not-an-id", id: "report-1" },
      { kind: "not-found", id: "sevmsg-9", kept: 50 },
    ];
    for (const a of answers)
      expect(readEventMessageAnswer(formatEventMessageAnswer(a))).toEqual(a);
  });

  test("an answer written before it was typed reads", () => {
    // conv-1795649511-fbuu1w, as the tool answered on 2026-11-26.
    const text =
      "sevmsg-1795711602-yu146w · 23 events · 23 lines · sent 2026-11-26T16:46:42.562Z (sent)\n\n## Slow-op reports\n- ×1 op-rate · loader decisions.agent";
    expect(readEventMessageAnswer(text)).toEqual({
      kind: "message",
      id: "sevmsg-1795711602-yu146w",
      events: 23,
      lines: 23,
      sentAt: "2026-11-26T16:46:42.562Z",
      outcome: "sent",
      body: "\n## Slow-op reports\n- ×1 op-rate · loader decisions.agent",
    });
  });

  test("an unknown text stays text", () => {
    expect(readEventMessageAnswer("boom")).toEqual({
      kind: "text",
      text: "boom",
    });
  });
});
