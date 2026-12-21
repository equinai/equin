import { and, asc, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { serveValue } from "@plugins/network/plugins/live/server";
import {
  _flashcardsCards,
  _flashcardsDecks,
  _flashcardsNodes,
  _flashcardsPlacements,
} from "@plugins/apps/plugins/flashcards/plugins/decks/server";
import {
  deckIdKind,
  directionKey,
  type CardId,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  deckOrder,
  flashcardsDeckMemory,
  flashcardsProgress,
  flashcardsRound,
  isKnown,
  NO_SUCH_ROUND,
  roundIdKind,
  sectionProgress,
  type DeckMemory,
  type DeckProgress,
  type RoundRead,
  type RoundView,
} from "../../core";
import {
  _flashcardsAnswers,
  _flashcardsMemory,
  _flashcardsRounds,
} from "./tables";
import { memoryFromRow } from "./memory-row";
import type { Db } from "./rounds";

/**
 * One round with its answers, and which of its cards are gone from the deck,
 * read on `exec` — the pool, or a transaction holding the round's row (whose
 * answers then cannot move while it reads). For a caller that already holds
 * the round (its row locked, or just written): a missing one throws. A read
 * of an id from outside (a URL) is {@link readRound}.
 */
export async function loadRoundView(
  exec: Pick<Db, "select">,
  rawId: string,
): Promise<RoundView> {
  const read = await readRound(exec, rawId);
  if (read.kind === "no-such-round")
    throw new Error(`flashcards.round: no round ${rawId}`);
  return read.view;
}

/**
 * The round `rawId` names, or `no-such-round` when it names none — not a
 * round id, or no such row (a stale link, a deleted round).
 */
export async function readRound(
  exec: Pick<Db, "select">,
  rawId: string,
): Promise<RoundRead> {
  if (!roundIdKind.is(rawId)) return NO_SUCH_ROUND;
  const roundId = rawId;
  const [round] = await exec
    .select()
    .from(_flashcardsRounds)
    .where(eq(_flashcardsRounds.id, roundId));
  if (round === undefined) return NO_SUCH_ROUND;
  const [answers, alive, memory] = await Promise.all([
    exec
      .select({
        seq: _flashcardsAnswers.seq,
        cardId: _flashcardsAnswers.cardId,
        answer: _flashcardsAnswers.answer,
        amends: _flashcardsAnswers.amends,
        before: _flashcardsAnswers.before,
        at: _flashcardsAnswers.at,
      })
      .from(_flashcardsAnswers)
      .where(eq(_flashcardsAnswers.roundId, roundId))
      .orderBy(asc(_flashcardsAnswers.seq)),
    round.items.length === 0
      ? Promise.resolve([] as { id: CardId }[])
      : exec
          .select({ id: _flashcardsCards.id })
          .from(_flashcardsCards)
          .where(inArray(_flashcardsCards.id, round.items)),
    round.items.length === 0
      ? Promise.resolve([] as (typeof _flashcardsMemory.$inferSelect)[])
      : exec
          .select()
          .from(_flashcardsMemory)
          .where(
            and(
              eq(_flashcardsMemory.direction, round.direction),
              inArray(_flashcardsMemory.cardId, round.items),
            ),
          ),
  ]);
  const aliveIds = new Set(alive.map((r) => r.id));
  const view: RoundView = {
    round: {
      id: round.id,
      deckId: round.deckId,
      mode: round.mode,
      show: round.showFaces,
      recall: round.recallFaces,
      seed: round.seed,
      items: round.items,
      startedAt: round.startedAt.getTime(),
      finishedAt: round.finishedAt?.getTime() ?? null,
    },
    answers: answers.map((a) => ({ ...a, at: a.at.getTime() })),
    goneCardIds: round.items.filter((id) => !aliveIds.has(id)),
    memory: memory.map((r) => ({
      cardId: r.cardId,
      memory: memoryFromRow(r),
    })),
  };
  return { kind: "found", view };
}

/** One deck's section bars in its current direction, and its running round. */
export async function loadDeckProgress(rawId: string): Promise<DeckProgress> {
  const deckId = deckIdKind.parse(rawId);
  const [deck] = await db
    .select({
      showFaces: _flashcardsDecks.showFaces,
      recallFaces: _flashcardsDecks.recallFaces,
      pickedNodeIds: _flashcardsDecks.pickedNodeIds,
    })
    .from(_flashcardsDecks)
    .where(eq(_flashcardsDecks.id, deckId));
  if (deck === undefined)
    throw new Error(`flashcards.progress: no deck ${deckId}`);
  const direction = directionKey({
    show: deck.showFaces,
    recall: deck.recallFaces,
  });
  const [nodes, placements, memory, [open]] = await Promise.all([
    db
      .select({
        id: _flashcardsNodes.id,
        parentId: _flashcardsNodes.parentId,
        rank: _flashcardsNodes.rank,
      })
      .from(_flashcardsNodes)
      .where(eq(_flashcardsNodes.deckId, deckId)),
    db
      .select({
        cardId: _flashcardsPlacements.cardId,
        nodeId: _flashcardsPlacements.nodeId,
        rank: _flashcardsPlacements.rank,
      })
      .from(_flashcardsPlacements)
      .where(eq(_flashcardsPlacements.deckId, deckId)),
    db
      .select({
        cardId: _flashcardsMemory.cardId,
        lastAnswer: _flashcardsMemory.lastAnswer,
      })
      .from(_flashcardsMemory)
      .where(
        and(
          eq(_flashcardsMemory.deckId, deckId),
          eq(_flashcardsMemory.direction, direction),
        ),
      ),
    db
      .select({ id: _flashcardsRounds.id })
      .from(_flashcardsRounds)
      .where(
        and(
          eq(_flashcardsRounds.deckId, deckId),
          isNull(_flashcardsRounds.finishedAt),
        ),
      )
      .orderBy(desc(_flashcardsRounds.startedAt))
      .limit(1),
  ]);
  const known = new Set(memory.filter((m) => isKnown(m)).map((m) => m.cardId));
  const { sections, deck: tally } = sectionProgress(nodes, placements, known);
  const seen = new Set(memory.map((m) => m.cardId));
  const picked = deckOrder(nodes, placements, new Set(deck.pickedNodeIds));
  return {
    direction,
    sections: [...sections].map(([nodeId, t]) => ({ nodeId, ...t })),
    deck: tally,
    picked: {
      unseen: picked.filter((id) => !seen.has(id)).length,
      known: picked.filter((id) => known.has(id)).length,
    },
    openRoundId: open?.id ?? null,
  };
}

/** Each card's memory and times asked in the deck's current direction (`flashcards.deck-memory`). */
export async function loadDeckMemory(rawId: string): Promise<DeckMemory> {
  const deckId = deckIdKind.parse(rawId);
  const [deck] = await db
    .select({
      showFaces: _flashcardsDecks.showFaces,
      recallFaces: _flashcardsDecks.recallFaces,
    })
    .from(_flashcardsDecks)
    .where(eq(_flashcardsDecks.id, deckId));
  if (deck === undefined)
    throw new Error(`flashcards.deck-memory: no deck ${deckId}`);
  const direction = directionKey({
    show: deck.showFaces,
    recall: deck.recallFaces,
  });
  const [memory, asked] = await Promise.all([
    db
      .select({
        cardId: _flashcardsMemory.cardId,
        fsrs: _flashcardsMemory.fsrs,
        lastAnswer: _flashcardsMemory.lastAnswer,
        lastAnsweredAt: _flashcardsMemory.lastAnsweredAt,
      })
      .from(_flashcardsMemory)
      .where(
        and(
          eq(_flashcardsMemory.deckId, deckId),
          eq(_flashcardsMemory.direction, direction),
        ),
      )
      .orderBy(asc(_flashcardsMemory.cardId)),
    // Every time a round asked the card: its answers, a change of an
    // answer (`amends`) aside — it asks nothing.
    db
      .select({ cardId: _flashcardsAnswers.cardId, n: count() })
      .from(_flashcardsAnswers)
      .innerJoin(
        _flashcardsRounds,
        eq(_flashcardsRounds.id, _flashcardsAnswers.roundId),
      )
      .where(
        and(
          eq(_flashcardsRounds.deckId, deckId),
          eq(_flashcardsAnswers.direction, direction),
          isNull(_flashcardsAnswers.amends),
        ),
      )
      .groupBy(_flashcardsAnswers.cardId),
  ]);
  const askedOf = new Map(asked.map((a) => [a.cardId, a.n] as const));
  return {
    direction,
    cards: memory.map((m) => ({
      cardId: m.cardId,
      dueAt: m.fsrs.dueAt,
      lastAnswer: m.lastAnswer,
      lastAnsweredAt: m.lastAnsweredAt.getTime(),
      asked: askedOf.get(m.cardId) ?? 0,
    })),
  };
}

export const roundServed = serveValue(flashcardsRound, {
  source: "db",
  reads: {
    tables: [
      _flashcardsRounds,
      _flashcardsAnswers,
      _flashcardsCards,
      _flashcardsMemory,
    ],
    reason:
      "a round's row, its answers, which of its cards are still in the deck (a deleted card leaves the queue), and their memory in its direction",
  },
  loader: ({ roundId }) => readRound(db, roundId),
});

export const progressServed = serveValue(flashcardsProgress, {
  source: "db",
  reads: {
    tables: [
      _flashcardsDecks,
      _flashcardsNodes,
      _flashcardsPlacements,
      _flashcardsMemory,
      _flashcardsRounds,
    ],
    reason:
      "a deck's direction and picked sections, its tree and where its cards sit, what is known in that direction, and its running round",
  },
  loader: ({ deckId }) => loadDeckProgress(deckId),
});

export const deckMemoryServed = serveValue(flashcardsDeckMemory, {
  source: "db",
  reads: {
    tables: [
      _flashcardsDecks,
      _flashcardsMemory,
      _flashcardsAnswers,
      _flashcardsRounds,
    ],
    reason:
      "a deck's direction, its cards' memory in it, and the answers its rounds logged in it",
  },
  loader: ({ deckId }) => loadDeckMemory(deckId),
});
