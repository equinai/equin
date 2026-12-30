import {
  integer,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { parsedJson } from "@plugins/database/plugins/sql-column/server";
import { ReadResultSchema } from "../../core";

/**
 * What equin counted against its counted meters: one row per (meter, period).
 * `count_key` (`<meter>@<period key>`) is the counting upsert's conflict
 * target; `meter` is `<service>.<meter>`, `period_key` the period's key
 * (`YYYY-MM`, `YYYY-MM-DD`, `all`). Additive: concurrent calls sum, and a
 * blocking quota's upsert refuses the increment that would pass its limit.
 * `last_counted_at` is when the latest units were counted — a write stamp,
 * not a derived `updated_at`.
 */
export const _billingCounts = pgTable(
  "billing_counts",
  {
    countKey: text("count_key").primaryKey(),
    meter: text("meter").notNull(),
    periodKey: text("period_key").notNull(),
    units: integer("units").notNull(),
    lastCountedAt: timestamp("last_counted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("billing_counts_meter_period_idx").on(t.meter, t.periodKey)],
);

/**
 * The live meters the user marked "I don't use this", one row each: never
 * read, out of every total. Taking it back deletes the row. `meter` is
 * `<service>.<meter>`.
 */
export const _billingNotHeld = pgTable("billing_not_held", {
  meter: text("meter").primaryKey(),
  markedAt: timestamp("marked_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * What each read of a live meter answered (`billing.read-meter`): a reading,
 * or why there was none — a failure is the meter's state, never a zero.
 * `meter` is `<service>.<meter>`. Kept: every meter's newest read, plus its
 * last read of each earlier UTC day (each write drops the same day's older
 * reads) for a year — a few hundred rows per meter at most.
 */
export const _billingReadings = pgTable(
  "billing_readings",
  {
    meter: text("meter").notNull(),
    result: parsedJson("result", ReadResultSchema).notNull(),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.meter, t.readAt] })],
);
