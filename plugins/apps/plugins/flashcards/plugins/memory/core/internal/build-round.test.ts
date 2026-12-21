import { describe, expect, test } from "bun:test";
import {
  cardIdKind,
  nodeIdKind,
  type CardId,
  type NodeId,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import { buildRound, deckOrder, seededShuffle } from "./build-round";
import { sectionProgress } from "./progress";
import { isReady, nextMemory, type Answer, type Memory } from "./scheduler";

const card = (_n: string): CardId => cardIdKind.mint();
const node = (_n: string): NodeId => nodeIdKind.mint();
const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-11T10:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * DAY);

// words ─┬─ colours: red, blue
//        └─ animals: cat, red (red sits in both)
// lessons ── l1: s1, s2
const words = node("w");
const colours = node("co");
const animals = node("an");
const lessons = node("le");
const l1 = node("l1");
const nodes = [
  { id: words, parentId: null, rank: "a" },
  { id: lessons, parentId: null, rank: "b" },
  { id: animals, parentId: words, rank: "b" },
  { id: colours, parentId: words, rank: "a" },
  { id: l1, parentId: lessons, rank: "a" },
];
const red = card("red");
const blue = card("blue");
const cat = card("cat");
const s1 = card("s1");
const s2 = card("s2");
const placements = [
  { cardId: blue, nodeId: colours, rank: "b" },
  { cardId: red, nodeId: colours, rank: "a" },
  { cardId: cat, nodeId: animals, rank: "a" },
  { cardId: red, nodeId: animals, rank: "b" },
  { cardId: s1, nodeId: l1, rank: "a" },
  { cardId: s2, nodeId: l1, rank: "b" },
];

/** A new card's memory after `answer` `daysAgo` days ago. */
const rated = (answer: Answer, daysAgo: number): Memory =>
  nextMemory(null, { answer, at: ago(daysAgo) });

describe("deckOrder", () => {
  test("depth first by rank, picked sections and what is under them, each card once", () => {
    expect(deckOrder(nodes, placements, new Set([words, lessons]))).toEqual([
      red,
      blue,
      cat,
      s1,
      s2,
    ]);
    expect(deckOrder(nodes, placements, new Set([animals]))).toEqual([
      cat,
      red,
    ]);
    expect(deckOrder(nodes, placements, new Set([animals, l1]))).toEqual([
      cat,
      red,
      s1,
      s2,
    ]);
    expect(deckOrder(nodes, placements, new Set())).toEqual([]);
  });
});

describe("buildRound", () => {
  const cards = [red, blue, cat, s1, s2];
  const memory = new Map<CardId, Memory>([
    // Ready: answered Good 30 days ago, its recall well down.
    [red, rated("right", 30)],
    // Ready: answered Good 6 days ago, just past its rest.
    [blue, rated("right", 6)],
    // Resting: answered Good just now, in a round stopped partway.
    [cat, rated("right", 0)],
    // Known, then missed just now in that round: FSRS rests it a little
    // and puts its recall near 1, yet the next round asks it.
    [s1, nextMemory(rated("right", 30), { answer: "wrong", at: now })],
  ]);
  const base = { cards, memory, now, size: 10, seed: 7 };
  const set = (ids: readonly CardId[]) => new Set(ids);

  test("New: the misses, then never answered", () => {
    expect(set(buildRound({ ...base, mode: "new" }))).toEqual(set([s1, s2]));
  });

  test("Rehearse: misses, rested or not, and ready cards; one answered Good just now rests", () => {
    expect(isReady(memory.get(s1)!, now)).toBe(false);
    expect(set(buildRound({ ...base, mode: "rehearse" }))).toEqual(
      set([s1, red, blue]),
    );
  });

  test("Rehearse fills the count with the misses, then the lowest recall now", () => {
    const one = { ...base, mode: "rehearse" as const, size: 1 };
    expect(buildRound(one)).toEqual([s1]);
    // red (30 days) before blue (6 days).
    expect(set(buildRound({ ...one, size: 2 }))).toEqual(set([s1, red]));
  });

  test("Mix: ready, then new to fill the count, in the seed's order", () => {
    const round = buildRound({ ...base, mode: "mix" });
    expect(set(round)).toEqual(set([s1, red, blue, s2]));
    expect(round).toHaveLength(4);
    expect(set(buildRound({ ...base, mode: "mix", size: 2 }))).toEqual(
      set([s1, red]),
    );
  });

  test("the order is the seed's, not the memory's: a round stopped partway does not open the next on the same cards", () => {
    // Four cards learnt in one round, a second apart: the same memory, so
    // recall now alone would rank them in the order they were asked.
    const learnt = [red, blue, cat, s1];
    const same = new Map<CardId, Memory>(
      learnt.map((id, i) => [
        id,
        nextMemory(null, {
          answer: "shaky",
          at: new Date(ago(5).getTime() + i * 1000),
        }),
      ]),
    );
    const input = {
      ...base,
      mode: "rehearse" as const,
      cards: learnt,
      memory: same,
    };
    expect(buildRound(input)).toEqual(buildRound(input));
    const firsts = new Set(
      Array.from(
        { length: 200 },
        (_, seed) => buildRound({ ...input, seed })[0],
      ),
    );
    expect(firsts).toEqual(new Set(learnt));
  });

  test("New draws its cards at random from every picked section, the same for the same seed", () => {
    const fresh = {
      ...base,
      mode: "new" as const,
      memory: new Map<CardId, Memory>(),
      size: 3,
    };
    expect(set(buildRound(fresh))).toEqual(
      set(seededShuffle(cards, 7).slice(0, 3)),
    );
    expect(buildRound(fresh)).toEqual(buildRound(fresh));
    // Over many seeds, the first card drawn is not always the deck's first,
    // and every card is drawn first some time.
    const firsts = new Set(
      Array.from(
        { length: 200 },
        (_, seed) => buildRound({ ...fresh, seed })[0],
      ),
    );
    expect(firsts).toEqual(new Set(cards));
  });

  test("seededShuffle: a permutation, fixed by its seed", () => {
    const xs = Array.from({ length: 50 }, (_, i) => i);
    const a = seededShuffle(xs, 42);
    expect([...a].sort((p, q) => p - q)).toEqual(xs);
    expect(seededShuffle(xs, 42)).toEqual(a);
    expect(seededShuffle(xs, 43)).not.toEqual(a);
    expect(xs).toEqual(Array.from({ length: 50 }, (_, i) => i));
  });

  test("the count bounds every mode; nothing to ask is empty", () => {
    expect(buildRound({ ...base, mode: "mix", size: 2 })).toHaveLength(2);
    expect(
      buildRound({ ...base, mode: "new", memory: new Map(), size: 3 }),
    ).toHaveLength(3);
    expect(
      buildRound({ ...base, mode: "rehearse", memory: new Map() }),
    ).toEqual([]);
  });
});

describe("sectionProgress", () => {
  test("a section counts the distinct cards in and under it known", () => {
    const { sections, deck } = sectionProgress(
      nodes,
      placements,
      new Set([red, s1]),
    );
    expect(sections.get(colours)).toEqual({ known: 1, total: 2 });
    expect(sections.get(animals)).toEqual({ known: 1, total: 2 });
    expect(sections.get(words)).toEqual({ known: 1, total: 3 });
    expect(sections.get(lessons)).toEqual({ known: 1, total: 2 });
    expect(deck).toEqual({ known: 2, total: 5 });
  });
});
