import { describe, expect, test } from "bun:test";
import { userAnswerOf, type AnswerExchange } from "./user-answer";

const OPTIONS = [{ key: "A", text: "File it.", recommended: true }];
const ex = (
  id: string,
  kind: AnswerExchange["kind"],
  pick: string | null,
  userText: string | null,
): AnswerExchange => ({ id, kind, pick, userText });

describe("userAnswerOf (newest exchange first)", () => {
  test("the latest pick, with a newer note beside it", () => {
    expect(
      userAnswerOf(
        [
          ex("4", "update", null, null),
          ex("3", "question", null, "no, drop it"),
          ex("2", "answer", "A", null),
          ex("1", "answer", "B", "first"),
        ],
        OPTIONS,
      ),
    ).toEqual({
      exchangeId: "2",
      pick: "A",
      words: "picked A (File it.)",
      laterNote: "no, drop it",
    });
  });
  test("a note older than the pick, or the pick's own, is not a later one", () => {
    const out = userAnswerOf(
      [ex("2", "recorded", "A", "yes"), ex("1", "question", null, "why?")],
      OPTIONS,
    );
    expect(out).toMatchObject({
      words: "picked A (File it.) — yes",
      laterNote: null,
    });
  });
  test("no pick: the latest note; neither: null", () => {
    expect(
      userAnswerOf(
        [
          ex("2", "question", null, " leave it out "),
          ex("1", "question", null, "why?"),
        ],
        OPTIONS,
      ),
    ).toEqual({
      exchangeId: "2",
      pick: null,
      words: "leave it out",
      laterNote: null,
    });
    expect(userAnswerOf([ex("1", "question", null, "  ")], OPTIONS)).toBeNull();
  });
});
