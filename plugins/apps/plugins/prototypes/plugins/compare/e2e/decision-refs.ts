import {
  openMainDbReadOnly,
  type MainDbReader,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import {
  CITABLE_TURN_KINDS,
  SETTLED_TURN_STATES,
  type CitableTurn,
} from "@plugins/conversations/plugins/turn-ledger/core";
import {
  userAnswerOf,
  type AnswerExchange,
  type DecisionOption,
} from "@plugins/tasks/plugins/decisions/core";
import type {
  PersonWordsRow,
  SaidSources,
} from "@plugins/tasks/plugins/task-request/core";
import type { RefFacts } from "./decisions";

/** An interface as a row type: `query` takes an index-signature-compatible object type. */
type RowOf<T> = { [K in keyof T]: T[K] };

/**
 * What main's database says about the tasks, decisions and conversations a
 * mapping's decisions cite: each task's status and the background supervisors
 * its tree is filed into (the task or an ancestor carrying one), the user's
 * answer to each decision, and what the user typed in each conversation. Only
 * the rows are read here: what counts as the user's answer or words is
 * decided by the rules `add_task`'s `user_request` uses (`userAnswerOf`,
 * `findSaid`). Read from
 * MAIN, read only: a worktree's database is a fork as old as the worktree,
 * so a task closed since would still read open there.
 */
export async function readRefFacts(ids: {
  tasks: readonly string[];
  decisions: readonly string[];
  conversations: readonly string[];
}): Promise<RefFacts> {
  if (
    ids.tasks.length === 0 &&
    ids.decisions.length === 0 &&
    ids.conversations.length === 0
  )
    return { tasks: new Map(), decisions: new Map(), conversations: new Map() };
  const db = openMainDbReadOnly();
  try {
    const tasks = await db.query<{
      id: string;
      status: string;
      areas: string[] | null;
    }>(
      `WITH RECURSIVE up(start_id, id, depth) AS (
         SELECT t.id, t.id, 0 FROM tasks_v t WHERE t.id = ANY($1::text[])
         UNION ALL
         SELECT up.start_id, t.folder_id, up.depth + 1
           FROM up JOIN tasks_v t ON t.id = up.id
          WHERE t.folder_id IS NOT NULL AND up.depth < 64
       )
       SELECT t.id, t.status,
              array_remove(array_agg(DISTINCT b.name), NULL) AS areas
         FROM tasks_v t
         JOIN up ON up.start_id = t.id
         LEFT JOIN tasks_ext_supervisor s ON s.parent_id = up.id
         LEFT JOIN background_supervisors b ON b.id = s.supervisor
        GROUP BY t.id, t.status`,
      [ids.tasks],
    );
    const decisions = await db.query<{
      id: string;
      label: string;
      options: DecisionOption[];
    }>(`SELECT id, label, options FROM decisions WHERE id = ANY($1::text[])`, [
      ids.decisions,
    ]);
    const exchanges = await db.query<
      RowOf<AnswerExchange & { decisionId: string }>
    >(
      `SELECT id, decision_id AS "decisionId", kind, pick,
              user_text AS "userText"
         FROM decision_exchanges
        WHERE decision_id = ANY($1::text[])
        ORDER BY created_at DESC`,
      [ids.decisions],
    );
    return {
      tasks: new Map(
        tasks.map((t) => [t.id, { status: t.status, areas: t.areas ?? [] }]),
      ),
      decisions: new Map(
        decisions.map((d) => [
          d.id,
          {
            label: d.label,
            answer: userAnswerOf(
              exchanges.filter((e) => e.decisionId === d.id),
              d.options,
            ),
          },
        ]),
      ),
      conversations: await readSaidSources(db, ids.conversations),
    };
  } finally {
    await db.close();
  }
}

/** What the user typed in each conversation, and for its task (task-request's `SaidSources`). */
async function readSaidSources(
  db: MainDbReader,
  ids: readonly string[],
): Promise<Map<string, SaidSources>> {
  if (ids.length === 0) return new Map();
  const conversations = await db.query<{
    id: string;
    taskId: string;
    description: string | null;
  }>(
    `SELECT c.id, a.task_id AS "taskId", t.description
       FROM conversations c
       JOIN attempts a ON a.id = c.attempt_id
       JOIN tasks t ON t.id = a.task_id
      WHERE c.id = ANY($1::text[])`,
    [ids],
  );
  const turns = await db.query<RowOf<CitableTurn & { conversationId: string }>>(
    `SELECT id, conversation_id AS "conversationId", kind, state, text
       FROM conversation_turns
      WHERE conversation_id = ANY($1::text[])
        AND kind = ANY($2::text[])
        AND state = ANY($3::text[])
      ORDER BY created_at DESC`,
    [ids, CITABLE_TURN_KINDS, SETTLED_TURN_STATES],
  );
  const words = await db.query<RowOf<PersonWordsRow & { taskId: string }>>(
    `SELECT id, task_id AS "taskId", source, words, for_text AS "forText"
       FROM task_request_person_words
      WHERE task_id = ANY($1::text[])
      ORDER BY created_at DESC`,
    [conversations.map((c) => c.taskId)],
  );
  return new Map(
    conversations.map((c) => [
      c.id,
      {
        turns: turns.filter((t) => t.conversationId === c.id),
        personWords: words.filter((w) => w.taskId === c.taskId),
        description: c.description,
      },
    ]),
  );
}
