import { defineServerContribution } from "@plugins/framework/plugins/server-core/core";
import type { OutboxEntry } from "@plugins/reports/plugins/outbox/plugins/file/core";

/**
 * An outbox entry kind that is NOT a report: main's drain hands every entry
 * of `kind` to `record` instead of `recordReport`. For a record a process
 * with no server must get to main (the guard hook's bypass notes) that is not
 * a problem to investigate, so it must not enter the reports funnel — while
 * still riding the outbox's one directory, cap, single drainer and
 * "kind not merged yet" wait.
 *
 * `record` runs on main only, once per entry in the common case and again
 * when a pass was cut between recording and deleting the file: make it
 * idempotent. A throw files the entry as a crash report and deletes it, like
 * a report whose payload its kind rejects.
 */
export interface OutboxConsumerSpec {
  /** The entry kind claimed. Never a registered `ReportKind`'s. */
  kind: string;
  /** What the records are, for the docs. */
  description: string;
  record(entry: OutboxEntry): Promise<void>;
}

export const OutboxConsumer = defineServerContribution<OutboxConsumerSpec>(
  "report-outbox-consumer",
  {
    docLabel: (c) => c.kind,
    partial: {
      reason:
        "read by the outbox's drain, which runs on main's backend alone: a host without the drain never receives an entry to hand over",
    },
  },
);

/** The consumer claiming `kind`, if a plugin of this composition declares one. */
export function outboxConsumerOf(kind: string): OutboxConsumerSpec | undefined {
  const claims = OutboxConsumer.getContributions().filter(
    (c) => c.kind === kind,
  );
  if (claims.length > 1)
    throw new Error(
      `report outbox: ${claims.length} consumers claim the entry kind "${kind}"`,
    );
  return claims[0];
}
