import { z } from "zod";
import {
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import {
  _flashcardsCards,
  _flashcardsDecks,
} from "@plugins/apps/plugins/flashcards/plugins/decks/server";
import {
  cardIdKind,
  deckIdKind,
  FACES_MAX,
  ROUND_MODES,
  ROUND_SIZE_MAX,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  parsedJson,
  parsedText,
} from "@plugins/database/plugins/sql-column/server";
import { idColumn, idRef } from "@plugins/ids/server";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import {
  AnswerBeforeSchema,
  ANSWERS,
  FsrsStateSchema,
  roundIdKind,
} from "../../core";

// What the user knows and has played: nothing can rebuild it, so the three
// tables are kept in forks, backups and the change feed (the feed pushes
// flashcards.round and flashcards.progress). Growth bound: rows are written
// only when a person starts a round or answers a card, so they grow as fast
// as someone plays; a deck's deletion takes its rows with it.

const AnswerColumn = z.enum(ANSWERS);
const FaceIds = cappedList(z.string().min(1), { max: FACES_MAX });

/** One round: the cards it asks, in order, the direction and the seed its queue is derived with. */
export const _flashcardsRounds = pgTable(
  "flashcards_rounds",
  {
    id: idColumn(roundIdKind),
    deckId: idRef(deckIdKind, "deck_id", () => _flashcardsDecks.id, {
      onDelete: "cascade",
    }).notNull(),
    mode: parsedText("mode", z.enum(ROUND_MODES)).notNull(),
    showFaces: parsedJson("show_faces", FaceIds).notNull(),
    recallFaces: parsedJson("recall_faces", FaceIds).notNull(),
    /** `directionKey` of show / recall: the memory rows its answers update. */
    direction: text("direction").notNull(),
    seed: integer("seed").notNull(),
    items: parsedJson(
      "items",
      cappedList(cardIdKind.schema, { max: ROUND_SIZE_MAX }),
    ).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    // The deck's latest running round (progress), and its rounds' cascade.
    index("flashcards_rounds_deck_started_idx").on(t.deckId, t.startedAt),
  ],
);

/**
 * Every answer of a round, append-only, `seq` 0, 1, 2 … in the order given;
 * a changed answer is a later row naming it (`amends`), never an update.
 * `cardId` has no foreign key on purpose: the round's queue is replayed from
 * these rows, so a card deleted from the deck keeps its past answers (the
 * replay drops it from the queue where it would be asked next).
 */
export const _flashcardsAnswers = pgTable(
  "flashcards_answers",
  {
    roundId: idRef(roundIdKind, "round_id", () => _flashcardsRounds.id, {
      onDelete: "cascade",
    }).notNull(),
    seq: integer("seq").notNull(),
    cardId: parsedText("card_id", cardIdKind.schema).notNull(),
    direction: text("direction").notNull(),
    answer: parsedText("answer", AnswerColumn).notNull(),
    /** The seq of the answer this row changes (`LoggedAnswer.amends`); null for an answer to the card asked. */
    amends: integer("amends"),
    /** The card's memory before this answer (`AnswerBefore`); null on rows logged before it was recorded. */
    before: parsedJson("before", AnswerBeforeSchema),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.roundId, t.seq] })],
);

/** What is known of one card in one direction (`Memory`, core). */
export const _flashcardsMemory = pgTable(
  "flashcards_memory",
  {
    cardId: idRef(cardIdKind, "card_id", () => _flashcardsCards.id, {
      onDelete: "cascade",
    }).notNull(),
    direction: text("direction").notNull(),
    /** The card's deck, so a deck's memory is read in one index range. */
    deckId: idRef(deckIdKind, "deck_id", () => _flashcardsDecks.id, {
      onDelete: "cascade",
    }).notNull(),
    /** Its FSRS state (`FsrsState`): stability, difficulty, when it is ready again. */
    fsrs: parsedJson("fsrs", FsrsStateSchema).notNull(),
    lastAnswer: parsedText("last_answer", AnswerColumn).notNull(),
    lastAnsweredAt: timestamp("last_answered_at", {
      withTimezone: true,
    }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.cardId, t.direction] }),
    index("flashcards_memory_deck_direction_idx").on(t.deckId, t.direction),
  ],
);
