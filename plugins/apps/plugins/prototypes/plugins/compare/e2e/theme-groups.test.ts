import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { groupsRead, type ThemeFacts } from "./theme-groups";

// A page as the in-page pass reads it: html > app scope > pane > row > title.
const page = (
  reads: ThemeFacts["reads"],
  decls: ThemeFacts["decls"],
): ThemeFacts => ({
  elements: [
    { parent: -1, desc: "html", counted: false },
    { parent: 0, desc: "div.app", counted: true },
    { parent: 1, desc: "div.pane", counted: true },
    { parent: 2, desc: "div.row", counted: true },
    { parent: 3, desc: "span.title", counted: true },
  ],
  reads,
  decls,
});

const owners = {
  "--list-title-role": "data-view",
  "--font-size-label": "type-scale",
  "--chart-1": "chart",
  "--heat-empty": "heatmap",
  "--muted": "color-palette",
  "--muted-foreground": "color-palette",
};
const groups = (f: ThemeFacts) =>
  groupsRead(f, owners)
    .map((g) => g.group)
    .sort();

describe("groupsRead", () => {
  test("a token named only by a custom property between it and the paint is read (a DataView type pick)", () => {
    // The pick scope on the row declares --role-pick from the part's token;
    // the title's role-pick class reads --role-pick in an if(style()).
    const f = page(
      [[4, ["--role-pick", "--font-size-label"]]],
      [[3, "--role-pick", ["--list-title-role"]]],
    );
    expect(groups(f)).toEqual(["data-view", "type-scale"]);
    expect(groupsRead(f, owners).find((g) => g.group === "data-view")).toEqual({
      group: "data-view",
      readBy: 1,
      samples: ["span.title"],
      varsRead: ["--list-title-role"],
    });
  });

  test("a var is resolved at the NEAREST element declaring it: a nearer literal shadows an outer token", () => {
    const f = page(
      [[4, ["--ink"]]],
      [
        [1, "--ink", ["--muted"]],
        [3, "--ink", []],
      ],
    );
    expect(groups(f)).toEqual([]);
  });

  test("the vars a declaration names resolve where it is declared, not where it is read", () => {
    // --row-ink: var(--tone) on the pane; --tone is declared on the app (a
    // token) and, deeper, on the title (a literal) — the pane's reads the app's.
    const f = page(
      [[4, ["--row-ink"]]],
      [
        [2, "--row-ink", ["--tone"]],
        [1, "--tone", ["--muted-foreground"]],
        [4, "--tone", []],
      ],
    );
    expect(groups(f)).toEqual(["color-palette"]);
  });

  test("a heat cell's inline color-mix reads the chart colour and the empty fill", () => {
    const f = page([[4, ["--chart-1", "--heat-empty"]]], []);
    expect(groups(f)).toEqual(["chart", "heatmap"]);
  });

  test("an app rule pointing a token at another token reads both", () => {
    const f = page([[4, ["--muted"]]], [[2, "--muted", ["--chart-1"]]]);
    expect(groups(f)).toEqual(["chart", "color-palette"]);
  });

  test("a result cut short by a cycle is not kept for another entry point", () => {
    // Reading --a first walks --a → --b → (--a: cycle); --b alone reaches --muted via --a.
    const f = page(
      [
        [4, ["--a"]],
        [3, ["--b"]],
      ],
      [
        [2, "--a", ["--b", "--muted"]],
        [2, "--b", ["--a"]],
      ],
    );
    const g = groupsRead(f, owners).find((x) => x.group === "color-palette");
    expect(g?.readBy).toBe(2);
  });

  test("a cycle of custom properties ends", () => {
    const f = page(
      [[4, ["--a"]]],
      [
        [3, "--a", ["--b", "--muted"]],
        [3, "--b", ["--a"]],
      ],
    );
    expect(groups(f)).toEqual(["color-palette"]);
  });

  test("a var nothing declares reads nothing", () => {
    expect(groups(page([[4, ["--nowhere"]]], []))).toEqual([]);
  });
});

// Facts dumped from the round 5 C Jukebox build (att-1797820987-5yc1sm), at
// 1440×900 dark: the All songs scene (a DataView list) and Explore (a
// heatmap). Cut down to the first readers of each group read and the
// declarations their resolution consults. The run on that build listed
// neither data-view on All songs nor chart / heatmap on Explore, and printed
// that every group the view reads was set: the pane's elements sit under a
// second `app:jukebox` scope element, which the in-page pass now counts (the
// facts are its output: this replays the resolution, not the counting).
describe("groupsRead on the round 5 C Jukebox pages", () => {
  const read = (name: string) =>
    JSON.parse(
      readFileSync(join(import.meta.dir, "fixtures", name), "utf8"),
    ) as { owners: Record<string, string>; facts: ThemeFacts };

  test("All songs reads the data-view group", () => {
    const { owners, facts } = read(
      "jukebox-round-5c-all.theme-facts.fixture.json",
    );
    const g = groupsRead(facts, owners).map((x) => x.group);
    expect(g).toContain("data-view");
    expect(g).toContain("material");
  });

  test("on All songs the shadow and surface-parts groups are reached only through custom properties", () => {
    const { owners, facts } = read(
      "jukebox-round-5c-all.theme-facts.fixture.json",
    );
    const chained = groupsRead(facts, owners).map((x) => x.group);
    const direct = groupsRead({ ...facts, decls: [] }, owners).map(
      (x) => x.group,
    );
    for (const g of ["shadow", "surface-parts"]) {
      expect(chained).toContain(g);
      expect(direct).not.toContain(g);
    }
  });

  test("Explore reads the chart and heatmap groups", () => {
    const { owners, facts } = read(
      "jukebox-round-5c-explore.theme-facts.fixture.json",
    );
    const g = groupsRead(facts, owners);
    expect(g.map((x) => x.group)).toEqual(
      expect.arrayContaining(["chart", "heatmap"]),
    );
    expect(g.find((x) => x.group === "chart")?.varsRead).toEqual(["--chart-1"]);
    expect(
      g
        .find((x) => x.group === "heatmap")
        ?.samples.some((s) => s.startsWith("div.heat-map")),
    ).toBe(true);
  });
});
