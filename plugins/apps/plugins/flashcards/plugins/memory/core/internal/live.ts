import { z } from "zod";
import {
  deckReadSchema,
  CARDS_PER_DECK_MAX,
  cardIdKind,
  deckIdKind,
  FACES_MAX,
  NODES_PER_DECK_MAX,
  nodeIdKind,
  ROUND_MODES,
  ROUND_SIZE_MAX,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import { liveValue } from "@plugins/network/plugins/live/core";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import { roundIdKind } from "./id-kinds";
import { ANSWERS, MemorySchema } from "./scheduler";

/** The most answers one round logs (a missed card is asked until right). */
export const ANSWERS_PER_ROUND_MAX = 2000;

const FaceIds = cappedList(z.string().min(1), { max: FACES_MAX });

export const RoundSchema = z.object({
  id: roundIdKind.schema,
  deckId: deckIdKind.schema,
  mode: z.enum(ROUND_MODES),
  /** The direction the round asks in: the deck's when it started. */
  show: FaceIds,
  recall: FaceIds,
  seed: z.number().int(),
  /** The cards it asks, in order (before any miss sends one back). */
  items: cappedList(cardIdKind.schema, { max: ROUND_SIZE_MAX }),
  /** Epoch ms. */
  startedAt: z.number(),
  /** Epoch ms; null while it runs. A round whose queue empties is finished by its last answer. */
  finishedAt: z.number().nullable(),
});
export type Round = z.infer<typeof RoundSchema>;

/**
 * The card's memory in the round's direction before an answer took effect
 * (null: never answered in it) — where a change of that answer recomputes
 * its memory from. A change records the one of the answer it replaces.
 */
export const AnswerBeforeSchema = z.object({
  memory: MemorySchema.nullable(),
});
export type AnswerBefore = z.infer<typeof AnswerBeforeSchema>;

export const RoundAnswerSchema = z.object({
  seq: z.number().int().min(0),
  cardId: cardIdKind.schema,
  answer: z.enum(ANSWERS),
  /** The seq of the answer this one changes (`LoggedAnswer.amends`), or null. */
  amends: z.number().int().min(0).nullable(),
  /** Null for an answer logged before rounds recorded it: that answer cannot be changed. */
  before: AnswerBeforeSchema.nullable(),
  /** Epoch ms. */
  at: z.number(),
});
export type RoundAnswer = z.infer<typeof RoundAnswerSchema>;

export const RoundViewSchema = z.object({
  round: RoundSchema,
  /** Every answer given, in `seq` order. */
  answers: cappedList(RoundAnswerSchema, { max: ANSWERS_PER_ROUND_MAX }),
  /** The round's cards no longer in the deck (deleted while it ran): `roundState`'s `exists` is "not in here". */
  goneCardIds: cappedList(cardIdKind.schema, { max: ROUND_SIZE_MAX }),
  /**
   * Each round card's memory in the round's direction, now (a card never
   * answered in it is absent) — what its answers will do (`restAfter`).
   */
  memory: cappedList(
    z.object({ cardId: cardIdKind.schema, memory: MemorySchema }),
    { max: ROUND_SIZE_MAX },
  ),
});
export type RoundView = z.infer<typeof RoundViewSchema>;

/**
 * What a round read answers: the round, or that there is no such round. A
 * round is named by a URL — a stale link, a deleted round, a pasted id — so
 * "no such round" is an answer the page draws as not found, never a loader
 * crash.
 */
export const RoundReadSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("found"), view: RoundViewSchema }),
  z.object({ kind: z.literal("no-such-round") }),
]);
export type RoundRead = z.infer<typeof RoundReadSchema>;

/** The answer for an id that names no round (not a round id, or no row). */
export const NO_SUCH_ROUND = { kind: "no-such-round" } as const;

/**
 * One round as stored — its items, seed and answers — read live:
 * `useLive(flashcardsRound, { roundId })`. The queue is not stored: derive
 * it with `roundState(view.round, view.answers, id => !gone.has(id))`, the
 * same function the server checks each answer against (so a surface may
 * apply its own answer before the push lands). An id that names no round
 * answers `no-such-round`.
 */
export const flashcardsRound = liveValue("flashcards.round", {
  schema: RoundReadSchema,
  params: ["roundId"],
});

const TallySchema = z.object({
  known: z.number().int().min(0),
  total: z.number().int().min(0),
});

export const DeckProgressSchema = z.object({
  /** The deck's current direction (`directionKey`), which the counts are for. */
  direction: z.string(),
  /** Every section's bar: its cards and the cards under it, how many known (last rated shaky or right: `isKnown`). */
  sections: cappedList(TallySchema.extend({ nodeId: nodeIdKind.schema }), {
    max: NODES_PER_DECK_MAX,
  }),
  /** Every card of the deck. */
  deck: TallySchema,
  /**
   * The picked sections' cards in the deck's current direction: how many
   * were never answered in it, and how many are known.
   */
  picked: z.object({
    unseen: z.number().int().min(0),
    known: z.number().int().min(0),
  }),
  /** The deck's latest round still running (to resume), or null. Several may run at once. */
  openRoundId: roundIdKind.schema.nullable(),
});
export type DeckProgress = z.infer<typeof DeckProgressSchema>;

/**
 * One deck's progress in its current direction, read live:
 * `useLive(flashcardsProgress, { deckId })` — the bar of every section on
 * home, and the round to resume. Pushed again on every answer, deck edit and
 * settings change. No due counts: what is resting is not counted. An id that
 * names no deck answers `no-such-deck`.
 */
export const flashcardsProgress = liveValue("flashcards.progress", {
  schema: deckReadSchema(DeckProgressSchema),
  params: ["deckId"],
});

export const CardRecordSchema = z.object({
  cardId: cardIdKind.schema,
  /** When its rest is over (epoch ms): ready from then (`isReady`). */
  dueAt: z.number(),
  lastAnswer: z.enum(ANSWERS),
  /** Epoch ms. */
  lastAnsweredAt: z.number(),
  /** How many times a round asked it in this direction (a miss asked again counts again). */
  asked: z.number().int().min(0),
});
export type CardRecord = z.infer<typeof CardRecordSchema>;

export const DeckMemorySchema = z.object({
  /** The deck's current direction (`directionKey`), which the records are for. */
  direction: z.string(),
  /** Every card ever answered in it; a card absent was never asked (New). */
  cards: cappedList(CardRecordSchema, { max: CARDS_PER_DECK_MAX }),
});
export type DeckMemory = z.infer<typeof DeckMemorySchema>;

/**
 * What is remembered of each card of a deck, in its current direction, read
 * live: `useLive(flashcardsDeckMemory, { deckId })` — when its rest ends, its
 * last answer and how many times it was asked. The whole deck (a few numbers
 * a card), so a list of its cards filters on it in full. Pushed again on every
 * answer and direction change. An id that names no deck answers
 * `no-such-deck`.
 */
export const flashcardsDeckMemory = liveValue("flashcards.deck-memory", {
  schema: deckReadSchema(DeckMemorySchema),
  params: ["deckId"],
});
