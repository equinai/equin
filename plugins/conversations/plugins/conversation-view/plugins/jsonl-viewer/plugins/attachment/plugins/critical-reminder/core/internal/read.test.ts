import { describe, expect, test } from "bun:test";
import { readCriticalReminder } from "./read";

/** As Claude Code 2.1.354 wrote it (conv-1797892274-cyb91l), the text cut. */
const SLOW_TURN = {
  type: "critical_system_reminder",
  onlyAsSystemMessage: true,
  slowTurn: true,
  content:
    "One of your commands was slow. From now on, make slow commands finish sooner.",
};

describe("readCriticalReminder", () => {
  test("reads the text and what triggered it", () => {
    expect(readCriticalReminder(SLOW_TURN)).toEqual({
      text: SLOW_TURN.content,
      trigger: "slow command",
    });
  });

  test("a reminder with no known trigger names none", () => {
    const { slowTurn: _, ...other } = SLOW_TURN;
    expect(readCriticalReminder(other).trigger).toBeNull();
  });

  test("a missing or blank text throws", () => {
    const { content: _, ...noText } = SLOW_TURN;
    for (const bad of [noText, { ...SLOW_TURN, content: " \n" }]) {
      expect(() => readCriticalReminder(bad)).toThrow(
        /critical_system_reminder attachment does not read/,
      );
    }
  });
});
