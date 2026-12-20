import { describe, expect, test } from "bun:test";
import { cardState } from "./card-state";
import type { CardRecord } from "./live";

const record = (dueAt: number): CardRecord => ({
  cardId: "fccard-1-a" as CardRecord["cardId"],
  dueAt,
  lastAnswer: "right",
  lastAnsweredAt: 0,
  asked: 1,
});

describe("cardState", () => {
  test("a card never asked is new", () => {
    expect(cardState(null, 1000)).toBe("new");
  });
  test("a card is ready from the instant its rest ends", () => {
    expect(cardState(record(1000), 1000)).toBe("ready");
    expect(cardState(record(999), 1000)).toBe("ready");
  });
  test("a card whose rest has not ended is resting", () => {
    expect(cardState(record(1001), 1000)).toBe("resting");
  });
});
