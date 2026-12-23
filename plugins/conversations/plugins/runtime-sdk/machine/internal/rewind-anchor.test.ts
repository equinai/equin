import { describe, expect, test } from "bun:test";
import { promptLine } from "./rewind-anchor";

const jsonl = (...lines: object[]) =>
  lines.map((l) => JSON.stringify(l)).join("\n") + "\n";

describe("promptLine", () => {
  test("resumes at the entry the prompt hangs off, not the last relayed assistant block", () => {
    // conv-1795608764-h27peb, 2026-11-25: the agent relayed the thinking
    // block (a-think) and was shut down before the text block (a-text) of
    // the same message reached its events; the transcript holds both.
    const transcript = jsonl(
      { type: "assistant", uuid: "a-think", parentUuid: "u-0" },
      { type: "queue-operation", content: "x" },
      { type: "assistant", uuid: "a-text", parentUuid: "a-think" },
      { type: "ai-title" },
      { type: "user", uuid: "p-1", parentUuid: "a-text" },
      { type: "file-history-snapshot", messageId: "p-1" },
      { type: "user", uuid: "u-int", parentUuid: "p-1" },
    );
    expect(promptLine(transcript, "p-1")?.anchorUuid).toBe("a-text");
  });

  test("a prompt that opened the session keeps nothing", () => {
    expect(
      promptLine(jsonl({ type: "user", uuid: "p-1", parentUuid: null }), "p-1")
        ?.anchorUuid,
    ).toBeNull();
  });

  test("a send the CLI merged into another's line is that whole line", () => {
    const transcript = jsonl(
      { type: "assistant", uuid: "a-1", parentUuid: "u-0" },
      {
        type: "user",
        uuid: "p-1",
        parentUuid: "a-1",
        mergedSendUuids: ["p-2"],
      },
    );
    expect(promptLine(transcript, "p-2")).toEqual({
      uuid: "p-1",
      sends: ["p-1", "p-2"],
      anchorUuid: "a-1",
    });
  });

  test("a send folded into the running turn has no line of its own", () => {
    const transcript = jsonl(
      { type: "user", uuid: "p-1", parentUuid: null },
      {
        type: "attachment",
        uuid: "att-1",
        parentUuid: "p-1",
        attachment: { type: "queued_command", source_uuid: "p-2" },
      },
    );
    expect(promptLine(transcript, "p-2")).toBeNull();
  });

  test("a line still being written is not read", () => {
    const transcript =
      jsonl({ type: "user", uuid: "p-1", parentUuid: "a-1" }) +
      '{"type":"user","uuid":"u-int","parentUuid":"p-1","mess';
    expect(promptLine(transcript, "p-1")?.anchorUuid).toBe("a-1");
  });

  test("a null parent after earlier messages is an error, never a fresh session", () => {
    expect(() =>
      promptLine(
        jsonl(
          { type: "assistant", uuid: "a-1", parentUuid: null },
          { type: "user", uuid: "p-1", parentUuid: null },
        ),
        "p-1",
      ),
    ).toThrow(/follows earlier messages/);
  });

  test("a prompt the transcript does not hold is an error, never a guess", () => {
    expect(() =>
      promptLine(jsonl({ type: "user", uuid: "p-0", parentUuid: null }), "p-1"),
    ).toThrow(/no entry p-1/);
  });
});
