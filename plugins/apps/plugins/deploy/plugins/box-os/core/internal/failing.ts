import { z } from "zod";
import { BOX_OS_SCOPES, BoxOsFactsSchema, type BoxOsRead } from "./facts";

/** A probe that answered: the facts, what they are judged against, and when (epoch ms). */
export const BoxOsReadingSchema = z.object({
  checkedAt: z.number(),
  facts: BoxOsFactsSchema,
  scope: z.enum(BOX_OS_SCOPES),
});
export type BoxOsReading = z.infer<typeof BoxOsReadingSchema>;

/**
 * Set while the newest probe could not read the box: a failed check says
 * nothing about the box, so it must not erase what the last good one said.
 */
export const BoxOsFailingSchema = z.object({
  /** When the first probe of this run of failures failed (epoch ms). */
  since: z.number(),
  /** The last probe that answered; null when none ever did. */
  lastGood: BoxOsReadingSchema.nullable(),
});
export type BoxOsFailing = z.infer<typeof BoxOsFailingSchema>;

interface Probed {
  checkedAt: Date;
  read: BoxOsRead;
  failing: BoxOsFailing | null;
}

/** The last reading a stored row holds: its own, or the one its failures kept. */
export function lastReading(row: Probed): BoxOsReading | null {
  return row.read.kind === "read"
    ? {
        checkedAt: row.checkedAt.getTime(),
        facts: row.read.facts,
        scope: row.read.scope,
      }
    : (row.failing?.lastGood ?? null);
}

/** The `failing` to store with a new probe, given the row it replaces. */
export function nextFailing(
  read: BoxOsRead,
  prev: Probed | null,
  now: number,
): BoxOsFailing | null {
  if (read.kind === "read") return null;
  if (prev === null) return { since: now, lastGood: null };
  return {
    since:
      prev.read.kind === "read"
        ? now
        : (prev.failing?.since ?? prev.checkedAt.getTime()),
    lastGood: lastReading(prev),
  };
}

type Unreadable = Extract<BoxOsRead, { kind: "unreadable" }>;

/** What a failed check means, for a person: the raw answer is only ever `technical`. */
export interface BoxOsFailureWords {
  /** One short sentence: the row's own line. */
  text: string;
  /** What `text` leaves out, for the opened row. */
  note: string | null;
  technical: string | null;
}

/**
 * A failed check in plain words, from its KIND, never from what the box
 * printed. A missing setup step is already a sentence saying what to do.
 */
export function boxOsFailureWords(read: Unreadable): BoxOsFailureWords {
  switch (read.reason) {
    case "stand-in":
    case "host-unpinned":
    case "no-inspect-key":
      return { text: read.message, note: null, technical: null };
    case "ssh-failed":
      return {
        text:
          read.sshFailure === "auth"
            ? "The server refused equin's login."
            : read.sshFailure === "host-key-mismatch"
              ? "The server's identity changed since equin last connected, so equin did not log in."
              : "equin could not connect to the server.",
        note: null,
        technical: read.message,
      };
    case "probe-failed":
      return {
        text: "The last check did not finish.",
        note: "equin reached the server, but the check gave no usable answer. This does not mean the server has a problem.",
        technical: read.message,
      };
  }
}
