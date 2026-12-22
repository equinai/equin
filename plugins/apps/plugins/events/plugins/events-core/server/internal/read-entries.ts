import { z } from "zod";
import { NonRetryableError } from "@plugins/infra/plugins/jobs/server";

// How a source type reads a LIST its upstream publishes: entry by entry.
//
// Parsing the list as a whole (`z.array(RowSchema)`) lets one entry somebody
// typed badly stop every other one from being read, which is how 20 odd entries
// out of 854 stopped the SalsaNueva source (report-1797931961-cn79gn). So the
// envelope around the list stays strict, `z.array(z.unknown())`, and its entries
// come through here.

/** An entry that could not be read as an event. */
export interface UnreadableEntry {
  /** What the entry does say about itself, for a person to find it upstream. */
  label: string;
  /** What was refused and why, e.g. `start: Unreadable course start: "soon"`. */
  problem: string;
}

export interface EntriesRead<T> {
  rows: T[];
  /** Hand it back on `SourceExtraction.unreadable`; the engine does the rest. */
  unreadable: UnreadableEntry[];
}

const Labelled = z.record(z.string(), z.unknown()).catch({});

function describeEntry(entry: unknown, labelKeys: readonly string[]): string {
  const said = Labelled.parse(entry);
  const parts = labelKeys
    .map((key) => said[key])
    .filter((value) => typeof value === "string" || typeof value === "number")
    .map((value) => String(value).trim())
    .filter((part) => part !== "");
  return parts.length === 0 ? "an entry with no name" : parts.join(" · ");
}

/** Why `read` refused the entry, or a rethrow: anything else is our own bug. */
function problemOf(err: unknown): string {
  if (err instanceof z.ZodError) {
    return err.issues
      .map((issue) => `${issue.path.join(".") || "entry"}: ${issue.message}`)
      .join("; ");
  }
  if (err instanceof NonRetryableError) return err.message;
  throw err;
}

/**
 * Read a list's entries one by one, setting aside the ones that cannot be read.
 *
 * `read` answers one entry or throws: a `ZodError` (`Schema.parse`) or a
 * `NonRetryableError` (a date parser) says THIS entry is unreadable; any other
 * error propagates. Do every step that can refuse an entry inside it: a throw
 * later, in `extract`, stops the whole source again.
 *
 * Throws when more entries are unreadable than readable. That is a changed
 * format, not a few badly typed entries, and it must park the source.
 */
export function readEntries<T>(
  entries: readonly unknown[],
  opts: {
    /** What is being read, as the failure names it: `Visits API`. */
    what: string;
    /** The entry's own top-level keys that tell a person which one it is. */
    labelKeys: readonly string[];
    read: (entry: unknown) => T;
  },
): EntriesRead<T> {
  const rows: T[] = [];
  const unreadable: UnreadableEntry[] = [];
  for (const entry of entries) {
    try {
      rows.push(opts.read(entry));
    } catch (err) {
      const problem = problemOf(err);
      unreadable.push({ label: describeEntry(entry, opts.labelKeys), problem });
    }
  }
  if (unreadable.length > rows.length) {
    throw new NonRetryableError(
      `${opts.what} did not match the expected shape: ${unreadable.length} of its ` +
        `${entries.length} entries could not be read. First: ` +
        `${unreadable[0]!.label} (${unreadable[0]!.problem})`,
    );
  }
  return { rows, unreadable };
}

/** Each distinct unreadable entry once, however many times the list repeats it. */
function distinct(unreadable: readonly UnreadableEntry[]): string[] {
  return [...new Set(unreadable.map((e) => `${e.label} (${e.problem})`))];
}

/**
 * The unreadable entries as part of a probe's fingerprint. Without it, an entry
 * that arrives broken leaves the readable rows as they were, the run is a cache
 * hit, and nothing ever names the entry.
 */
export function unreadableKey(
  unreadable: readonly UnreadableEntry[],
): string[] {
  return distinct(unreadable).sort();
}

/** Enough to recognise the problem; a caveat is a sentence, not a dump. */
const MAX_NAMED = 5;

/** The first few items, and how many more there are. */
export function nameSome(items: readonly string[]): string {
  const rest = items.length - MAX_NAMED;
  const shown = items.slice(0, MAX_NAMED).join(", ");
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

/** The caveat the engine adds to a run whose source had unreadable entries. */
export function unreadableCaveat(
  unreadable: readonly UnreadableEntry[],
): string {
  return (
    `${unreadable.length} ${unreadable.length === 1 ? "entry" : "entries"} of this ` +
    `source could not be read: ${nameSome(distinct(unreadable))}. Until that is ` +
    `repaired, no event of this source is marked as gone, not even one its ` +
    `settings no longer select.`
  );
}
