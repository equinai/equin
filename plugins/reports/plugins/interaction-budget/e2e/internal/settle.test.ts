import { expect, test } from "bun:test";
import { clockStamp } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import { settleBudget } from "./settle";

test("an over-budget count from a run the machine slept through is not filed", async () => {
  const verdict = await settleBudget(
    {
      scenario: "test.slept",
      title: "t",
      metric: "elements",
      cases: [{ id: "a", label: "a", measured: 9, budget: 1, samples: [9] }],
      rerun: "",
      hint: "",
      file: { commit: "0".repeat(40) },
    },
    {
      from: clockStamp(0, { boot: "B", asleepMs: 0 }),
      to: clockStamp(1_000_000, { boot: "B", asleepMs: 939_000 }),
    },
  );
  expect(verdict).toMatchObject({ kind: "over", filed: false });
});
