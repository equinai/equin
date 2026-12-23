import { and, desc, eq } from "drizzle-orm";
import { db, type DbExecutor } from "@plugins/database/server";
import { _tasks } from "@plugins/tasks/plugins/tasks-core/server";
import {
  missingPersonWord,
  personWordsIdKind,
  type PersonWords,
  type SaidSources,
} from "../../core";
import { _personWords } from "./tables";

/**
 * Typed parts, checked against the text they came with: each must be a
 * verbatim part of it — the endpoint refuses one that is not with a 400
 * before it writes anything (`missingPersonWord`); here it is an assert.
 */
function checkedParts(
  taskId: string,
  text: string,
  parts: PersonWords | undefined,
): PersonWords {
  const missing = missingPersonWord(text, parts);
  if (missing !== null)
    throw new Error(
      `person words for task ${taskId}: ${JSON.stringify(missing)} is not part of the text it was sent with (the endpoint checks this first)`,
    );
  return parts ?? [];
}

/**
 * Record the parts of a launch prompt a person typed (appended: a sent
 * prompt never changes). Nothing typed writes nothing.
 */
export async function recordLaunchWords(
  taskId: string,
  typed: { prompt: string; parts: PersonWords | undefined },
  exec: DbExecutor = db,
): Promise<void> {
  const parts = checkedParts(taskId, typed.prompt, typed.parts);
  if (parts.length === 0) return;
  await exec.insert(_personWords).values(
    parts.map((words) => ({
      id: personWordsIdKind.mint(),
      taskId,
      source: "launch" as const,
      words,
    })),
  );
}

/**
 * Record the parts of a task's description a person typed, replacing what
 * was recorded for its previous description. Run in the transaction that
 * wrote the description, after the write (its row lock orders two saves).
 *
 * `previous` — the description the save replaced, for a save that edits
 * one: its parts are credited only when that description was already wholly
 * the person's (empty, or recorded as theirs). An editor cannot tell the
 * words the person typed from the ones they kept, so a save over text an
 * agent or the app wrote credits nothing. A new task has none.
 */
export async function recordDescriptionWords(
  taskId: string,
  typed: {
    description: string;
    parts: PersonWords | undefined;
    previous?: string | null;
  },
  exec: DbExecutor = db,
): Promise<void> {
  const parts = checkedParts(taskId, typed.description, typed.parts);
  const previousWasTheirs =
    typed.previous === undefined ||
    typed.previous === null ||
    typed.previous.trim() === "" ||
    (await hasDescriptionRecord(taskId, typed.previous, exec));
  await exec
    .delete(_personWords)
    .where(
      and(
        eq(_personWords.taskId, taskId),
        eq(_personWords.source, "description"),
      ),
    );
  if (parts.length === 0 || !previousWasTheirs) return;
  await exec.insert(_personWords).values(
    parts.map((words) => ({
      id: personWordsIdKind.mint(),
      taskId,
      source: "description" as const,
      words,
      forText: typed.description,
    })),
  );
}

async function hasDescriptionRecord(
  taskId: string,
  description: string,
  exec: DbExecutor,
): Promise<boolean> {
  const [row] = await exec
    .select({ id: _personWords.id })
    .from(_personWords)
    .where(
      and(
        eq(_personWords.taskId, taskId),
        eq(_personWords.source, "description"),
        eq(_personWords.forText, description),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Every record of words a person typed for this task, newest first, with the
 * task's description now — what core's `findSaid` checks a quote against.
 */
export async function personWordsOf(
  taskId: string,
  conn: Pick<DbExecutor, "select"> = db,
): Promise<Pick<SaidSources, "personWords" | "description">> {
  const [task] = await conn
    .select({ description: _tasks.description })
    .from(_tasks)
    .where(eq(_tasks.id, taskId))
    .limit(1);
  const personWords = await conn
    .select({
      id: _personWords.id,
      source: _personWords.source,
      words: _personWords.words,
      forText: _personWords.forText,
    })
    .from(_personWords)
    .where(eq(_personWords.taskId, taskId))
    .orderBy(desc(_personWords.createdAt));
  return { personWords, description: task?.description ?? null };
}
