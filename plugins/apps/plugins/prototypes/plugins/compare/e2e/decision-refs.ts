import { openMainDbReadOnly } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { RefFacts } from "./decisions";

/**
 * What main's database says about the tasks and decisions a mapping's
 * decisions cite: each task's status and the background supervisors its tree
 * is filed into (the task or an ancestor carrying one), and whether the user
 * answered each decision with a pick (delivered, or kept for later) — a note
 * left without a pick is a question, not an answer. Read from
 * MAIN, read only: a worktree's database is a fork as old as the worktree,
 * so a task closed since would still read open there.
 */
export async function readRefFacts(ids: {
  tasks: readonly string[];
  decisions: readonly string[];
}): Promise<RefFacts> {
  if (ids.tasks.length === 0 && ids.decisions.length === 0)
    return { tasks: new Map(), decisions: new Map() };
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
      answered: boolean;
    }>(
      `SELECT d.id, d.label,
              EXISTS (SELECT 1 FROM decision_exchanges e
                       WHERE e.decision_id = d.id
                         AND e.kind IN ('answer', 'recorded')
                         AND e.pick IS NOT NULL) AS answered
         FROM decisions d
        WHERE d.id = ANY($1::text[])`,
      [ids.decisions],
    );
    return {
      tasks: new Map(
        tasks.map((t) => [t.id, { status: t.status, areas: t.areas ?? [] }]),
      ),
      decisions: new Map(
        decisions.map((d) => [d.id, { label: d.label, answered: d.answered }]),
      ),
    };
  } finally {
    await db.close();
  }
}
