import type { DbExecutor } from "@plugins/database/server";
import {
  NotedRecordSchema,
  type NotedRecord,
} from "@plugins/auth/plugins/privileged-access/plugins/noted/plugins/record/core";
import { conversationIdKind } from "@plugins/tasks/plugins/task-ids/core";
import { notedIdKind } from "../../core";
import { _privilegedNoted } from "./tables";

/**
 * Keep one Noted record main's drain handed over. Idempotent: the same call
 * noted at the same instant in the same session is one row.
 *
 * `data` is parsed here, loudly: a record the schema rejects is a writer's
 * bug, which the drain files as a crash report.
 */
export async function recordNoted(
  exec: DbExecutor,
  entry: { data: unknown; occurredAt: number; checkout: string },
): Promise<void> {
  const record: NotedRecord = NotedRecordSchema.parse(entry.data);
  await exec
    .insert(_privilegedNoted)
    .values({
      id: notedIdKind.mint(),
      at: new Date(entry.occurredAt),
      permission: record.permission,
      call: record.call,
      subject: record.subject,
      reason: record.reason,
      scope: JSON.stringify(record.scope),
      // A session no app launched carries none; one that is not a
      // conversation id is a writer's bug, refused by parse.
      conversationId:
        record.conversationId === null
          ? null
          : conversationIdKind.parse(record.conversationId),
      sessionId: record.sessionId,
      agentId: record.agentId,
      checkout: entry.checkout,
    })
    .onConflictDoNothing();
}
