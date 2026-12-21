/**
 * Real-DB suite for the round writes (start, answer, finish) against a
 * throwaway Postgres with the real migration chain: what lands in the
 * memory / rounds / answers tables, the turn check, and the live loaders'
 * answers over the same rows.
 *
 * Run: `./equin test plugins/apps/plugins/flashcards/plugins/memory`
 * (requires the running embedded cluster — `./equin build` first).
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import {
  cardIdKind,
  compileDeck,
  deckIdKind,
  nodeIdKind,
  type CardId,
  type DeckFields,
  type FieldTypeLookup,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  textListType,
  textType,
} from "@plugins/apps/plugins/flashcards/plugins/field-types/core";
import {
  _flashcardsCards,
  _flashcardsDecks,
  _flashcardsNodes,
  _flashcardsPlacements,
  readDeck,
} from "@plugins/apps/plugins/flashcards/plugins/decks/server";
import { roundState } from "../../core";
import { rate } from "../../core/internal/scheduler";
import {
  answerCard,
  askableCards,
  finishRound,
  startRound as startRoundWith,
  type Db,
} from "./rounds";
import {
  _flashcardsAnswers,
  _flashcardsMemory,
  _flashcardsRounds,
} from "./tables";
import {
  loadDeckMemory,
  loadDeckProgress,
  loadRoundView,
  readRound,
} from "./resources";
import { roundIdKind } from "../../core";

/** A three-face deck of plain text fields (the suite boots no registry). */
const FIELDS: DeckFields = {
  fields: [
    { id: "english", label: "English", type: "text-list", role: "face" },
    { id: "sitelen-pona", label: "sitelen pona", type: "text", role: "face" },
    { id: "word", label: "Toki Pona", type: "text", role: "face" },
  ],
  identity: ["word"],
  summary: ["word"],
  chip: ["word"],
  defaultDirection: { show: ["word", "sitelen-pona"], recall: ["english"] },
};
const TYPES = [textType, textListType];
const typeOf: FieldTypeLookup = (id) => TYPES.find((t) => t.id === id);
const payloadOf = (w: string) => ({
  word: w,
  "sitelen-pona": w,
  english: [`${w} in English`],
});
const startRound = (...args: Parameters<typeof startRoundWith>) =>
  startRoundWith(args[0], args[1], args[2], args[3], args[4], typeOf);

let t: TestDb;
let db: Db;
const deckId = deckIdKind.mint();
const lesson = nodeIdKind.mint();
const cards: CardId[] = [0, 1, 2, 3].map(() => cardIdKind.mint());
const DIRECTION = "sitelen-pona,word>english";
const now = new Date("2026-12-11T10:00:00Z");
/** `minutes` after `now`: each round starts at its own time, as real rounds do — "the last round" is the one started last. */
const after = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "flashcards_rounds_test" });
  db = t.db as unknown as Db;
  await db.insert(_flashcardsDecks).values({
    id: deckId,
    name: "Toki",
    fields: FIELDS,
    showFaces: ["word", "sitelen-pona"],
    recallFaces: ["english"],
    pickedNodeIds: [lesson],
  });
  await db
    .insert(_flashcardsNodes)
    .values({ id: lesson, deckId, parentId: null, title: "Lesson", rank: "a" });
  await db
    .insert(_flashcardsCards)
    .values(
      cards.map((id, i) => ({ id, deckId, payload: payloadOf(`w${i}`) })),
    );
  await db.insert(_flashcardsPlacements).values(
    cards.map((cardId, i) => ({
      cardId,
      nodeId: lesson,
      deckId,
      rank: `a${i}`,
    })),
  );
});

afterAll(async () => {
  await t?.drop();
});

/** The cards the first round asked (New draws them at random), in its order. */
let asked: readonly CardId[] = [];

/** The round's state as the server derives it. */
async function stateOf(roundId: Parameters<typeof finishRound>[1]) {
  const [round] = await db
    .select()
    .from(_flashcardsRounds)
    .where(eq(_flashcardsRounds.id, roundId));
  const answers = await db
    .select()
    .from(_flashcardsAnswers)
    .where(eq(_flashcardsAnswers.roundId, roundId));
  return { round: round!, state: roundState(round!, answers) };
}

describe("rounds on a real database", () => {
  test("a round plays to the end: a miss comes back, memory moves, the round finishes", async () => {
    const started = await startRound(db, deckId, "new", 3, now);
    if (started.kind !== "started") throw new Error("nothing to ask");
    const { round, state } = await stateOf(started.roundId);
    // New draws 3 of the 4 never-seen cards, at random.
    expect(round.items).toHaveLength(3);
    expect(new Set(round.items).size).toBe(3);
    for (const id of round.items) expect(cards).toContain(id);
    expect(round.direction).toBe(DIRECTION);
    const [deck] = await db
      .select()
      .from(_flashcardsDecks)
      .where(eq(_flashcardsDecks.id, deckId));
    expect(deck).toMatchObject({ roundSize: 3 });

    // Miss the first card asked, answer everything else right.
    const first = round.items[0]!;
    let s = state;
    let missed = false;
    while (!s.done) {
      const head = s.queue[0]!;
      const answer = head === first && !missed ? "wrong" : "right";
      if (answer === "wrong") missed = true;
      const out = await answerCard(
        db,
        started.roundId,
        { seq: s.nextSeq, cardId: head, answer, amends: null },
        now,
      );
      if (out.kind !== "recorded") throw new Error(out.kind);
      // A repeated click on the same turn writes nothing: out of turn, or
      // finished when that answer ended the round.
      expect(
        (
          await answerCard(
            db,
            started.roundId,
            { seq: s.nextSeq, cardId: head, answer, amends: null },
            now,
          )
        ).kind,
      ).toBe(out.done ? "finished" : "out-of-turn");
      s = (await stateOf(started.roundId)).state;
    }
    const { round: done } = await stateOf(started.roundId);
    expect(done.finishedAt).not.toBeNull();
    expect(s.missed.has(first)).toBe(true);

    const memory = await db
      .select()
      .from(_flashcardsMemory)
      .where(eq(_flashcardsMemory.direction, DIRECTION));
    const of = (id: CardId) => memory.find((m) => m.cardId === id)!;
    // Only a card's first answer rates it: the miss, not the right after it.
    expect(of(first)).toMatchObject({
      fsrs: rate(null, "wrong", now),
      lastAnswer: "wrong",
    });
    const second = round.items[1]!;
    expect(of(second)).toMatchObject({
      fsrs: rate(null, "right", now),
      lastAnswer: "right",
    });
    asked = round.items;

    // A finished round refuses answers.
    expect(
      (
        await answerCard(
          db,
          started.roundId,
          { seq: 99, cardId: first, answer: "right", amends: null },
          now,
        )
      ).kind,
    ).toBe("finished");
  });

  test("a past answer changed: right → shaky rates it again from the memory before; → wrong sends the card back", async () => {
    const other = deckIdKind.mint();
    const node = nodeIdKind.mint();
    const own: CardId[] = [0, 1, 2, 3].map(() => cardIdKind.mint());
    await db.insert(_flashcardsDecks).values({
      id: other,
      name: "Change",
      fields: FIELDS,
      showFaces: ["word", "sitelen-pona"],
      recallFaces: ["english"],
      pickedNodeIds: [node],
    });
    await db.insert(_flashcardsNodes).values({
      id: node,
      deckId: other,
      parentId: null,
      title: "L",
      rank: "a",
    });
    await db.insert(_flashcardsCards).values(
      own.map((id, i) => ({
        id,
        deckId: other,
        payload: payloadOf(`c${i}`),
      })),
    );
    await db.insert(_flashcardsPlacements).values(
      own.map((cardId, i) => ({
        cardId,
        nodeId: node,
        deckId: other,
        rank: `a${i}`,
      })),
    );
    const started = await startRound(db, other, "new", 4, now);
    if (started.kind !== "started") throw new Error("nothing to ask");
    const id = started.roundId;
    // The cards in the order the round asks them (New draws them at random).
    const asked = (await stateOf(id)).round.items;
    const memoryOf = async (cardId: CardId) =>
      (
        await db
          .select()
          .from(_flashcardsMemory)
          .where(eq(_flashcardsMemory.cardId, cardId))
      )[0]!;
    // Card 0 right, card 1 right.
    for (const seq of [0, 1])
      expect(
        (
          await answerCard(
            db,
            id,
            { seq, cardId: asked[seq]!, answer: "right", amends: null },
            now,
          )
        ).kind,
      ).toBe("recorded");
    expect((await memoryOf(asked[0]!)).fsrs).toEqual(rate(null, "right", now));

    // Shaky instead: rated from the memory before (never answered).
    expect(
      (
        await answerCard(
          db,
          id,
          { seq: 2, cardId: asked[0]!, answer: "shaky", amends: 0 },
          now,
        )
      ).kind,
    ).toBe("recorded");
    expect(await memoryOf(asked[0]!)).toMatchObject({
      fsrs: rate(null, "shaky", now),
      lastAnswer: "shaky",
    });
    // The old seq no longer names its clearing answer.
    expect(
      (
        await answerCard(
          db,
          id,
          { seq: 3, cardId: asked[0]!, answer: "right", amends: 0 },
          now,
        )
      ).kind,
    ).toBe("out-of-turn");

    // Card 1 changed to wrong: rated a miss, back in the queue.
    expect(
      (
        await answerCard(
          db,
          id,
          { seq: 3, cardId: asked[1]!, answer: "wrong", amends: 1 },
          now,
        )
      ).kind,
    ).toBe("recorded");
    const m = await memoryOf(asked[1]!);
    expect(m).toMatchObject({
      fsrs: rate(null, "wrong", now),
      lastAnswer: "wrong",
    });
    const { state } = await stateOf(id);
    expect(state.queue).toContain(asked[1]!);
    expect(state.missed.has(asked[1]!)).toBe(true);
    expect(state.cleared.map((c) => c.cardId)).toEqual([asked[0]!]);
    await finishRound(db, id, now);
  });

  test("a round is decided by the memory alone: a miss is in the next one, whatever the mode; New then only what was never seen; a new round leaves the open one running", async () => {
    const mix = await startRound(db, deckId, "mix", 2, after(1));
    if (mix.kind !== "started") throw new Error("nothing to ask");
    const { round } = await stateOf(mix.roundId);
    const unasked = cards.find((id) => !asked.includes(id))!;
    // The first card was missed (ready at once); nothing else is ready (the
    // others rest days after a Good); then new, in the seed's order.
    expect(new Set(round.items)).toEqual(new Set([asked[0]!, unasked]));

    // New: the miss too, then what was never seen.
    const fresh = await startRound(db, deckId, "new", 10, after(2));
    if (fresh.kind !== "started") throw new Error("nothing to ask");
    expect(new Set((await stateOf(fresh.roundId)).round.items)).toEqual(
      new Set([asked[0]!, unasked]),
    );
    expect((await stateOf(mix.roundId)).round.finishedAt).toBeNull();

    // Rehearse today asks only the miss (ready again at once); the rest rest.
    const today = await startRound(db, deckId, "rehearse", 10, after(3));
    if (today.kind !== "started") throw new Error("nothing to ask");
    expect((await stateOf(today.roundId)).round.items).toEqual([asked[0]!]);
    await finishRound(db, today.roundId, after(3));
    // A week later every answered card is ready.
    const later = new Date(now.getTime() + 7 * 86_400_000);
    const rehearse = await startRound(db, deckId, "rehearse", 10, later);
    if (rehearse.kind !== "started") throw new Error("nothing to ask");
    expect(new Set((await stateOf(rehearse.roundId)).round.items)).toEqual(
      new Set(asked),
    );
    await finishRound(db, mix.roundId, later);
    await finishRound(db, fresh.roundId, later);
    await finishRound(db, rehearse.roundId, later);
    const open = await db
      .select()
      .from(_flashcardsRounds)
      .where(and(eq(_flashcardsRounds.deckId, deckId)));
    expect(open.filter((r) => r.finishedAt === null)).toEqual([]);
  });
});

describe("readRound", () => {
  test("a round that exists is found", async () => {
    const started = await startRound(db, deckId, "mix", 2, after(100));
    if (started.kind !== "started") throw new Error("nothing to ask");
    const read = await readRound(db, started.roundId);
    if (read.kind !== "found") throw new Error("round not found");
    expect(read.view.round.id).toBe(started.roundId);
  });

  test("an id naming no round answers no-such-round, never throws", async () => {
    expect(await readRound(db, roundIdKind.mint())).toEqual({
      kind: "no-such-round",
    });
    // Not a round id at all (a hand-typed or truncated URL).
    expect(await readRound(db, "not-a-round")).toEqual({
      kind: "no-such-round",
    });
  });

  test("loadRoundView, for a caller holding the round, still throws on a miss", async () => {
    await expect(loadRoundView(db, roundIdKind.mint())).rejects.toThrow(
      /no round/,
    );
  });
});

describe("deck-keyed reads", () => {
  test("a deck that exists is found by progress and deck-memory", async () => {
    const progress = await readDeck(db, deckId, (deck) =>
      loadDeckProgress(db, deck),
    );
    expect(progress.kind).toBe("found");
    const memory = await readDeck(db, deckId, (deck) =>
      loadDeckMemory(db, deck),
    );
    expect(memory.kind).toBe("found");
  });

  test("an id naming no deck answers no-such-deck, never throws", async () => {
    for (const id of [deckIdKind.mint(), "not-a-deck"]) {
      expect(
        await readDeck(db, id, (deck) => loadDeckProgress(db, deck)),
      ).toEqual({ kind: "no-such-deck" });
      expect(
        await readDeck(db, id, (deck) => loadDeckMemory(db, deck)),
      ).toEqual({ kind: "no-such-deck" });
    }
  });
});

describe("askableCards", () => {
  const model = compileDeck(FIELDS, typeOf);
  const [a, b, c] = [0, 1, 2].map(() => cardIdKind.mint());
  const keys = [
    { id: a!, payloadKeys: ["word", "english"], derivedKeys: [] },
    { id: b!, payloadKeys: ["word"], derivedKeys: [] },
    { id: c!, payloadKeys: ["sitelen-pona", "english"], derivedKeys: [] },
  ];

  test("keeps the cards filling both faces of a pair, in order", () => {
    expect(
      askableCards(
        model,
        { show: ["word", "sitelen-pona"], recall: ["english"] },
        [c!, b!, a!],
        keys,
      ),
    ).toEqual([c!, a!]);
  });

  test("a card filling no pair of the direction is left out", () => {
    expect(
      askableCards(
        model,
        { show: ["word"], recall: ["english"] },
        [a!, b!, c!],
        keys,
      ),
    ).toEqual([a!]);
  });
});
