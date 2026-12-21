import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appSelectorOf, loadMapping, normalizeBoxShadow } from "./part-metrics";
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
