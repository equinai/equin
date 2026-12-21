import { describe, expect, test } from "bun:test";
import {
  NOTED_REASON_MAX,
  NOTED_SUBJECT_MAX,
  NotedRecordSchema,
  guardBypassRecord,
} from "./record";

const bypass = {
  guard: "rg-replace",
  id: "rg-replace#3fa9c1",
  reason: "the -r here is a replacement printed to stdout, nothing is written",
  tool: "Bash",
  input: { command: "rg foo -r '$1'\n  -o file", description: "search" },
  cwd: "/work",
  conversationId: "conv-1797876605-abcdef",
  sessionId: "sess-1",
  agentId: null,
};

describe("guardBypassRecord", () => {
  test("names the permission after the guard and the call on one line", () => {
    expect(guardBypassRecord(bypass)).toEqual({
      permission: "guard.rg-replace",
      call: "rg-replace#3fa9c1",
      subject: "Bash: rg foo -r '$1' -o file",
      reason: bypass.reason,
      scope: { call: "rg-replace#3fa9c1", tool: "Bash", cwd: "/work" },
      conversationId: "conv-1797876605-abcdef",
      sessionId: "sess-1",
      agentId: null,
    });
  });

  test("a file tool's call is its path; any other its input", () => {
    expect(
      guardBypassRecord({
        ...bypass,
        tool: "Write",
        input: { file_path: "/a/b.ts", content: "x".repeat(10_000) },
      }).subject,
    ).toBe("Write: /a/b.ts");
    expect(
      guardBypassRecord({ ...bypass, tool: "Agent", input: { model: "x" } })
        .subject,
    ).toBe('Agent: {"model":"x"}');
  });

  test("long texts are cut to their bounds, so the record always parses", () => {
    const record = guardBypassRecord({
      ...bypass,
      reason: "r".repeat(5_000),
      input: { command: "c".repeat(5_000) },
    });
    expect(record.reason).toHaveLength(NOTED_REASON_MAX);
    expect(record.subject).toHaveLength(NOTED_SUBJECT_MAX);
    expect(record.subject.endsWith("…")).toBe(true);
    expect(NotedRecordSchema.safeParse(record).success).toBe(true);
  });
});
