import { describe, expect, test } from "bun:test";
import {
  clockStamp,
  type ClockStamp,
} from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import { judgeLaunch, readyChecks, type JudgedLaunch } from "./judge";
import type { LaunchInstant } from "./phases";
import type { CheckoutSourceKind } from "./schemas";

const T0 = Date.UTC(2026, 11, 20, 13);

/** An instant `ms` after T0, the machine having slept `asleepMs` by then. */
function at(ms: number, asleepMs = 0, boot = "B"): ClockStamp {
  return clockStamp(T0 + ms, { boot, asleepMs });
}

type Offsets = Partial<Record<LaunchInstant, number>>;
type Steps = [step: string, ms: number, endOffset: number][];

function launch(
  offs: Offsets,
  steps: Steps = [],
  more: Partial<JudgedLaunch> & { source?: CheckoutSourceKind | null } = {},
): JudgedLaunch {
  const marks: JudgedLaunch["marks"] = {};
  for (const [k, ms] of Object.entries(offs))
    marks[k as LaunchInstant] = at(ms);
  return {
    requestedAt: new Date(T0),
    marks,
    checkoutSteps: steps.map(([step, ms, end]) => ({ step, ms, end: at(end) })),
    checkoutSource: more.source ?? "fresh",
    abandonedAt: null,
    ...more,
  };
}

/** A launch after 2026-12-20's change: the prompt at files-written. */
const FAST = launch(
  {
    requested: 0,
    "spawn-started": 200,
    "prepare-child-started": 800,
    "prepare-booted": 3_000,
    "agent-started": 6_500,
    "cli-ready": 7_000,
    "prompt-typed": 7_200,
    "first-token": 9_000,
    "prepare-ended": 30_000,
  },
  [
    ["claim", 50, 3_100],
    ["tree-write", 2_800, 5_950],
    ["add", 2_900, 6_000],
    ["lock", 10, 6_010],
    ["dep-store", 9_990, 16_000],
    ["install", 6_000, 22_000],
    ["fsmonitor", 6_000, 28_000],
    ["index-refresh", 2_000, 30_000],
  ],
);

describe("readyChecks", () => {
  const without = (l: JudgedLaunch, ...drop: LaunchInstant[]) => ({
    ...l,
    marks: Object.fromEntries(
      Object.entries(l.marks).filter(
        ([k]) => !drop.includes(k as LaunchInstant),
      ),
    ),
  });
  test("the first token waits for the checkout's end (its source and steps)", () => {
    expect(readyChecks(without(FAST, "prepare-ended"))).toEqual([]);
    expect(readyChecks(FAST)).toEqual(["first-token", "setup"]);
  });
  test("a launch that typed no prompt has no first token judged", () => {
    expect(readyChecks(without(FAST, "prompt-typed"))).toEqual(["setup"]);
  });
  test("a launch with no checkout is judged at its first token", () => {
    expect(
      readyChecks(
        without(
          FAST,
          "prepare-child-started",
          "prepare-booted",
          "prepare-ended",
        ),
      ),
    ).toEqual(["first-token"]);
  });
});

describe("judgeLaunch: first-token", () => {
  test("request → first token on awake time, split by stretch", () => {
    const v = judgeLaunch(FAST, "first-token");
    if (v.kind !== "judged") throw new Error(v.reason);
    expect(v.span.awakeMs).toBe(9_000);
    expect(v.endedAtMs).toBe(T0 + 9_000);
    // tree-write is inside add: counted once.
    expect(v.split).toEqual({
      queue: 200,
      "checkout child start": 600,
      "checkout child boot": 2_200,
      "step claim": 50,
      "step add": 2_900,
      "step lock": 10,
      "agent start": 3_500 - 2_960,
      "claude cli initialize": 500,
      "prompt typed": 200,
      "model first token": 1_800,
    });
    // The background steps (after the agent started) are not on this path.
    expect(v.slowestStep).toEqual({ step: "add", ms: 2_900 });
  });

  test("a prompt that waited for the setup names the steps it waited on", () => {
    // The 2026-12-20 launch conv-1797771984-pjjmhv (before the change).
    const v = judgeLaunch(PJJMHV, "first-token");
    if (v.kind !== "judged") throw new Error(v.reason);
    expect(Math.round(v.span.awakeMs)).toBe(120_940);
    // dep-store (52.6 s) started 2.4 s before the CLI was ready: only its
    // part after counts here, the rest ran beside the agent's start.
    expect(v.slowestStep).toEqual({ step: "dep-store", ms: 64_575 - 14_323 });
    expect(v.split["step fsmonitor"]).toBe(48_407);
    expect(v.split["model first token"]).toBe(1_009);
    // The layers sum to the span.
    expect(Object.values(v.split).reduce((a, b) => a + b, 0)).toBe(120_940);
  });

  test("a scratch launch (no checkout) is split by the agent's own stretches", () => {
    const v = judgeLaunch(
      launch(
        {
          requested: 0,
          "spawn-started": 100,
          "agent-started": 900,
          "cli-ready": 1_400,
          "prompt-typed": 1_500,
          "first-token": 2_000,
        },
        [],
        { source: null },
      ),
      "first-token",
    );
    if (v.kind !== "judged") throw new Error(v.reason);
    expect(v.split).toEqual({
      queue: 100,
      "agent start": 800,
      "claude cli initialize": 500,
      "prompt typed": 100,
      "model first token": 500,
    });
    expect(v.slowestStep).toBeNull();
  });
});

describe("judgeLaunch: setup", () => {
  test("request → checkout end, every step counted — background ones too", () => {
    const v = judgeLaunch(FAST, "setup");
    if (v.kind !== "judged") throw new Error(v.reason);
    expect(v.span.awakeMs).toBe(30_000);
    expect(v.split).toEqual({
      queue: 200,
      "checkout child start": 600,
      "checkout child boot": 2_200,
      "step claim": 50,
      "step add": 2_900,
      "step lock": 10,
      "step dep-store": 9_990,
      "step install": 6_000,
      "step fsmonitor": 6_000,
      "step index-refresh": 2_000,
      checkout: 27_000 - 26_950,
    });
    expect(v.slowestStep).toEqual({ step: "dep-store", ms: 9_990 });
  });
});

describe("judgeLaunch: what is not a launch's lag", () => {
  test("a launch the machine slept through is judged on its awake time", () => {
    const slept = launch({ requested: 0 }, []);
    slept.marks["first-token"] = at(3_600_000 + 5_000, 3_600_000);
    const v = judgeLaunch(slept, "first-token");
    if (v.kind !== "judged") throw new Error(v.reason);
    expect(v.span.awakeMs).toBe(5_000);
  });

  test("a launch across a reboot is not judged", () => {
    const rebooted = launch({ requested: 0 }, []);
    rebooted.marks["first-token"] = clockStamp(T0 + 900_000, {
      boot: "C",
      asleepMs: 0,
    });
    expect(judgeLaunch(rebooted, "first-token")).toEqual({
      kind: "skipped",
      reason: "rebooted",
    });
  });

  test("an abandoned spawn is its failure's report, not a slow launch", () => {
    expect(
      judgeLaunch(
        launch({ requested: 0, "prepare-ended": 90_000 }, [], {
          abandonedAt: new Date(T0 + 100_000),
        }),
        "setup",
      ),
    ).toEqual({ kind: "skipped", reason: "abandoned" });
  });

  test("a stretch not reached is not judged", () => {
    expect(judgeLaunch(launch({ requested: 0 }), "first-token")).toEqual({
      kind: "skipped",
      reason: "not-reached",
    });
  });
});

// The five 2026-12-20 launches the user noticed (main's records, offsets from
// each request; one boot, no sleep in between). Their prompt was typed as the
// checkout ended (before the prompt-at-files-written change), a mark not
// recorded then: `prompt-typed` is set 1 ms after `prepare-ended`.
const PJJMHV = launch(
  {
    requested: 0,
    "spawn-started": 185,
    "prepare-child-started": 435,
    "prepare-booted": 3_884,
    "agent-started": 13_668,
    "cli-ready": 14_323,
    "prepare-ended": 119_930,
    "prompt-typed": 119_930 + 1,
    "first-token": 120_940,
    "first-message": 122_528,
  },
  [
    ["gate-wait", 3, 4_014],
    ["claim", 132, 4_149],
    ["tree-write", 7_258, 11_682],
    ["add", 7_485, 11_686],
    ["lock", 173, 11_859],
    ["dep-store", 52_633, 64_575],
    ["install", 5_673, 70_248],
    ["fsmonitor", 48_407, 118_655],
    ["index-refresh", 1_273, 119_928],
  ],
);

const DEC_20_LAUNCHES: Record<string, JudgedLaunch> = {
  "conv-1797771984-pjjmhv": PJJMHV,
  "conv-1797771381-jtpql0": launch(
    {
      requested: 0,
      "spawn-started": 2_009,
      "prepare-child-started": 3_553,
      "prepare-booted": 6_082,
      "agent-started": 14_149,
      "cli-ready": 15_410,
      "prepare-ended": 119_801,
      "prompt-typed": 119_801 + 1,
      "first-token": 120_942,
      "first-message": 121_727,
    },
    [
      ["gate-wait", 9, 6_329],
      ["claim", 92, 6_421],
      ["switch", 2_773, 9_194],
      ["lock", 18, 9_212],
      ["dep-store", 5, 9_271],
      ["install", 11_104, 20_374],
      ["fsmonitor", 98_142, 118_519],
      ["index-refresh", 1_280, 119_799],
    ],
    { source: "spare" },
  ),
  "conv-1797772072-gyzycu": launch(
    {
      requested: 0,
      "spawn-started": 198,
      "prepare-child-started": 829,
      "prepare-booted": 3_212,
      "agent-started": 11_766,
      "cli-ready": 12_489,
      "prepare-ended": 61_398,
      "prompt-typed": 61_398 + 1,
      "first-token": 62_235,
      "first-message": 63_147,
    },
    [
      ["gate-wait", 3, 3_299],
      ["claim", 42, 3_341],
      ["tree-write", 6_419, 9_924],
      ["add", 6_555, 9_927],
      ["lock", 12, 9_939],
      ["dep-store", 42_177, 52_170],
      ["install", 5_184, 57_355],
      ["fsmonitor", 2_010, 59_364],
      ["index-refresh", 2_033, 61_397],
    ],
  ),
  "conv-1797771922-lbwhfq": launch(
    {
      requested: 0,
      "spawn-started": 248,
      "prepare-child-started": 942,
      "prepare-booted": 5_194,
      "agent-started": 17_820,
      "cli-ready": 18_571,
      "prepare-ended": 156_048,
      "prompt-typed": 156_048 + 1,
      "first-token": 157_961,
      "first-message": 159_342,
    },
    [
      ["gate-wait", 7, 5_358],
      ["claim", 223, 5_581],
      ["tree-write", 8_412, 14_241],
      ["add", 8_598, 14_244],
      ["lock", 245, 14_489],
      ["dep-store", 68_235, 82_876],
      ["install", 6_558, 89_434],
      ["fsmonitor", 64_503, 153_938],
      ["index-refresh", 2_091, 156_029],
    ],
  ),
  // Its agent recorded no first token.
  "conv-1797771861-qmgdbz": launch(
    {
      requested: 0,
      "spawn-started": 124,
      "prepare-child-started": 281,
      "prepare-booted": 2_834,
      "agent-started": 10_182,
      "cli-ready": 10_715,
      "prepare-ended": 190_835,
    },
    [
      ["gate-wait", 1, 2_901],
      ["claim", 40, 2_941],
      ["tree-write", 5_936, 9_148],
      ["add", 6_182, 9_149],
      ["lock", 52, 9_201],
      ["dep-store", 75_988, 85_215],
      ["install", 9_470, 94_685],
      ["fsmonitor", 95_789, 190_475],
      ["index-refresh", 357, 190_833],
    ],
  ),
};

describe("replay: the 2026-12-20 launches", () => {
  test("each judged stretch and its slowest step", () => {
    const out = Object.entries(DEC_20_LAUNCHES).map(([id, l]) => {
      const row = (c: "first-token" | "setup") => {
        const v = judgeLaunch(l, c);
        return v.kind === "skipped"
          ? v.reason
          : `${Math.round(v.span.awakeMs / 1000)}s, slowest ${v.slowestStep?.step}`;
      };
      return [id, row("first-token"), row("setup")];
    });
    expect(out).toEqual([
      [
        "conv-1797771984-pjjmhv",
        "121s, slowest dep-store",
        "120s, slowest dep-store",
      ],
      [
        "conv-1797771381-jtpql0",
        "121s, slowest fsmonitor",
        "120s, slowest fsmonitor",
      ],
      [
        "conv-1797772072-gyzycu",
        "62s, slowest dep-store",
        "61s, slowest dep-store",
      ],
      [
        "conv-1797771922-lbwhfq",
        "158s, slowest fsmonitor",
        "156s, slowest dep-store",
      ],
      ["conv-1797771861-qmgdbz", "not-reached", "191s, slowest fsmonitor"],
    ]);
  });
});
