import { describe, expect, test } from "bun:test";
import {
  formatImportDeckAnswer,
  formatReadDeckAnswer,
  formatWriteDeckAnswer,
  readImportDeckAnswer,
  readReadDeckAnswer,
  readWriteDeckAnswer,
  type DeckChanges,
  type ImportDeckAnswer,
  type ReadDeckAnswer,
  type WriteDeckAnswer,
} from "./tool-answer";

const changes: DeckChanges = {
  created: true,
  renamed: false,
  fields: { added: 1, changed: 1, removed: 0 },
  sections: { added: 2, changed: 0, removed: 1 },
  cards: { added: 12, changed: 3, removed: 0 },
  placements: { added: 12, changed: 0, removed: 0 },
};
const none: DeckChanges = {
  created: false,
  renamed: false,
  fields: { added: 0, changed: 0, removed: 0 },
  sections: { added: 0, changed: 0, removed: 0 },
  cards: { added: 0, changed: 0, removed: 0 },
  placements: { added: 0, changed: 0, removed: 0 },
};

describe("flashcards_read_deck answer", () => {
  const cases: ReadDeckAnswer[] = [
    { kind: "decks", decks: [] },
    {
      kind: "decks",
      decks: [
        {
          name: "Toki Pona",
          id: "fcdeck-1",
          faces: "English, word",
          cards: 120,
        },
        {
          name: 'Say "hi", ok',
          id: "fcdeck-2",
          faces: "Question, Answer",
          cards: 0,
        },
      ],
    },
    { kind: "no-deck", deck: "Nope" },
    { kind: "no-section", deck: "Toki Pona", section: "Lesson 9" },
    { kind: "refused", message: "`node` needs a `deck`." },
    {
      kind: "deck",
      name: "Toki Pona",
      id: "fcdeck-1",
      faces: "English, sitelen pona, word",
      cards: 3,
      sections: 2,
      payloadHelp: '`{ "word" }` — `word` (word, face, required): …',
      countedOnly: null,
      tree: [
        {
          depth: 0,
          id: "fcnode-a",
          title: "Lesson 1",
          cardCount: 2,
          example: "mi moku",
          notes: "first words",
          cards: [
            {
              id: "fccard-1",
              summary: "loje — red",
              generated: false,
              alsoIn: ["Colors", "Lesson (2)"],
            },
            {
              id: "fccard-2",
              summary: "mi moku — I eat",
              generated: true,
              alsoIn: [],
            },
          ],
        },
        {
          depth: 1,
          id: "fcnode-b",
          title: "Colors",
          cardCount: 1,
          example: null,
          notes: null,
          cards: [],
        },
      ],
    },
    {
      kind: "deck",
      name: "Interview",
      id: "fcdeck-3",
      faces: "gone",
      cards: 2990,
      sections: 0,
      payloadHelp: null,
      countedOnly: 2990,
      tree: [],
    },
  ];
  for (const c of cases)
    test(c.kind, () => {
      expect(readReadDeckAnswer(formatReadDeckAnswer(c))).toEqual(c);
    });

  test("an unknown text stays text", () => {
    expect(readReadDeckAnswer("whatever")).toEqual({
      kind: "text",
      text: "whatever",
    });
  });
});

describe("flashcards_write_deck answer", () => {
  const cases: WriteDeckAnswer[] = [
    {
      kind: "written",
      name: "Toki Pona",
      deckId: "fcdeck-1",
      changes,
      refs: [
        ["$colors", "fcnode-x"],
        ["$loje", "fccard-y"],
      ],
    },
    {
      kind: "written",
      name: "Toki Pona",
      deckId: "fcdeck-1",
      changes: none,
      refs: [],
    },
    {
      kind: "refused",
      problems: [
        "op 0 (add_card) payload toki: required",
        'op 3: no section "X"',
      ],
    },
  ];
  for (const c of cases)
    test(c.kind, () => {
      expect(readWriteDeckAnswer(formatWriteDeckAnswer(c))).toEqual(c);
    });
});

test("a write answer from before fields could change reads with no field changed", () => {
  const read = readWriteDeckAnswer('Deck "Toki Pona" fcdeck-1: 2 cards added.');
  expect(read.kind === "written" && read.changes.fields).toEqual({
    added: 0,
    changed: 0,
    removed: 0,
  });
});

describe("flashcards_import_deck answer", () => {
  const cases: ImportDeckAnswer[] = [
    {
      kind: "imported",
      name: "Interview",
      deckId: "fcdeck-3",
      changes,
      sections: 40,
      cards: 2990,
      kept: 2900,
    },
    {
      kind: "refused",
      problems: [
        "this import removes 2 of the deck's 10 cards, …:\n  - a\n  - b\nIf that is meant, import again with `removeCards: 2`.",
      ],
    },
  ];
  for (const c of cases)
    test(c.kind, () => {
      expect(readImportDeckAnswer(formatImportDeckAnswer(c))).toEqual(c);
    });

  test("an old single-line refusal reads as a refusal", () => {
    expect(readImportDeckAnswer("Refused — /x is not JSON: bad")).toEqual({
      kind: "refused",
      problems: ["/x is not JSON: bad"],
    });
  });
});
