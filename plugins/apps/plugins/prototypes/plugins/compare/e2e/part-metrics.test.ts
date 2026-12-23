import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { errors, type Frame, type Locator, type Page } from "playwright";
import {
  appSelectorOf,
  loadMapping,
  normalizeBoxShadow,
  runAppSetup,
  scrollToTarget,
  stepErrorReason,
  type AppSetupStep,
} from "./part-metrics";
import { familyKey } from "./values";

const REAL =
  "rgba(0, 0, 0, 0.42) 0px 16px 44px 0px, rgba(255, 255, 255, 0.12) 0px 1px 0px 0px inset";
const PLACEHOLDER = "rgba(0, 0, 0, 0) 0px 0px 0px 0px";

describe("normalizeBoxShadow", () => {
  test("drops transparent placeholder layers", () => {
    const app = `${[PLACEHOLDER, PLACEHOLDER, PLACEHOLDER, PLACEHOLDER].join(", ")}, ${REAL}`;
    expect(normalizeBoxShadow(app)).toBe(normalizeBoxShadow(REAL));
    expect(normalizeBoxShadow(REAL)).toBe(REAL);
  });
  test("nothing visible reads none", () => {
    expect(normalizeBoxShadow(`${PLACEHOLDER}, ${PLACEHOLDER}`)).toBe("none");
    expect(normalizeBoxShadow("none")).toBe("none");
  });
  test("modern colour functions with a slash alpha", () => {
    expect(normalizeBoxShadow("oklab(0 0 0 / 0) 0px 0px 0px 0px")).toBe("none");
    expect(normalizeBoxShadow("oklab(0 0 0 / 0.3) 0px 2px 4px 0px")).toBe(
      "oklab(0 0 0 / 0.3) 0px 2px 4px 0px",
    );
  });
});

describe("familyKey", () => {
  test("a variable font's file name is the same family", () => {
    expect(familyKey("Inter Variable")).toBe(familyKey("Inter"));
    expect(familyKey("Inter VF")).toBe(familyKey("inter"));
  });
  test("different families stay apart", () => {
    expect(familyKey("Inter")).not.toBe(familyKey("Geist"));
    expect(familyKey("Variable Sans")).toBe("variable sans");
  });
});

describe("appSelectorOf", () => {
  test("a part, a slot, or a selector names the app side", () => {
    expect(appSelectorOf({ part: "dv.search", mock: ".s" })).toBe(
      '[data-part~="dv.search"]',
    );
    expect(appSelectorOf({ slot: "slider", mock: ".z input" })).toBe(
      '[data-slot="slider"]',
    );
    expect(
      appSelectorOf({ label: "composer", mock: ".c", app: ".studio-composer" }),
    ).toBe(".studio-composer");
  });
  test("an app selector beside a slot replaces its default", () => {
    expect(
      appSelectorOf({
        slot: "segmented-control-item",
        mock: ".on",
        app: '[data-slot="segmented-control-item"][aria-checked="true"]',
      }),
    ).toBe('[data-slot="segmented-control-item"][aria-checked="true"]');
  });
});

describe("loadMapping scene", () => {
  const dir = mkdtempSync(join(tmpdir(), "part-metrics-"));
  const path = join(dir, "mapping.json");
  writeFileSync(
    path,
    JSON.stringify({
      proto: "proto-x",
      decisions: [
        {
          on: "view",
          scene: "detail",
          kind: "open",
          reason: "another pane's",
        },
        {
          on: "mock",
          mock: ".kbd",
          scene: "menu",
          kind: "open",
          reason: "key hints",
        },
      ],
      parts: [
        { label: "hero", mock: ".hero", app: ".hero", scene: "start" },
        { label: "menu", mock: ".menu", app: ".menu", scene: "menu" },
        { label: "bar", mock: ".bar", app: ".bar" },
      ],
    }),
  );
  const states = ["start", "menu", "detail"];
  const keys = (state: string): string[] =>
    loadMapping(path, "proto-x", [], {}, states, state).targets.map(
      (t) => t.key,
    );
  test("decisions apply by state; a view's applies everywhere", () => {
    const ats = (state: string): string[] =>
      loadMapping(path, "proto-x", [], {}, states, state).decisions.map(
        (d) => d.at,
      );
    expect(ats("start")).toEqual(["decisions.0"]);
    expect(ats("menu")).toEqual(["decisions.0", "decisions.1"]);
  });
  test("the start is named like any scene", () => {
    expect(keys("start")).toEqual(["hero", "bar"]);
    expect(keys("menu")).toEqual(["menu", "bar"]);
  });
});

describe("loadMapping seeds", () => {
  const dir = mkdtempSync(join(tmpdir(), "part-metrics-seeds-"));
  const path = join(dir, "mapping.json");
  const SEED =
    "plugins/apps/plugins/flashcards/plugins/qa/e2e/ml-sample-seed.ts";
  const OTHER =
    "plugins/apps/plugins/flashcards/plugins/round/e2e/compare-scene-seed.ts";
  writeFileSync(
    path,
    JSON.stringify({
      proto: "proto-x",
      seeds: [
        { module: SEED, note: "every state" },
        { module: OTHER, scenes: ["menu"], note: "the menu's round" },
      ],
      parts: [{ mock: ".bar", app: ".bar", label: "bar" }],
    }),
  );
  const states = ["start", "menu"];
  const seeds = (state: string | null): string[] =>
    loadMapping(path, "proto-x", [], {}, states, state).seeds.map(
      (s) => s.module,
    );
  test("a seed applies to its scenes, or to every state without any", () => {
    expect(seeds("start")).toEqual([SEED]);
    expect(seeds("menu")).toEqual([SEED, OTHER]);
    expect(seeds(null)).toEqual([SEED]);
  });
});

// Playwright's own words for a click on an element another one covers (its
// call log, as an actionability retry loop writes it).
const COVERED_CLICK = `locator.click: Timeout 5000ms exceeded.
Call log:
  - waiting for locator(':nth-child(3 of .fc-section[data-parent]) .caret')
    - locator resolved to <button class="caret" aria-label="Fold">…</button>
  - attempting click action
    2 × waiting for element to be visible, enabled and stable
      - element is visible, enabled and stable
      - scrolling into view if needed
      - done scrolling
      - <div class="fc-deck-modes">…</div> intercepts pointer events
    - retrying click action
    - waiting 20ms
`;

/**
 * A framed app whose selectors each match one element and whose actions do
 * what \`act\` says: the steps' outcomes without a browser.
 */
function fakeApp(act: {
  count?: (selector: string) => number;
  click?: (selector: string) => Promise<void>;
  type?: (selector: string) => Promise<void>;
  goto?: (url: string) => Promise<void>;
  /** Reads of the scroller before the first turn of the wheel lands; turns sent meanwhile land with it. */
  lateReads?: number;
  /** A list 1000 px long in a 100 px scroller, its row drawn once within a screen of `rowAt`. */
  rowAt?: number;
}): { page: Page; frame: Frame; acted: string[] } {
  const acted: string[] = [];
  let top = 0;
  let late = act.lateReads ?? 0;
  let queued = 0;
  const land = () => {
    top = Math.min(900, Math.max(0, top + queued));
    queued = 0;
  };
  const locator = (selector: string) =>
    ({
      click: async () => {
        acted.push(`click ${selector}`);
        await act.click?.(selector);
      },
      pressSequentially: async () => {
        acted.push(`type ${selector}`);
        await act.type?.(selector);
      },
      hover: async () => {},
      evaluate: async () => {
        if (queued !== 0 && late > 0 && --late === 0) land();
        const off = (act.rowAt ?? Infinity) - (top + 50);
        return {
          top,
          max: 900,
          height: 100,
          off: Math.abs(off) < 100 ? off : null,
        };
      },
    }) as unknown as Locator;
  const frame = {
    url: () => "http://app.localhost/flashcards?embed=1",
    goto: async (url: string) => {
      acted.push(`goto ${url}`);
      await act.goto?.(url);
    },
    // clickCountInPage: one element per selector; then the settle's frames.
    evaluate: async (_fn: unknown, arg?: { selector: string }) => ({
      count: arg === undefined ? 1 : (act.count?.(arg.selector) ?? 1),
    }),
    waitForLoadState: async () => {},
    locator,
  } as unknown as Frame;
  const page = {
    waitForTimeout: async () => {},
    mouse: {
      wheel: async (_x: number, y: number) => {
        queued += y;
        if (late === 0) land();
        acted.push(`at ${top}`);
      },
    },
  } as unknown as Page;
  return { page, frame, acted };
}

describe("runAppSetup", () => {
  test("a click on a covered element fails its step, naming what covers it, and the steps after it do not run", async () => {
    const app = fakeApp({
      click: async (selector) => {
        if (selector === ".caret") throw new errors.TimeoutError(COVERED_CLICK);
      },
    });
    const steps: AppSetupStep[] = [
      { kind: "click", click: ".deck" },
      { kind: "click", click: ".caret" },
      { kind: "click", click: ".after" },
    ];
    const outcome = await runAppSetup(
      app.page,
      { frame: app.frame, root: null },
      steps,
    );
    expect(outcome).toEqual({
      kind: "failed",
      step: "app setup click .caret",
      reason:
        'locator.click: Timeout 5000ms exceeded. — <div class="fc-deck-modes">…</div> intercepts pointer events',
    });
    expect(app.acted).toEqual(["click .deck", "click .caret"]);
  });

  test("a goto the frame refuses fails its step with the error's own stack", async () => {
    const app = fakeApp({
      goto: async () => {
        throw new Error("frame.goto: net::ERR_CONNECTION_REFUSED");
      },
    });
    const outcome = await runAppSetup(
      app.page,
      { frame: app.frame, root: null },
      [{ kind: "goto", goto: "/flashcards/deck" }],
    );
    expect(outcome.kind).toBe("failed");
    if (outcome.kind !== "failed") return;
    expect(outcome.step).toBe("app setup goto /flashcards/deck");
    expect(outcome.reason).toContain(
      "Error: frame.goto: net::ERR_CONNECTION_REFUSED",
    );
  });

  test("a selector matching no element fails its step before acting", async () => {
    const app = fakeApp({
      count: (selector) => (selector === ".gone" ? 0 : 1),
    });
    const outcome = await runAppSetup(
      app.page,
      { frame: app.frame, root: null },
      [
        { kind: "type", type: ".gone", text: "toki" },
        { kind: "click", click: ".after" },
      ],
    );
    expect(outcome).toEqual({
      kind: "failed",
      step: 'app setup type "toki" into .gone',
      reason: "matches nothing",
    });
    expect(app.acted).toEqual([]);
  });

  test("a goto in an inline exhibit fails its step", async () => {
    const app = fakeApp({});
    const outcome = await runAppSetup(
      app.page,
      { frame: app.frame, root: "[data-exhibit]" },
      [{ kind: "goto", goto: "/flashcards" }],
    );
    expect(outcome).toEqual({
      kind: "failed",
      step: "app setup goto /flashcards",
      reason:
        "the counterpart is not a framed app (an inline exhibit has no URL to move)",
    });
  });

  test("steps that all act are done", async () => {
    const app = fakeApp({});
    const outcome = await runAppSetup(
      app.page,
      { frame: app.frame, root: null },
      [{ kind: "click", click: ".deck" }],
    );
    expect(outcome).toEqual({ kind: "done" });
  });
});

describe("runAppSetup scrollTo", () => {
  const step: AppSetupStep = {
    kind: "scrollTo",
    scrollTo: ".row",
    in: ".list",
  };
  const run = (app: ReturnType<typeof fakeApp>) =>
    runAppSetup(app.page, { frame: app.frame, root: null }, [
      step,
      { kind: "click", click: ".row" },
    ]);

  const scroll = async (act: Parameters<typeof fakeApp>[0]) => {
    const app = fakeApp(act);
    const reason = await scrollToTarget(
      app.page,
      app.frame.locator(".list"),
      ".row",
    );
    return { reason, at: app.acted.at(-1) };
  };

  test("a row further down is wheeled to until drawn, then brought to the middle", async () => {
    expect(await scroll({ rowAt: 500 })).toEqual({
      reason: null,
      at: "at 450",
    });
  });

  test("turns of the wheel that land late never carry the list past the row", async () => {
    expect(await scroll({ rowAt: 200, lateReads: 5 })).toEqual({
      reason: null,
      at: "at 150",
    });
  });

  test("a row too near the top or the end to centre comes as near as it can", async () => {
    expect(await scroll({ rowAt: 10 })).toEqual({
      reason: null,
      at: undefined,
    });
    expect(await scroll({ rowAt: 990 })).toEqual({
      reason: null,
      at: "at 900",
    });
  });

  test("a list with no such row fails at its end, and nothing is clicked", async () => {
    const app = fakeApp({});
    expect(await run(app)).toEqual({
      kind: "failed",
      step: "app setup scroll .list to .row",
      reason: "matches nothing down to the scroller's end",
    });
    expect(app.acted.at(-1)).toBe("at 900");
  });

  test("a scroller matching several elements is never scrolled", async () => {
    const app = fakeApp({ count: () => 2 });
    expect(await run(app)).toMatchObject({
      reason: "matches 2 elements, needs exactly one",
    });
    expect(app.acted).toEqual([]);
  });
});

describe("stepErrorReason", () => {
  test("reads the blocker through the escape codes Playwright dims its call log with on a terminal", () => {
    const dimmed = COVERED_CLICK.split("\n")
      .map((l, i) => (i === 0 ? l : `\x1b[2m${l}\x1b[22m`))
      .join("\n");
    expect(stepErrorReason(new errors.TimeoutError(dimmed))).toBe(
      'locator.click: Timeout 5000ms exceeded. — <div class="fc-deck-modes">…</div> intercepts pointer events',
    );
  });

  test("names each distinct blocker once, in the order first logged, never the line saying it was actionable", () => {
    const msg = `locator.click: Timeout 5000ms exceeded.
Call log:
  - waiting for locator('.caret')
    - locator resolved to <button class="caret">…</button>
  - attempting click action
    2 × waiting for element to be visible, enabled and stable
      - element is not visible
    - retrying click action
    - waiting for element to be visible, enabled and stable
      - element is not stable
    - retrying click action
    - waiting for element to be visible, enabled and stable
      - element is not visible
`;
    expect(stepErrorReason(new errors.TimeoutError(msg))).toBe(
      "locator.click: Timeout 5000ms exceeded. — element is not visible; element is not stable",
    );
  });

  test("a timeout whose log names no blocker is its first line", () => {
    expect(
      stepErrorReason(
        new errors.TimeoutError(
          'page.waitForLoadState: Timeout 30000ms exceeded.\nCall log:\n  - waiting for "load" event\n',
        ),
      ),
    ).toBe("page.waitForLoadState: Timeout 30000ms exceeded.");
  });

  test("a thrown non-Error is said as thrown", () => {
    expect(stepErrorReason("boom")).toBe("threw boom");
  });
});
