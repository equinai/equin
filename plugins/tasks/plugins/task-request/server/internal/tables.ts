import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { idColumn } from "@plugins/ids/server";
import { parsedText } from "@plugins/database/plugins/sql-column/server";
import { _tasks } from "@plugins/tasks/plugins/tasks-core/server";
import { defineExtension } from "@plugins/infra/plugins/entity-extensions/server";
import {
  personWordsIdKind,
  PersonWordsSourceSchema,
  taskUserRequestShape,
} from "../../core";

export const tasksUserRequest = defineExtension(
  _tasks,
  "user_request",
  taskUserRequestShape,
);
// Re-exported so drizzle-kit discovers the underlying pgTable.
export const _tasksUserRequestExt = tasksUserRequest.table;

/**
 * Words a person typed for a task, as a browser composer sent them — the
 * record that lets the task's launch prompt count as the user's ask
 * (`verifyUserRequest`). The launch row alone cannot say it: a Home prompt
 * and Investigate's template around a report are both a `launch` turn.
 *
 * Only a request that names the typed words writes here (`personWords` on
 * the launch, chain and update bodies), so a path that says nothing credits
 * nobody. One row per typed part (a `<ui-context>` chip between two is not
 * typed).
 *
 * - `source` — `launch`: typed into a launch prompt, which never changes once
 *   sent (appended, one row per part per launch); `description`: typed into
 *   the task's description, recorded with the description it was part of
 *   (`forText`) and counted only while the task's description still IS that
 *   text, or when the launch prompt being checked holds that whole text — so
 *   a rewrite by anyone (an agent's `edit_task` included, which writes nothing
 *   here) credits no agent launched on the rewritten text.
 */
export const _personWords = pgTable(
  "task_request_person_words",
  {
    id: idColumn(personWordsIdKind, { sqlDefault: true }),
    taskId: text("task_id")
      .notNull()
      .references(() => _tasks.id, { onDelete: "cascade" }),
    source: parsedText("source", PersonWordsSourceSchema).notNull(),
    words: text("words").notNull(),
    forText: text("for_text"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("task_request_person_words_task_idx").on(t.taskId),
    check(
      "task_request_person_words_description_has_text",
      sql`(${t.source} = 'description') = (${t.forText} IS NOT NULL)`,
    ),
  ],
);
