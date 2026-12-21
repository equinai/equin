import { describe, expect, test } from "bun:test";
import type {
  CardId,
  NodeId,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import { cardRows, cardsIn, sectionsInOrder } from "./card-rows";

const n = (id: string) => id as NodeId;
const c = (id: string) => id as CardId;

const nodes = [
  { id: n("b"), parentId: null, title: "Sentences", rank: "b" },
  { id: n("a"), parentId: null, title: "Words", rank: "a" },
  { id: n("a2"), parentId: n("a"), title: "Words 41–80", rank: "b" },
  { id: n("a1"), parentId: n("a"), title: "The 40 most common", rank: "a" },
];
const placements = [
  { cardId: c("pona"), nodeId: n("a1"), rank: "b" },
  { cardId: c("mi"), nodeId: n("a1"), rank: "a" },
  { cardId: c("telo"), nodeId: n("a2"), rank: "a" },
  // One card in two sections.
  { cardId: c("mi"), nodeId: n("b"), rank: "a" },
];
const summaries = ["mi", "pona", "telo"].map((id) => ({
  cardId: c(id),
  summary: id,
}));

describe("sectionsInOrder", () => {
  test("depth first, siblings by rank", () => {
    expect(sectionsInOrder(nodes).map((x) => x.id)).toEqual([
      n("a"),
      n("a1"),
      n("a2"),
      n("b"),
    ]);
  });
});

describe("cardRows", () => {
  test("the shown sections' cards in deck order, a card once, naming every shown section holding it", () => {
    const rows = cardRows({
      nodes,
      placements,
      summaries,
      records: [],
      shown: new Set(["a1", "b"]),
    });
    expect(rows.map((r) => ({ card: r.cardId, sections: r.nodeIds }))).toEqual([
      { card: c("mi"), sections: [n("a1"), n("b")] },
      { card: c("pona"), sections: [n("a1")] },
    ]);
    expect(rows.every((r) => r.record === null)).toBe(true);
  });

  test("a card in two sections carries its rank in each (the list's groupRank)", () => {
    const rows = cardRows({
      nodes,
      placements: [
        ...placements.filter((p) => p.nodeId !== n("b")),
        { cardId: c("pona"), nodeId: n("b"), rank: "a" },
        { cardId: c("mi"), nodeId: n("b"), rank: "b" },
      ],
      summaries,
      records: [],
      shown: new Set(["a1", "b"]),
    });
    expect(rows.map((r) => [r.cardId, [...r.ranks]])).toEqual([
      [
        c("mi"),
        [
          [n("a1"), "a"],
          [n("b"), "b"],
        ],
      ],
      [
        c("pona"),
        [
          [n("a1"), "b"],
          [n("b"), "a"],
        ],
      ],
    ]);
  });

  test("a card's record is its memory; a card the summaries do not hold yet waits", () => {
    const record = {
      cardId: c("telo"),
      dueAt: 5,
      lastAnswer: "right" as const,
      lastAnsweredAt: 1,
      asked: 2,
    };
    const rows = cardRows({
      nodes,
      placements: [
        ...placements,
        { cardId: c("new"), nodeId: n("a2"), rank: "b" },
      ],
      summaries,
      records: [record],
      shown: new Set(["a2"]),
    });
    expect(rows).toEqual([
      {
        cardId: c("telo"),
        nodeIds: [n("a2")],
        ranks: new Map([[n("a2"), "a"]]),
        summary: "telo",
        record,
      },
    ]);
  });
});

describe("cardsIn", () => {
  test("a card in two shown sections counts once", () => {
    expect(cardsIn(placements, new Set(["a1", "b"]))).toBe(2);
    expect(cardsIn(placements, new Set(["a1", "a2", "b"]))).toBe(3);
  });
});
