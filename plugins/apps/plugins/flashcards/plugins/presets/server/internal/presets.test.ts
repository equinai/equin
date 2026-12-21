/**
 * Real-DB suite for the presets (save, replace by name, the bound, delete)
 * and the live loader's known share, against a throwaway Postgres with the
 * real migration chain.
 *
 * Run: `./equin test plugins/apps/plugins/flashcards/plugins/presets`
 * (requires the running embedded cluster — `./equin build` first).
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import {
  cardIdKind,
  deckIdKind,
  nodeIdKind,
  type CardId,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  _flashcardsCards,
  _flashcardsDecks,
  _flashcardsNodes,
  _flashcardsPlacements,
  readDeck,
} from "@plugins/apps/plugins/flashcards/plugins/decks/server";
import { _flashcardsMemory } from "@plugins/apps/plugins/flashcards/plugins/memory/server";
import { PRESETS_PER_DECK_MAX } from "../../core";
import { deletePreset, loadPresets, savePreset, type Db } from "./presets";

// Presets read only a card's last answer: its FSRS state is any valid one.
const FSRS = {
  stability: 1,
  stabilityFast: 1,
  difficulty: 5,
  state: 2,
  scheduleStatus: "review",
  dueAt: Date.parse("2026-12-12T10:00:00Z"),
  lastReviewAt: Date.parse("2026-12-11T10:00:00Z"),
};

/** The live read of a deck's presets, unwrapped: the deck is expected. */
async function presetsOf(id: string) {
  const read = await readDeck(db, id, (deck) => loadPresets(db, deck));
  if (read.kind !== "found") throw new Error(`no deck ${id}`);
  return read.value;
}

let t: TestDb;
let db: Db;
const deckId = deckIdKind.mint();
const otherDeckId = deckIdKind.mint();
const words = nodeIdKind.mint();
const first = nodeIdKind.mint();
const second = nodeIdKind.mint();
const foreign = nodeIdKind.mint();
// first: cards 0, 1; second: cards 1, 2 (card 1 sits in both).
const cards: CardId[] = [0, 1, 2].map(() => cardIdKind.mint());
const DIRECTION = "word>english";

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "flashcards_presets_test" });
  db = t.db as unknown as Db;
  const deck = {
    // Presets never read the fields: any valid deck's.
    fields: {
      fields: [
        {
          id: "english",
          label: "English",
          type: "text",
          role: "face" as const,
        },
        { id: "word", label: "Word", type: "text", role: "face" as const },
      ],
      identity: ["word"],
      summary: ["word"],
      chip: ["word"],
      defaultDirection: { show: ["word"], recall: ["english"] },
    },
    showFaces: ["word"],
    recallFaces: ["english"],
  };
  await db.insert(_flashcardsDecks).values([
    { id: deckId, name: "Toki", ...deck },
    { id: otherDeckId, name: "Other", ...deck },
  ]);
  await db.insert(_flashcardsNodes).values([
    { id: words, deckId, parentId: null, title: "Words", rank: "a" },
    { id: first, deckId, parentId: words, title: "First", rank: "a" },
    { id: second, deckId, parentId: words, title: "Second", rank: "b" },
    {
      id: foreign,
      deckId: otherDeckId,
      parentId: null,
      title: "Foreign",
      rank: "a",
    },
  ]);
  await db.insert(_flashcardsCards).values(
    cards.map((id, i) => ({
      id,
      deckId,
      payload: { word: `w${i}`, english: `e${i}` },
    })),
  );
  await db.insert(_flashcardsPlacements).values([
    { cardId: cards[0]!, nodeId: first, deckId, rank: "a" },
    { cardId: cards[1]!, nodeId: first, deckId, rank: "b" },
    { cardId: cards[1]!, nodeId: second, deckId, rank: "a" },
    { cardId: cards[2]!, nodeId: second, deckId, rank: "b" },
  ]);
  // Card 0 known (answered right), card 2 seen and missed.
  await db.insert(_flashcardsMemory).values([
    {
      cardId: cards[0]!,
      direction: DIRECTION,
      deckId,
      fsrs: FSRS,
      lastAnswer: "right",
      lastAnsweredAt: new Date("2026-12-11T10:00:00Z"),
    },
    {
      cardId: cards[2]!,
      direction: DIRECTION,
      deckId,
      fsrs: FSRS,
      lastAnswer: "wrong",
      lastAnsweredAt: new Date("2026-12-11T10:00:00Z"),
    },
  ]);
});

afterAll(async () => {
  await t?.drop();
});

describe("presets on a real database", () => {
  test("a saved preset is read back with its cards and how many are known", async () => {
    const saved = await savePreset(db, deckId, {
      name: "First only",
      nodeIds: [first],
    });
    expect(saved.kind).toBe("saved");
    const whole = await savePreset(db, deckId, {
      name: "All words",
      nodeIds: [words],
    });
    expect(whole.kind).toBe("saved");
    expect(await presetsOf(deckId)).toMatchObject([
      { name: "First only", nodeIds: [first], known: 1, total: 2 },
      // A section counts with everything under it; card 1 is one card.
      { name: "All words", nodeIds: [words], known: 1, total: 3 },
    ]);
    expect(await presetsOf(otherDeckId)).toEqual([]);
  });

  test("a deck id naming no deck answers no-such-deck, never throws", async () => {
    const read = (id: string) =>
      readDeck(db, id, (deck) => loadPresets(db, deck));
    expect(await read(deckIdKind.mint())).toEqual({ kind: "no-such-deck" });
    expect(await read("not-a-deck")).toEqual({ kind: "no-such-deck" });
  });

  test("saving a name the deck has replaces that preset's sections", async () => {
    const [before] = await presetsOf(deckId);
    const again = await savePreset(db, deckId, {
      name: "First only",
      nodeIds: [second, second],
    });
    expect(again).toEqual({ kind: "saved", presetId: before!.id });
    const [after] = await presetsOf(deckId);
    expect(after).toMatchObject({
      id: before!.id,
      nodeIds: [second],
      known: 0,
      total: 2,
    });
  });

  test("a section of another deck is refused, and nothing is written", async () => {
    await expect(
      savePreset(db, deckId, { name: "Mixed", nodeIds: [first, foreign] }),
    ).rejects.toThrow(/not sections of deck/);
    expect((await presetsOf(deckId)).some((p) => p.name === "Mixed")).toBe(
      false,
    );
  });

  test("a deleted preset is gone; deleting it again is left", async () => {
    const [preset] = await presetsOf(deckId);
    await deletePreset(db, preset!.id);
    await deletePreset(db, preset!.id);
    expect((await presetsOf(deckId)).map((p) => p.name)).toEqual(["All words"]);
  });

  test("a deck holds at most PRESETS_PER_DECK_MAX: one more is too-many, a held name still saves", async () => {
    const held = (await presetsOf(deckId)).length;
    for (let i = held; i < PRESETS_PER_DECK_MAX; i++)
      expect(
        (await savePreset(db, deckId, { name: `p${i}`, nodeIds: [first] }))
          .kind,
      ).toBe("saved");
    expect(
      await savePreset(db, deckId, { name: "one more", nodeIds: [first] }),
    ).toEqual({ kind: "too-many" });
    expect(
      (await savePreset(db, deckId, { name: "All words", nodeIds: [first] }))
        .kind,
    ).toBe("saved");
    expect(await presetsOf(deckId)).toHaveLength(PRESETS_PER_DECK_MAX);
  });
});
