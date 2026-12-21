import { nullable, type FieldsRecord } from "@plugins/fields/core";
import { dateField } from "@plugins/fields/plugins/date/plugins/config/core";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import { defineIdKind, idKindField } from "@plugins/ids/core";
import { entityRef } from "@plugins/infra/plugins/entities/core";
import {
  liveCollection,
  type LiveRowsCollection,
} from "@plugins/network/plugins/live/core";
import { conversationIdKind } from "@plugins/tasks/plugins/task-ids/core";

/** One Noted permission (`privileged_noted.id`): a guard bypass an agent used. */
export const notedIdKind = defineIdKind({
  prefix: "pno",
  label: "Noted permission",
});

/** How long a Noted line is kept, and the most rows kept whatever their age. */
export const NOTED_TTL_DAYS = 90;
export const NOTED_MAX_ROWS = 100_000;

/**
 * `privileged_noted`: one row per thing an agent did on its own word (the
 * Noted level). The columns a later Noted grant of any permission fills the
 * same way: the permission, the one call, the line read, the reason, who.
 */
export const notedFields = {
  id: idKindField(notedIdKind),
  at: dateField({ label: "When", filterable: false }),
  /** `guard.<guard name>`: what the list groups and counts by. */
  permission: textField({ label: "Permission" }),
  /** The bypass id, `<guard>#<hash of the call>`. */
  call: textField({ label: "Call id" }),
  /** What was let through, one line. */
  subject: textField({ label: "Call", primary: true }),
  reason: textField({ label: "Reason" }),
  /** The permission's scope, canonical JSON (`{ call, tool, cwd }`). */
  scope: textField(),
  /** No FK: the record outlives the conversation. Null in a session no app launched. */
  conversationId: nullable(
    idKindField(conversationIdKind, { label: "Conversation" }),
  ),
  sessionId: textField({ label: "Session" }),
  /** A subagent's id; null for the conversation's own agent. */
  agentId: nullable(textField({ label: "Subagent" })),
  /** The checkout the hook ran in (a worktree's name). */
  checkout: textField({ label: "Checkout" }),
} satisfies FieldsRecord;

export const privilegedNotedEntityRef = entityRef(
  "privileged_noted",
  notedFields,
);

/** The Noted log, newest first. Main-only (excluded from forks). */
export const privilegedNoted = liveCollection("privileged-access.noted", {
  // Its list's DataView surface: grouping and counts run in SQL.
  scopedColumns: true,
  from: privilegedNotedEntityRef,
  pick: [
    "at",
    "permission",
    "subject",
    "reason",
    "conversationId",
    "agentId",
    "checkout",
  ],
  carry: { pick: ["id", "call"] },
  id: "id",
  sortable: ["at"],
  default: { orderBy: [["at", "desc"]], limit: 100 },
  maxLimit: 500,
});
export type PrivilegedNotedRow =
  typeof privilegedNoted extends LiveRowsCollection<infer R> ? R : never;
