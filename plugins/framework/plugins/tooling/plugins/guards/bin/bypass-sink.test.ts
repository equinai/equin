import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  NOTED_MAX_PENDING,
  NOTED_OUTBOX_KIND,
  NotedRecordSchema,
} from "@plugins/auth/plugins/privileged-access/plugins/noted/plugins/record/core";
import { OutboxEntrySchema } from "@plugins/reports/plugins/outbox/plugins/file/core";
import { outboxBypassSink } from "./bypass-sink";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "guard-bypass-sink-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const used = {
  guard: "postgres",
  id: "postgres#abc123",
  reason: "read-only listing of the throwaway test cluster",
  tool: "Bash",
  input: { command: "psql -l" },
  cwd: "/work",
  sessionId: "sess-1",
  agentId: "sub-1",
};

describe("the hook's bypass sink", () => {
  test("writes one outbox entry main's Noted consumer can read", async () => {
    expect(await outboxBypassSink({ dir }).note(used)).toEqual({
      recorded: true,
    });
    const names = await readdir(dir);
    expect(names).toHaveLength(1);
    const entry = OutboxEntrySchema.parse(
      JSON.parse(await readFile(join(dir, names[0]!), "utf8")),
    );
    expect(entry.kind).toBe(NOTED_OUTBOX_KIND);
    // No `code`: a note is never dropped by the outbox's staleness rule.
    expect(entry.code).toBeUndefined();
    expect(NotedRecordSchema.parse(entry.data)).toMatchObject({
      permission: "guard.postgres",
      call: "postgres#abc123",
      subject: "Bash: psql -l",
      reason: used.reason,
      sessionId: "sess-1",
      agentId: "sub-1",
    });
  });

  test("past its own cap it writes nothing and does not throw", async () => {
    await Promise.all(
      Array.from({ length: NOTED_MAX_PENDING }, (_, i) =>
        writeFile(join(dir, `${i}-1-abc.json`), "{}"),
      ),
    );
    expect(await outboxBypassSink({ dir }).note(used)).toEqual({
      recorded: false,
      why: expect.stringContaining(`${NOTED_MAX_PENDING} entries`),
    });
    expect(await readdir(dir)).toHaveLength(NOTED_MAX_PENDING);
  });
});
