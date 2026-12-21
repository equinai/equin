import { db } from "@plugins/database/server";
import { NOTED_OUTBOX_KIND } from "@plugins/auth/plugins/privileged-access/plugins/noted/plugins/record/core";
import { OutboxConsumer } from "@plugins/reports/plugins/outbox/plugins/consumer/server";
import { recordNoted } from "./record";

/** Main's drain hands every Noted entry here, never to the reports engine. */
export const notedConsumer = OutboxConsumer({
  kind: NOTED_OUTBOX_KIND,
  description:
    "Noted permissions (guard bypasses an agent used), kept in privileged_noted",
  record: (entry) =>
    recordNoted(db, {
      data: entry.data,
      occurredAt: entry.occurredAt,
      checkout: entry.writer.checkout,
    }),
});
