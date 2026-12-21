import { index, uniqueIndex } from "drizzle-orm/pg-core";
import {
  defineEntity,
  defaultNow,
} from "@plugins/infra/plugins/entities/server";
import { privilegedNotedEntityRef } from "../../core";

// The Noted log: one row per guard bypass an agent used, drained from the
// report outbox on main (record.ts). Main's own: excluded from forks
// (machine/). Bounded by retention.ts (age and a row cap) and by the writer's
// text bounds.
const noted = defineEntity(privilegedNotedEntityRef, {
  primaryKey: "id",
  columns: { at: { default: defaultNow() } },
  indexes: (t) => [
    // The list's default order and its keyset pages.
    index("privileged_noted_at_idx").on(t.at.desc(), t.id),
    // Grouping and counting by permission.
    index("privileged_noted_permission_idx").on(t.permission, t.at.desc()),
    // One row per noted call: a drain pass cut between recording an entry and
    // deleting its file records it again, and lands here.
    uniqueIndex("privileged_noted_once_idx").on(t.sessionId, t.call, t.at),
  ],
});

// drizzle-kit schema-glob discovery.
export const _privilegedNoted = noted.table;
