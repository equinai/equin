import { desc, lt } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { defineRetention } from "@plugins/infra/plugins/retention/server";
import { NOTED_MAX_ROWS, NOTED_TTL_DAYS } from "../../core";
import { _privilegedNoted } from "./tables";

/**
 * The Noted log keeps NOTED_TTL_DAYS, and never more than NOTED_MAX_ROWS: how
 * often agents bypass is the thing this table exists to measure, so its rate
 * is not known ahead. The nightly sweep first drops everything older than the
 * NOTED_MAX_ROWS-th newest row, then what aged out.
 */
export const notedRetention = defineRetention({
  table: _privilegedNoted,
  column: "at",
  ttlDays: NOTED_TTL_DAYS,
  beforeSweep: async () => {
    const t = _privilegedNoted;
    const [oldestKept] = await db
      .select({ at: t.at })
      .from(t)
      .orderBy(desc(t.at))
      .offset(NOTED_MAX_ROWS - 1)
      .limit(1);
    // Fewer than the cap: nothing to drop on count.
    if (oldestKept === undefined) return;
    await db.delete(t).where(lt(t.at, oldestKept.at));
  },
});
