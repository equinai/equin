import type { PgTable } from "drizzle-orm/pg-core";

// Module-load-time registry of per-event trigger tables. Populated by
// `defineTriggerEvent`. To act across every event's table, use
// `trigger-tables.ts` (one statement over all of them), never a loop over this.
// Action/job registration lives in `@plugins/infra/plugins/jobs/server`.
export const triggerTableRegistry = new Map<string, PgTable>();

// Every trigger table this process has CONSTRUCTED (`defineTriggerEvent` ran),
// registered or not. A process that never runs the register phase (a test)
// still emits through these tables — an event's dispatch reads the table its
// own definition built — so this, not `triggerTableRegistry`, is the set an
// emit in that process can match rows in.
export const definedTriggerTables = new Set<PgTable>();
