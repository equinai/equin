import { z } from "zod";
import { dateChrono, defineScheduler, Rating, type Grade } from "ts-fsrs";
import {
  schedulerDesiredRetentionMiddleware,
  schedulerMaximumIntervalMiddleware,
} from "ts-fsrs/middlewares";
import { FSRS7_DEFAULT_WEIGHTS, FSRS7Model } from "ts-fsrs/models/fsrs-7";
import { roundIdKind, type RoundId } from "./id-kinds";

/**
 * The scheduler: FSRS (research/2026-12-11-apps-flashcards-fsrs.md), through
 * ts-fsrs's FSRS-7 model with its default weights. Each card keeps its own
 * memory (stability, difficulty), so a card that was hard to learn comes back
 * more often; it is ready again once its predicted recall falls to
 * `TARGET_RETENTION`. No due counts, no streaks, no timers: a card is either
 * resting or ready, and a round asks what the user chose.
 */

/**
 * How the user answered one card: red (`wrong`), yellow (`shaky`: right but
 * effortful) or green (`right`). `far` ("not soon") is no longer offered by
 * the round screen; logged answers still hold it, and it rates as `right`.
 */
export const ANSWERS = ["wrong", "shaky", "right", "far"] as const;
export type Answer = (typeof ANSWERS)[number];

/** Each answer as the user reads it, on the buttons and wherever an answer is named. */
export const ANSWER_NAMES: Record<Answer, string> = {
  wrong: "Again",
  shaky: "Shaky",
  right: "Good",
  far: "Not soon",
};

/** The answers the round screen offers, in button order. */
export const OFFERED_ANSWERS = ["wrong", "shaky", "right"] as const;

/** The recall a card is scheduled to have when it is next ready. */
export const TARGET_RETENTION = 0.9;

const GRADE: Record<Answer, Grade> = {
  wrong: Rating.Again,
  shaky: Rating.Hard,
  right: Rating.Good,
  far: Rating.Good,
};

const DAY_MS = 24 * 60 * 60 * 1000;

const scheduler = defineScheduler({ model: FSRS7Model, chrono: dateChrono })
  .use(schedulerDesiredRetentionMiddleware)
  .use(schedulerMaximumIntervalMiddleware)
  .create({
    config: {
      weights: FSRS7_DEFAULT_WEIGHTS,
      fractionalDays: true,
      desiredRetention: TARGET_RETENTION,
    },
  });
type LibCard = ReturnType<typeof scheduler.newCard>;

/** A card's FSRS state as stored (`flashcards_memory.fsrs`): the model's card, times in epoch ms. */
export const FsrsStateSchema = z.object({
  stability: z.number(),
  stabilityFast: z.number(),
  difficulty: z.number(),
  state: z.number().int(),
  scheduleStatus: z.string(),
  /** When it is ready again (epoch ms). */
  dueAt: z.number(),
  lastReviewAt: z.number().nullable(),
});
export type FsrsState = z.infer<typeof FsrsStateSchema>;

function toLib(s: FsrsState): LibCard {
  return {
    ...s,
    dueAt: new Date(s.dueAt),
    lastReviewAt: s.lastReviewAt === null ? null : new Date(s.lastReviewAt),
  } as LibCard;
}

function fromLib(c: LibCard): FsrsState {
  const date = (d: unknown, what: string): number => {
    if (!(d instanceof Date))
      throw new Error(`flashcards: ts-fsrs gave a ${what} that is not a Date`);
    return d.getTime();
  };
  return FsrsStateSchema.parse({
    ...c,
    dueAt: date(c.dueAt, "dueAt"),
    lastReviewAt:
      c.lastReviewAt === null || c.lastReviewAt === undefined
        ? null
        : date(c.lastReviewAt, "lastReviewAt"),
  });
}

/** What is known of one card in one direction (`flashcards_memory`). */
export const MemorySchema = z.object({
  fsrs: FsrsStateSchema,
  /** The answer that last rated it. */
  lastAnswer: z.enum(ANSWERS),
  /** Epoch ms. */
  lastAnsweredAt: z.number(),
  /** The round it was last missed in (every mode asks the last round's misses first). */
  lastMissedRoundId: roundIdKind.schema.nullable(),
});
export type Memory = z.infer<typeof MemorySchema>;

/** A card's FSRS state after `answer` at `at` (`prev` null: never rated in this direction). */
export function rate(
  prev: FsrsState | null,
  answer: Answer,
  at: Date,
): FsrsState {
  // Never before its last review: a screen's clock (read once) or another
  // machine's can trail a rating made since, and FSRS refuses negative time.
  const now =
    prev?.lastReviewAt != null && prev.lastReviewAt > at.getTime()
      ? new Date(prev.lastReviewAt)
      : at;
  const card = prev === null ? scheduler.newCard({ now }) : toLib(prev);
  return fromLib(scheduler.review({ card, grade: GRADE[answer], now }).card);
}

/**
 * The card's memory after an answer that rates it — a card's first answer in
 * a round, or a change of that answer. A wrong one remembers the round, so
 * the deck's next round asks it first.
 */
export function nextMemory(
  prev: Memory | null,
  ev: { answer: Answer; roundId: RoundId; at: Date },
): Memory {
  return {
    fsrs: rate(prev?.fsrs ?? null, ev.answer, ev.at),
    lastAnswer: ev.answer,
    lastAnsweredAt: ev.at.getTime(),
    lastMissedRoundId:
      ev.answer === "wrong" ? ev.roundId : (prev?.lastMissedRoundId ?? null),
  };
}

/**
 * How long a card rests after `answer`, as its button says it (ms; null for
 * wrong: it comes back in the round). `rates`: whether this answer rates the
 * card (its first in the round, or a change of that one); one that does not
 * leaves the rest the rating set (`memory` is then the card's as it stands).
 */
export function restAfter(
  memory: Memory | null,
  answer: Answer,
  rates: boolean,
  now: Date,
): number | null {
  if (answer === "wrong") return null;
  if (rates)
    return rate(memory?.fsrs ?? null, answer, now).dueAt - now.getTime();
  if (memory === null)
    throw new Error("flashcards: a card answered in this round has a memory");
  return Math.max(0, memory.fsrs.dueAt - now.getTime());
}

/** A rest in words, as the buttons say it: "1 hour" … "20 hours", "1 day" … "6 days", "2 weeks", "3 months", "2 years". */
export function restLabel(ms: number): string {
  const hours = ms / (60 * 60 * 1000);
  if (hours < 1) return "under an hour";
  if (hours < 23.5) return plural(Math.round(hours), "hour");
  const days = ms / DAY_MS;
  if (days < 6.5) return plural(Math.round(days), "day");
  if (days < 30) return plural(Math.round(days / 7), "week");
  if (days < 365) return plural(Math.round(days / 30.4), "month");
  return plural(Math.round(days / 365), "year");
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** Whether the card's rest is over. */
export function isReady(m: Memory, now: Date): boolean {
  return m.fsrs.dueAt <= now.getTime();
}

/** The card's predicted recall now, 0 to 1 (FSRS's forgetting curve). */
export function recallNow(m: Memory, now: Date): number {
  const from = m.fsrs.lastReviewAt ?? m.lastAnsweredAt;
  const elapsedDays = Math.max(0, (now.getTime() - from) / DAY_MS);
  return scheduler.model.forgettingCurve(toLib(m.fsrs), elapsedDays);
}

/** Whether the card counts as known on the progress bars: its last rating was not a miss. */
export const isKnown = (m: Pick<Memory, "lastAnswer">): boolean =>
  m.lastAnswer !== "wrong";
