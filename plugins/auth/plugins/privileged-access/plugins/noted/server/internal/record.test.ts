/**
 * The Noted log's write against the REAL worktree DB, in a rolled-back
 * transaction. Run: `./equin test plugins/auth/plugins/privileged-access/plugins/noted`.
 */
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { worktreeDbScenario } from "@plugins/database/plugins/db-test-fixture/plugins/worktree-db/server/testing";
import { guardBypassRecord } from "@plugins/auth/plugins/privileged-access/plugins/noted/plugins/record/core";
import { recordNoted } from "./record";
import { _privilegedNoted } from "./tables";

const SESSION = `noted-test-${process.pid}`;
const data = guardBypassRecord({
  guard: "postgres",
  id: "postgres#abc123",
  reason: "read-only listing of the throwaway test cluster",
  tool: "Bash",
  input: { command: "psql -l" },
  cwd: "/work",
  conversationId: "conv-1797876605-abcdef",
  sessionId: SESSION,
  agentId: null,
});
const entry = {
  data,
  occurredAt: Date.UTC(2026, 11, 21, 10),
  checkout: "att-x",
};

describe("recordNoted", () => {
  test("keeps one row per noted call, with what the hook wrote", async () => {
    await worktreeDbScenario(async (tx) => {
      await recordNoted(tx, entry);
      // The drain handing the same entry over again adds nothing.
      await recordNoted(tx, entry);
      const rows = await tx
        .select()
        .from(_privilegedNoted)
        .where(eq(_privilegedNoted.sessionId, SESSION));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        permission: "guard.postgres",
        call: "postgres#abc123",
        subject: "Bash: psql -l",
        reason: "read-only listing of the throwaway test cluster",
        scope: '{"call":"postgres#abc123","tool":"Bash","cwd":"/work"}',
        conversationId: "conv-1797876605-abcdef",
        agentId: null,
        checkout: "att-x",
        at: new Date(entry.occurredAt),
      });
      expect(rows[0]!.id).toStartWith("pno-");
    });
  });

  test("the same call noted later is another row", async () => {
    await worktreeDbScenario(async (tx) => {
      await recordNoted(tx, entry);
      await recordNoted(tx, { ...entry, occurredAt: entry.occurredAt + 1000 });
      const rows = await tx
        .select()
        .from(_privilegedNoted)
        .where(eq(_privilegedNoted.sessionId, SESSION));
      expect(rows).toHaveLength(2);
    });
  });

  test("a record the schema rejects throws: the drain files it as a crash", async () => {
    await worktreeDbScenario(async (tx) => {
      await expect(
        recordNoted(tx, { ...entry, data: { ...data, extra: 1 } }),
      ).rejects.toThrow();
    });
  });
});
