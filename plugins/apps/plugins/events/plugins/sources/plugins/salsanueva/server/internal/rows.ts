import { z } from "zod";
import { NonRetryableError } from "@plugins/infra/plugins/jobs/server";
import { parseCourseInstant } from "./instant";

// The wire shape of `GET /wp-json/v1/blb/courses`, as the school actually serves
// it: one object per DATED OCCURRENCE of a course, not one per course.
//
// Two levels, read differently. The ENVELOPE is strict: a changed one parks the
// source. Each ENTRY is read on its own, so one the school typed badly costs
// that entry and not the other eight hundred — see `readCourses`.
//
// Only the fields something here reads are declared: a field nobody uses must
// not be able to make a course unreadable.

/**
 * A label the school leaves off a course it has not classified: the key absent,
 * `null`, or empty. One absence downstream, `null`, so every reader has to say
 * what it does with it.
 */
const unstatedLabel = z
  .string()
  .nullish()
  .transform((label) => (label ? label : null));

/**
 * A field an event can do without. Its absence is written four ways: no key,
 * `null`, `false` (WordPress's answer for a missing attachment) or empty.
 */
function omittable<T extends z.ZodType>(schema: T) {
  return z
    .union([schema, z.literal(false)])
    .nullish()
    .transform((value) => (value ? value : undefined))
    .optional();
}

const courseInstant = z.string().superRefine((text, ctx) => {
  try {
    parseCourseInstant(text);
  } catch (err) {
    if (!(err instanceof NonRetryableError)) throw err;
    ctx.addIssue({ code: "custom", message: err.message });
  }
});

export const CourseRowSchema = z.object({
  /** ISO instant carrying the school's own UTC offset, e.g. `2026-08-31T19:00:00+0200`. */
  start: courseInstant,
  /** `Adulte` / `Enfant`. */
  type: z.string(),
  /** The dance family. `null` on a course the school left unclassified. */
  activity: unstatedLabel,
  /** What a course is called when nothing else is stated, so never empty. */
  sub_activity: z.string().min(1),
  /** `null` on a course the school left unclassified. */
  course_level: unstatedLabel,
  /** Local calendar day, `YYYY-MM-DD`. Redundant with `start`, and the school's own key. */
  course_date: z.iso.date(),
  /** Local wall clock, `HH:MM`. */
  course_start: z.string(),
  /** Minutes. */
  course_duration: z.number().int().positive(),
  /** The studio room. One course keeps one room, so it is part of a series' identity. */
  classroom: z.string(),
  location: z.object({
    /** The studio, e.g. `SalsaNueva 20è`. The `location_name` filter's value. */
    name: z.string(),
    address: omittable(z.string()),
  }),
  /** Absent on a course with no teacher named yet. */
  coachs: omittable(z.array(z.object({ name: z.string() }))),
  /** Marketing copy, HTML, shared by every occurrence of a course. */
  description: omittable(z.string()),
  image: omittable(z.string()),
});

export type CourseRow = z.infer<typeof CourseRowSchema>;

/**
 * The envelope.
 *
 * `data` is optional because a window the schedule does not cover comes back as
 * `{"success":true,"code":"schedules_found"}` with no `data` key at all — the
 * honest "no courses", and NOT an error.
 */
export const CoursesResponseSchema = z.object({
  success: z.boolean(),
  code: z.string(),
  data: z.array(z.unknown()).optional(),
});

/** An entry that is not a course this source can place on a calendar. */
export interface UnreadableEntry {
  /** What the entry does say about itself, for a person to find it on the school's page. */
  label: string;
  /** The fields refused and why, e.g. `start: Unreadable course start: "soon"`. */
  problem: string;
}

export interface CoursesRead {
  rows: CourseRow[];
  unreadable: UnreadableEntry[];
}

const text = z.string().optional().catch(undefined);
const EntryLabelSchema = z
  .object({
    activity: text,
    sub_activity: text,
    course_level: text,
    classroom: text,
    course_start: text,
  })
  .catch({});

function describeEntry(entry: unknown): string {
  const said = EntryLabelSchema.parse(entry);
  const parts = [
    said.activity,
    said.sub_activity,
    said.course_level,
    said.classroom,
    said.course_start,
  ].filter((part) => part !== undefined && part !== "");
  return parts.length === 0 ? "an entry with no name" : parts.join(" · ");
}

/**
 * Read the entries one by one, setting aside the ones that cannot be read.
 *
 * Set aside, never dropped: the caller reports `unreadable` and declares the
 * read partial, because a course missing from a full answer is one the engine
 * marks as gone.
 *
 * Throws when the school has changed its format rather than typed a course badly:
 * - most entries cannot be read; or
 * - not one course states its dance, or its level. Both may be missing from a
 *   course, but missing from all of them is a renamed field, and reading that as
 *   "nobody says" would change every course's identity and retire every event.
 */
export function readCourses(entries: readonly unknown[]): CoursesRead {
  const rows: CourseRow[] = [];
  const unreadable: UnreadableEntry[] = [];
  for (const entry of entries) {
    const parsed = CourseRowSchema.safeParse(entry);
    if (parsed.success) {
      rows.push(parsed.data);
      continue;
    }
    unreadable.push({
      label: describeEntry(entry),
      problem: parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "entry"}: ${issue.message}`)
        .join("; "),
    });
  }
  if (unreadable.length > rows.length) {
    throw new NonRetryableError(
      `Courses API did not match the expected shape: ${unreadable.length} of its ` +
        `${entries.length} entries could not be read. First: ` +
        `${unreadable[0]!.label} (${unreadable[0]!.problem})`,
    );
  }
  for (const field of ["activity", "course_level"] as const) {
    if (rows.length > 0 && rows.every((row) => row[field] === null)) {
      throw new NonRetryableError(
        `Courses API did not match the expected shape: none of its ` +
          `${rows.length} courses states "${field}"`,
      );
    }
  }
  return { rows, unreadable };
}
