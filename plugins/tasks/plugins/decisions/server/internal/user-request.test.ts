/**
 * The decision lookup behind `add_task`'s `user_request.decision`, against the
 * REAL worktree DB inside rolled-back transactions (`worktreeDbScenario`):
 * only the user's own pick or note, on the filer's own task, counts.
 *
 * Run: `./equin test plugins/tasks/plugins/decisions`.
 */
import { describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import {
  worktreeDbScenario,
  type DbExecutor,
} from "@plugins/database/plugins/db-test-fixture/plugins/worktree-db/server/testing";
import {
  conversationIdKind,
  taskIdKind,
  type TaskId,
} from "@plugins/tasks/plugins/task-ids/core";
import { decisionExchangeIdKind, type DecisionId } from "../../core";
import type { ExchangeKind } from "../../core/internal/fields";
import { openDecision, type DecisionCaller } from "./repo";
import { _decisionExchanges } from "./tables";
import { latestUserAnswer } from "./user-request";

async function caller(tx: DbExecutor): Promise<DecisionCaller> {
  const id: TaskId = taskIdKind.mint();
  await tx.execute(sql`
    INSERT INTO tasks (id, cluster_id, title, title_auto, rank, folder_id, created_at, updated_at, mandate_ref, author_kind)
    VALUES (${id}, ${id}, 'Supervisor', false, ${id}, NULL, now(), now(), 'interactive', 'human')
  `);
  return { taskId: id, conversationId: conversationIdKind.mint() };
}

async function open(tx: DbExecutor, c: DecisionCaller): Promise<DecisionId> {
  const out = await openDecision(tx, c, {
    state: "decision",
    question: "File the theme pass?",
    options: [
      { key: "A", text: "File it.", recommended: true },
      { key: "B", text: "Do not." },
    ],
  });
  if (!out.ok) throw new Error(out.message);
  return out.id;
}

async function exchange(
  tx: DbExecutor,
  decisionId: DecisionId,
  kind: ExchangeKind,
  pick: string | null,
  userText: string | null,
): Promise<void> {
  await tx.insert(_decisionExchanges).values({
    id: decisionExchangeIdKind.mint(),
    decisionId,
    kind,
    pick,
    userText,
    agentText: null,
    agentAt: null,
    turnId: null,
    consumedAt: null,
  });
}

describe("latestUserAnswer", () => {
  test("a pick is found, by label or id, in words with its option and note", async () => {
    await worktreeDbScenario(async (tx) => {
      const c = await caller(tx);
      const id = await open(tx, c);
      await exchange(tx, id, "answer", "A", "go ahead");
      const byLabel = await latestUserAnswer("D1", c.taskId, tx);
      expect(byLabel).toMatchObject({
        kind: "found",
        decisionId: id,
        label: "D1",
        words: "picked A (File it.) — go ahead",
      });
      expect(await latestUserAnswer(id, c.taskId, tx)).toMatchObject({
        kind: "found",
      });
    });
  });

  test("a note alone is found, in the user's own words", async () => {
    await worktreeDbScenario(async (tx) => {
      const c = await caller(tx);
      const id = await open(tx, c);
      await exchange(tx, id, "question", null, "Do it once it is ready");
      expect(await latestUserAnswer("D1", c.taskId, tx)).toMatchObject({
        kind: "found",
        decisionId: id,
        words: "Do it once it is ready",
      });
    });
  });

  test("a pick wins over a note", async () => {
    await worktreeDbScenario(async (tx) => {
      const c = await caller(tx);
      const id = await open(tx, c);
      await exchange(tx, id, "question", null, "why?");
      await exchange(tx, id, "answer", "A", null);
      expect(await latestUserAnswer("D1", c.taskId, tx)).toMatchObject({
        kind: "found",
        words: "picked A (File it.)",
      });
    });
  });

  test("a decision the user has not answered is refused", async () => {
    await worktreeDbScenario(async (tx) => {
      const c = await caller(tx);
      await open(tx, c);
      expect((await latestUserAnswer("D1", c.taskId, tx)).kind).toBe("refused");
    });
  });

  test("another task's decision is refused", async () => {
    await worktreeDbScenario(async (tx) => {
      const owner = await caller(tx);
      const other = await caller(tx);
      const id = await open(tx, owner);
      await exchange(tx, id, "answer", "A", null);
      const out = await latestUserAnswer(id, other.taskId, tx);
      expect(out.kind).toBe("refused");
      expect((await latestUserAnswer("D1", other.taskId, tx)).kind).toBe(
        "refused",
      );
    });
  });
});
