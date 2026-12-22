import { NonRetryableError } from "@plugins/infra/plugins/jobs/server";
import {
  isRealWallClock,
  wallClockToInstant,
} from "@plugins/packages/plugins/wall-clock/core";
import type { EventDate } from "@plugins/apps/plugins/events/plugins/event-date/core";

// `"Dimanche 09 Août à 10h00"` → an exact UTC instant.
//
// This is the ONLY interesting part of this source type, because it is the only
// field the site does not already hand us structured. Two things make it real
// work rather than a `Date` constructor call:
//
//  1. **There is no year.** The site publishes a weekday, a day, a month and a
//     time, and nothing else — not in the list API, not in the detail page's
//     Schema.org block (whose `startDate` is empty). The weekday is what closes
//     the gap: `Dimanche 09 Août` is 2026 and not 2027, because 2027-08-09 is a
//     Monday. So the weekday is not decoration to skip past — it is the year.
//
//  2. **The time is Paris wall-clock, and `startsAt` is a UTC instant.** August
//     is UTC+2 and November is UTC+1, so reading `10h00` as UTC puts every
//     summer walk two hours early. The conversion is
//     `packages/wall-clock`'s job, not this file's.
//
// Pure and `Date`-injected so the whole thing is unit-testable without a clock.

const PARIS = "Europe/Paris";

/** 1-based, matching `WallClock#month`. */
const MONTHS: Readonly<Record<string, number>> = {
  janvier: 1,
  février: 2,
  mars: 3,
  avril: 4,
  mai: 5,
  juin: 6,
  juillet: 7,
  août: 8,
  septembre: 9,
  octobre: 10,
  novembre: 11,
  décembre: 12,
};

/** Sunday-first, because this is compared against `Date#getUTCDay`. */
const WEEKDAYS_FR = [
  "dimanche",
  "lundi",
  "mardi",
  "mercredi",
  "jeudi",
  "vendredi",
  "samedi",
] as const;

/**
 * `Weekday DD Month à HHhMM` — the only shape all 17 live rows use. Deliberately
 * strict: a site that starts publishing a second shape must be named here rather
 * than have its rows quietly vanish one at a time.
 */
const PATTERN =
  /^(\p{L}+)\s+(\d{1,2})\s+(\p{L}+)\s+à\s+(\d{1,2})\s*h\s*(\d{2})$/u;

/**
 * The years a listed date may belong to, relative to today's: last year (the
 * site leaves a walk up for a while after it runs, so a December one is still
 * listed in January) up to two years ahead.
 *
 * Four, so that the weekday decides alone: a calendar day moves by one or two
 * weekdays a year, at most five over three years, so no two of the four share
 * one. A past walk is therefore read as past, never as a date that cannot be read.
 */
const YEAR_OFFSETS = [-1, 0, 1, 2] as const;

/**
 * Parse one published visit date.
 *
 * Throws `NonRetryableError` on anything it cannot read — never a `null` a
 * caller could drop on the floor. `readVisits` turns the throw into an entry set
 * aside and named, or, when most dates throw, into a parked source: a site that
 * changes its date format must not empty it.
 */
export function parseFrenchVisitDate(text: string, today: Date): EventDate {
  const normalized = text.normalize("NFC").trim().toLowerCase();
  const match = PATTERN.exec(normalized);
  if (match === null) {
    throw new NonRetryableError(`Unreadable visit date: "${text}"`);
  }

  const [, weekdayName, dayText, monthName, hourText, minuteText] = match;
  const month = MONTHS[monthName!];
  if (month === undefined) {
    throw new NonRetryableError(
      `Unknown French month "${monthName}" in visit date: "${text}"`,
    );
  }
  const weekday = WEEKDAYS_FR.indexOf(
    weekdayName as (typeof WEEKDAYS_FR)[number],
  );
  if (weekday === -1) {
    throw new NonRetryableError(
      `Unknown French weekday "${weekdayName}" in visit date: "${text}"`,
    );
  }

  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (hour > 23 || minute > 59) {
    throw new NonRetryableError(`Impossible time in visit date: "${text}"`);
  }

  for (const offset of YEAR_OFFSETS) {
    const year = today.getUTCFullYear() + offset;
    // Pre-checked rather than caught: `wallClockToInstant` throws on 30 February,
    // and a candidate year that does not have the published day is an ordinary
    // "try the next year", not an error.
    if (!isRealWallClock({ year, month, day })) continue;
    // The weekday of the published CIVIL date — not of the resolved instant,
    // which for an evening event can fall on the previous UTC day. `Date.UTC`
    // stays 0-based, unlike `WallClock#month`.
    if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() !== weekday) {
      continue;
    }

    const startsAt = wallClockToInstant(
      { year, month, day, hour, minute },
      PARIS,
    );
    return { kind: "once", startsAt };
  }

  throw new NonRetryableError(
    `No plausible year for visit date "${text}" — no ${weekdayName} falls on ${dayText} ${monthName} in the years around ${today.getUTCFullYear()}`,
  );
}
