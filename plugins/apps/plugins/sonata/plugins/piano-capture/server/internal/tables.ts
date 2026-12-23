import { index } from "drizzle-orm/pg-core";
import { defineEntity } from "@plugins/infra/plugins/entities/server";
import { pianoSessionsEntityRef } from "../../core";

// An index of the recorder's files, rebuilt from them (`machine/internal/ingest.ts`).
const sessions = defineEntity(pianoSessionsEntityRef, {
  primaryKey: "id",
  indexes: (t) => [
    index("sonata_piano_sessions_started_idx").on(t.startedAt.desc(), t.id),
  ],
});

export const _pianoSessions = sessions.table;
