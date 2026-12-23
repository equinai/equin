import { describe, expect, test } from "bun:test";
import { withdrawFromCli } from "./withdraw-queue";

/** Withdraws `turns` from a CLI answering as `cancel` does, noting what it heard. */
function withdraw(
  turns: string[],
  cancel: (turn: string) => Promise<boolean>,
  budgetMs = 50,
) {
  const heard: string[] = [];
  const done = withdrawFromCli(turns, {
    cancel,
    withdrawn: (turn) => heard.push(`withdrawn ${turn}`),
    unanswered: (turn) => heard.push(`unanswered ${turn}`),
    budgetMs,
  });
  return { heard, done };
}

const never = () => new Promise<boolean>(() => {});

describe("withdrawFromCli", () => {
  test("an agent that never answers does not hold the interrupt: one budget for the whole queue", async () => {
    const startedAt = performance.now();
    const { heard, done } = withdraw(["a", "b", "c"], never);
    await done;
    expect(performance.now() - startedAt).toBeLessThan(1_000);
    expect(heard).toEqual(["unanswered a", "unanswered b", "unanswered c"]);
  });

  test("only the turns with no answer are unanswered", async () => {
    const { heard, done } = withdraw(["mine", "taken", "silent"], (turn) =>
      turn === "silent" ? never() : Promise.resolve(turn === "mine"),
    );
    await done;
    expect(heard).toEqual(["withdrawn mine", "unanswered silent"]);
  });

  test("answered in full, it does not wait out the budget", async () => {
    const { heard, done } = withdraw(["a"], async () => true, 60_000);
    await done;
    expect(heard).toEqual(["withdrawn a"]);
  });

  test("a refused request is no answer, and does not throw", async () => {
    const { heard, done } = withdraw(["a"], () =>
      Promise.reject(new Error("unknown request")),
    );
    await done;
    expect(heard).toEqual(["unanswered a"]);
  });

  test("an answer after the budget still says the turn was withdrawn", async () => {
    let answer = (_: boolean): void => {};
    const { heard, done } = withdraw(
      ["a"],
      () => new Promise<boolean>((resolve) => (answer = resolve)),
    );
    await done;
    answer(true);
    await Bun.sleep(0);
    expect(heard).toEqual(["unanswered a", "withdrawn a"]);
  });
});
