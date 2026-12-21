import { describe, expect, test } from "bun:test";
import {
  isKnown,
  isReady,
  nextMemory,
  rate,
  recallNow,
  restAfter,
  restLabel,
  type Answer,
  type Memory,
} from "./scheduler";

const DAY = 24 * 60 * 60 * 1000;
const at = new Date("2026-12-11T10:00:00Z");

const days = (m: Memory, from: Date = at) =>
  (m.fsrs.dueAt - from.getTime()) / DAY;

const answer = (prev: Memory | null, a: Answer, when: Date = at) =>
  nextMemory(prev, { answer: a, at: when });

/** A card answered `a` on each of its rests in turn, starting new. */
function history(answers: Answer[]): Memory {
  let m: Memory | null = null;
  let when = at;
  for (const a of answers) {
    m = answer(m, a, when);
    when = new Date(Math.max(m.fsrs.dueAt, when.getTime() + DAY / 24));
  }
  if (m === null) throw new Error("no answers");
  return m;
}

describe("nextMemory", () => {
  test("a new card: Good rests longer than Shaky, Shaky longer than Again", () => {
    const again = days(answer(null, "wrong"));
    const shaky = days(answer(null, "shaky"));
    const good = days(answer(null, "right"));
    expect(again).toBeLessThan(shaky);
    expect(shaky).toBeLessThan(good);
    expect(good).toBeGreaterThan(1);
  });

  test("each Good makes the rest longer", () => {
    let m = answer(null, "right");
    let rest = days(m);
    for (let i = 0; i < 4; i++) {
      const when = new Date(m.fsrs.dueAt);
      m = answer(m, "right", when);
      const next = days(m, when);
      expect(next).toBeGreaterThan(rest);
      rest = next;
    }
  });

  test("a card that was hard to learn comes back sooner than an easy one", () => {
    const easy = history(["right", "right", "right"]);
    const hard = history(["wrong", "shaky", "right"]);
    expect(hard.fsrs.difficulty).toBeGreaterThan(easy.fsrs.difficulty);
    expect(hard.fsrs.dueAt - (hard.fsrs.lastReviewAt ?? 0)).toBeLessThan(
      easy.fsrs.dueAt - (easy.fsrs.lastReviewAt ?? 0),
    );
  });

  test("not soon (logged before) rates as Good", () => {
    expect(answer(null, "far").fsrs).toEqual(answer(null, "right").fsrs);
  });
});

describe("restAfter", () => {
  test("agrees with nextMemory when the answer rates the card", () => {
    const m = history(["right", "shaky"]);
    for (const a of ["shaky", "right"] as const)
      expect(restAfter(m, a, true, at)).toBe(
        rate(m.fsrs, a, at).dueAt - at.getTime(),
      );
    expect(restAfter(m, "wrong", true, at)).toBeNull();
  });

  test("an answer that does not rate keeps the rest the rating set", () => {
    const m = answer(null, "wrong");
    const later = new Date(at.getTime() + 60_000);
    expect(restAfter(m, "right", false, later)).toBe(
      Math.max(0, m.fsrs.dueAt - later.getTime()),
    );
  });
});

describe("ready, recall, known", () => {
  test("ready once the rest is over; recall falls as time passes", () => {
    const m = answer(null, "right");
    expect(isReady(m, at)).toBe(false);
    expect(isReady(m, new Date(m.fsrs.dueAt))).toBe(true);
    const soon = recallNow(m, new Date(at.getTime() + DAY));
    const late = recallNow(m, new Date(at.getTime() + 30 * DAY));
    expect(soon).toBeGreaterThan(late);
    expect(recallNow(m, new Date(m.fsrs.dueAt))).toBeCloseTo(0.9, 1);
  });

  test("known unless the last rating was a miss", () => {
    expect(isKnown({ lastAnswer: "wrong" })).toBe(false);
    expect(isKnown({ lastAnswer: "shaky" })).toBe(true);
    expect(isKnown({ lastAnswer: "right" })).toBe(true);
  });
});

describe("restLabel", () => {
  test("hours, days, weeks, months, years", () => {
    expect(restLabel(DAY / 2)).toBe("12 hours");
    expect(restLabel(DAY)).toBe("1 day");
    expect(restLabel(3 * DAY)).toBe("3 days");
    expect(restLabel(14 * DAY)).toBe("2 weeks");
    expect(restLabel(91 * DAY)).toBe("3 months");
    expect(restLabel(730 * DAY)).toBe("2 years");
  });
});
