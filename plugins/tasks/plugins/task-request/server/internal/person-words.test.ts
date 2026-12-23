/**
 * The record of words a person typed for a task, against the REAL worktree DB
 * inside rolled-back transactions (`worktreeDbScenario`).
 *
 * Run: `./equin test plugins/tasks/plugins/task-request`.
 */
import { describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import {
  worktreeDbScenario,
  type DbExecutor,
} from "@plugins/database/plugins/db-test-fixture/plugins/worktree-db/server/testing";
import { saysWords } from "@plugins/conversations/plugins/turn-ledger/core";
import { taskIdKind, type TaskId } from "@plugins/tasks/plugins/task-ids/core";
import {
  recordDescriptionWords,
  personWordsOf,
  recordLaunchWords,
} from "./person-words";
import { _personWords } from "./tables";
import { countsPersonWords } from "../../core/said";

/** The record holding `words` that counts for the task now, or null. */
async function findPersonWordsSaying(
  taskId: TaskId,
  words: string,
  tx: DbExecutor,
) {
  const { personWords, description } = await personWordsOf(taskId, tx);
  return (
    personWords.find(
      (r) =>
        countsPersonWords(r, { description, launchPrompt: "" }) &&
        saysWords(r.words, words),
    ) ?? null
  );
}

async function task(
  tx: DbExecutor,
  description: string | null = null,
): Promise<TaskId> {
  const id: TaskId = taskIdKind.mint();
  await tx.execute(sql`
    INSERT INTO tasks (id, cluster_id, title, title_auto, rank, folder_id, created_at, updated_at, mandate_ref, author_kind, description)
    VALUES (${id}, ${id}, 'Task', false, ${id}, NULL, now(), now(), 'interactive', 'human', ${description})
  `);
  return id;
}

/** What the description endpoint does: write the text, then record it. */
async function save(
  tx: DbExecutor,
  id: TaskId,
  description: string,
  parts: string[] | undefined,
): Promise<void> {
  const [before] = await tx
    .execute<{ description: string | null }>(
      sql`SELECT description FROM tasks WHERE id = ${id}`,
    )
    .then((r) => r.rows);
  await tx.execute(
    sql`UPDATE tasks SET description = ${description} WHERE id = ${id}`,
  );
  await recordDescriptionWords(
    id,
    { description, parts, previous: before?.description ?? null },
    tx,
  );
}

const rowsOf = (tx: DbExecutor, taskId: string) =>
  tx
    .select({ source: _personWords.source, words: _personWords.words })
    .from(_personWords)
    .where(eq(_personWords.taskId, taskId));

describe("person words: launch", () => {
  test("a launch's typed context is found, not the template around it", async () => {
    await worktreeDbScenario(async (tx) => {
      const id = await task(tx);
      const prompt =
        "Investigate report-1 (a crash in the scroller).\n\nAlso   FIX the theme pass";
      await recordLaunchWords(
        id,
        { prompt, parts: ["Also   FIX the theme pass"] },
        tx,
      );
      expect(
        await findPersonWordsSaying(id, "fix the theme pass", tx),
      ).not.toBeNull();
      expect(
        await findPersonWordsSaying(id, "a crash in the scroller", tx),
      ).toBeNull();
      // Another task's words are not this one's.
      expect(
        await findPersonWordsSaying(await task(tx), "fix the theme pass", tx),
      ).toBeNull();
    });
  });

  test("no typed parts writes nothing", async () => {
    await worktreeDbScenario(async (tx) => {
      const id = await task(tx);
      await recordLaunchWords(
        id,
        { prompt: "a template", parts: undefined },
        tx,
      );
      await recordLaunchWords(id, { prompt: "a template", parts: [] }, tx);
      expect(await rowsOf(tx, id)).toEqual([]);
    });
  });

  test("a part the prompt does not hold is refused, nothing written", async () => {
    await worktreeDbScenario(async (tx) => {
      const id = await task(tx);
      await expect(
        recordLaunchWords(
          id,
          { prompt: "the app's own words", parts: ["words I never sent"] },
          tx,
        ),
      ).rejects.toThrow("is not part of the text");
      expect(await rowsOf(tx, id)).toEqual([]);
    });
  });
});

describe("person words: description", () => {
  test("counts only while the description is still the text it was typed into", async () => {
    await worktreeDbScenario(async (tx) => {
      const id = await task(tx);
      await save(tx, id, "please fix the scroll bug", [
        "please fix the scroll bug",
      ]);
      expect(
        await findPersonWordsSaying(id, "fix the scroll bug", tx),
      ).not.toBeNull();
      // An agent's rewrite (edit_task writes the column, records nothing)
      // takes the credit away, even when it keeps the sentence.
      await tx.execute(
        sql`UPDATE tasks SET description = 'New scope. please fix the scroll bug' WHERE id = ${id}`,
      );
      expect(
        await findPersonWordsSaying(id, "fix the scroll bug", tx),
      ).toBeNull();
    });
  });

  test("the person's own edit of their description stays theirs", async () => {
    await worktreeDbScenario(async (tx) => {
      const id = await task(tx);
      await save(tx, id, "fix the scroll bug", ["fix the scroll bug"]);
      await save(tx, id, "fix the scroll bug and the theme pass", [
        "fix the scroll bug and the theme pass",
      ]);
      expect(
        await findPersonWordsSaying(id, "and the theme pass", tx),
      ).not.toBeNull();
      expect((await rowsOf(tx, id)).length).toBe(1);
    });
  });

  test("an edit over text the person did not write credits nothing", async () => {
    await worktreeDbScenario(async (tx) => {
      const id = await task(tx, "An agent's long description of the work.");
      await save(
        tx,
        id,
        "An agent's long description of the work, typo fixed.",
        ["An agent's long description of the work, typo fixed."],
      );
      expect(
        await findPersonWordsSaying(id, "long description of the work", tx),
      ).toBeNull();
      expect(await rowsOf(tx, id)).toEqual([]);
    });
  });

  test("a save without typed words drops the record", async () => {
    await worktreeDbScenario(async (tx) => {
      const id = await task(tx);
      await recordLaunchWords(
        id,
        { prompt: "fix the scroll bug", parts: ["fix the scroll bug"] },
        tx,
      );
      await save(tx, id, "fix the scroll bug", ["fix the scroll bug"]);
      await save(tx, id, "rewritten by another writer", undefined);
      expect(await rowsOf(tx, id)).toEqual([
        { source: "launch", words: "fix the scroll bug" },
      ]);
    });
  });
});
