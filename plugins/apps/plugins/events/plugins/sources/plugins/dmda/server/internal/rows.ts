import { z } from "zod";
import type { EventDate } from "@plugins/apps/plugins/events/plugins/event-date/core";
import {
  readEntries,
  type EntriesRead,
} from "@plugins/apps/plugins/events/plugins/events-core/server";
import { NonRetryableError } from "@plugins/infra/plugins/jobs/server";
import { DMDA_ORIGIN } from "../../core";
import { parseFrenchVisitDate } from "./french-date";

// The wire shape of `GET /api/front/visits`, as the site actually serves it.
//
// `date` may be missing because it genuinely is: one live row (id 1394,
// "Bourse de Commerce") carries no `date` key at all. That is not a defensive
// guess — it is the observed contract, and the difference between "no date
// published" and "a date we could not read" is exactly what keeps this source
// type from emptying itself on a format change. See `readVisits`.
//
// Only the fields something here reads are declared: a field nobody uses must
// not be able to make a visit unreadable.

export const VisitRowSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  date: z.string().nullish(),
  location: z.string().nullish(),
  picture: z.string().nullish(),
  /** Site-relative. */
  url: z.string().refine((url) => URL.canParse(url, DMDA_ORIGIN), {
    message: "not a URL",
  }),
});

export type VisitRow = z.infer<typeof VisitRowSchema>;

/** One visit, with its published date already read. */
export interface Visit {
  row: VisitRow;
  /** `null` when the site publishes none. */
  date: EventDate | null;
}

/**
 * One page of the listing, its entries still unread. `done` is the site's own
 * end-of-list signal and the only thing that says we have the whole set — which
 * is why `probe` treats running out of pages without it as a failure rather than
 * a shorter answer.
 */
export const VisitPageSchema = z.object({
  visits: z.array(z.unknown()),
  done: z.boolean(),
  /**
   * Coerced: the site echoes the query parameter back verbatim, so this arrives
   * as the STRING `"1"` and a strict `z.number()` rejects every page. Nothing
   * here reads it — `done` is what ends the loop — but it stays in the schema so
   * a shape change is still loud.
   */
  page: z.coerce.number().int(),
});

/**
 * Read the whole listing's entries one by one (`readEntries`: an unreadable one
 * is set aside, and most of them unreadable throws).
 *
 * Also throws when several visits are listed and not one states a date. One
 * dateless visit is ordinary; all of them is a renamed field, and reading that
 * as "none has a date" would retire every event.
 */
export function readVisits(
  entries: readonly unknown[],
  today: Date,
): EntriesRead<Visit> {
  const read = readEntries(entries, {
    what: "Visits API",
    labelKeys: ["title", "date"],
    read: (entry): Visit => {
      const row = VisitRowSchema.parse(entry);
      return {
        row,
        date: row.date == null ? null : parseFrenchVisitDate(row.date, today),
      };
    },
  });
  if (read.rows.length > 1 && read.rows.every((visit) => visit.date === null)) {
    throw new NonRetryableError(
      `Visits API did not match the expected shape: none of its ` +
        `${read.rows.length} visits states "date"`,
    );
  }
  return read;
}
