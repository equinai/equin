import { describe, expect, test } from "bun:test";
import {
  attachReads,
  isReplaced,
  openEntries,
  openItems,
  openItemsText,
  traceRequests,
  type TokenValue,
  type TraceRead,
} from "./open-items";
import {
  coveringPairDecision,
  DecisionEntrySchema,
  emptySighting,
  isAboutPair,
  judge,
  parseDecisions,
} from "./decisions";
import type { PairDifference } from "./pair-differences";
import type { TokenOwner, ValueSource } from "./value-source";
import type { RawColor } from "./values";
import type { TracedProp } from "./verdicts";

const TOL = { px: 0.5, de: 3 };
const rgb = (r: number, g: number, b: number): RawColor => ({
  css: `rgb(${r}, ${g}, ${b})`,
  rgba: [r, g, b, 1],
});
const FAINT = rgb(0x6b, 0x6b, 0x76);
const MUTED = rgb(0xa3, 0xa3, 0xad);
const OWNER: TokenOwner = { group: "g", file: "plugins/ui/g/core/group.ts" };

const token = (name: string, where = ".x"): ValueSource => ({
  kind: "token",
  declaration: { name: "p", value: `var(${name})`, where },
  token: name,
  owner: OWNER,
  via: [name],
  setAt: ":root",
});
const NONE: ValueSource = { kind: "none", reset: null };

/** What one difference's element answers: its source per prop, and its computed px. */
interface Case {
  diff: PairDifference;
  sources: Record<string, ValueSource>;
  px?: number;
  picks?: string[];
  owner?: string;
  classes?: string[];
  file?: string;
}

let node = 0;
const at = (
  part: string,
  aspect: PairDifference["aspect"],
  props: TracedProp[],
  over: Partial<PairDifference> = {},
): PairDifference => ({
  state: "start",
  area: "main",
  part,
  el: "span",
  aspect,
  what: `${aspect} differs`,
  how: "text",
  app: 1,
  shows: 0.01,
  trace: { node: node++, on: aspect === "colour" ? "words" : "self", props },
  ...over,
});
const ink = (part: string, source: ValueSource): Case => ({
  diff: at(part, "colour", [{ prop: "color", mock: { color: FAINT } }], {
    what: "text #6b6b76 → #a3a3ad (ΔE 21.7)",
  }),
  sources: { color: source },
});
const length = (
  part: string,
  prop: string,
  mock: number,
  source: ValueSource,
  over: Partial<Case> = {},
): Case => ({
  diff: at(part, "spacing", [{ prop, mock: { px: mock } }]),
  sources: { [prop]: source },
  ...over,
});

function items(cases: Case[], values: Record<string, TokenValue> = {}) {
  const reads = new Map<string, TraceRead>(
    cases.map((c) => [
      `${c.diff.trace.on}-${c.diff.trace.node}`,
      {
        kind: "read",
        element: "span.label",
        classes: c.classes ?? [],
        root: 0,
        stamped: true,
        source: null,
        owner: {
          name: c.owner ?? "Station",
          file: c.file ?? "plugins/apps/plugins/jukebox/web/pane.tsx",
          line: "12",
        },
        usedAt: null,
        props: Object.fromEntries(
          Object.entries(c.sources).map(([p, source]) => [
            p,
            {
              source,
              picks: (c.picks ?? []).map((t) => ({ token: t, owner: OWNER })),
              px: c.px ?? null,
            },
          ]),
        ),
      },
    ]),
  );
  return openItems(
    attachReads({
      diffs: cases.map((c) => c.diff),
      reads,
      tokenValues: [new Map(Object.entries(values))],
    }),
    TOL,
  );
}
const parts = (its: ReturnType<typeof items>): string[][] =>
  its.map((i) => i.diffs.map((d) => d.part));

describe("an item is the change that closes its differences", () => {
  const tones = {
    "--muted-foreground": { color: MUTED },
    "--faint-foreground": { color: FAINT },
  };

  test("the right token, the wrong one picked: the tone holding the mock's ink is named", () => {
    const its = items(
      [
        ink("songs", token("--muted-foreground")),
        ink("plays", token("--muted-foreground")),
        ink("inherited", NONE),
      ],
      tones,
    );
    expect(parts(its)).toEqual([["songs", "plays"], ["inherited"]]);
    expect(its[0]!.change).toContain(
      'use tone="faint" instead of tone="muted"',
    );
    expect(its[1]!.change).toContain('use tone="faint" on these words');
  });

  test("the body's ink is no tone; a colour set by hand is named as such", () => {
    const body = {
      "--muted-foreground": { color: MUTED },
      "--foreground": { color: FAINT },
    };
    const title = ink("title", token("--muted-foreground"));
    const [it] = items(
      [{ ...title, classes: ["text-muted-foreground"] }],
      body,
    );
    expect(it!.change).toContain('use tone="default" instead of tone="muted"');
    // The ink is what the words sit in (a link Button's): no tone to drop.
    const [inherited] = items([title], body);
    expect(inherited!.change).not.toContain('tone="default"');
    const [hand] = items(
      [
        ink("title", {
          kind: "literal",
          declaration: { name: "color", value: "#a3a3ad", where: ".hand" },
          unowned: [],
        }),
      ],
      tones,
    );
    expect(hand!.change).toContain("they read color: #a3a3ad (.hand)");
  });

  test("a part's own ink token is a setting, whatever tone holds the colour", () => {
    const [it] = items([ink("row", token("--tree-row-foreground"))], tones);
    expect(it!.change).toContain(
      "in the theme, set --tree-row-foreground to #6b6b76",
    );
  });

  test("a setting closes its differences only when they all want one value of it", () => {
    const one = items([
      length("a", "height", 31, token("--row-h")),
      length("b", "height", 31, token("--row-h"), { owner: "Shelf" }),
    ]);
    expect(parts(one)).toEqual([["a", "b"]]);
    expect(one[0]!.change).toContain("set --row-h to 31px");
    // Wanted two ways, or the mock having none of it: each component's.
    const two = items([
      length("a", "height", 31, token("--row-h")),
      length("b", "height", 20, token("--row-h"), { owner: "Shelf" }),
      length("c", "padding-left", 0, token("--pad"), { owner: "Hero" }),
    ]);
    expect(two.map((i) => i.change.split(" (")[0])).toEqual([
      "in Station",
      "in Shelf",
      "in Hero",
    ]);
    // One element wanting a token at two values (its width and height).
    const d = length("icon", "width", 16, token("--row-h"));
    d.diff.trace.props.push({ prop: "height", mock: { px: 21 } });
    d.sources.height = token("--row-h");
    expect(items([d])[0]!.change).toStartWith("in Station");
  });

  test("a setting is asked by every difference reading it, those it cannot close included", () => {
    const pads = (part: string, x: number, y: number): Case => {
      const c = length(part, "padding-top", y, token("--pad-card"));
      c.diff.trace.props.push({ prop: "padding-left", mock: { px: x } });
      c.sources["padding-left"] = token("--pad-card");
      return c;
    };
    expect(items([pads("panel", 18, 18)])[0]!.change).toContain(
      "set --pad-card to 18px",
    );
    // A tile asking 16 and 14 of the same token; another part asking none.
    for (const other of [pads("tile", 16, 14), pads("bare", 0, 0)])
      for (const it of items([pads("panel", 18, 18), other]))
        expect(it.change).not.toContain("set --pad-card");
    // Computed from it elsewhere: moving it moves that too.
    const half: ValueSource = {
      kind: "derived",
      declaration: { name: "p", value: "calc(var(--row-h) / 2)", where: ".x" },
      tokens: [{ token: "--row-h", owner: OWNER }],
    };
    const its = items([
      length("a", "height", 31, token("--row-h")),
      length("b", "padding-top", 31, half),
    ]);
    expect(its[0]!.change).not.toContain("set --row-h");
    expect(items([length("b", "padding-top", 15, half)])[0]!.change).toContain(
      "set --row-h so what reads it comes to 15px",
    );
  });

  test("a step of the spacing scale is the component's pick, never a setting", () => {
    const its = items([length("a", "row-gap", 14, token("--space-sm"))], {
      "--space-md": { px: 14 },
      "--op-status-icon": { px: 14 },
    });
    expect(its[0]!.change).toStartWith("in Station");
    const text = openItemsText({ items: its, full: 1, file: "f", tol: TOL });
    expect(text).toContain("row-gap from --space-sm; --space-md holds 14px");
    // The same number under an unrelated name is a coincidence.
    expect(text).not.toContain("--op-status-icon");
  });

  test("a declaration that does not compute to what is seen is not named", () => {
    const place = (seen: number): Case => ({
      diff: at("a", "spacing", [
        { prop: "row-gap", mock: { px: 123.4 }, seen },
      ]),
      sources: { "row-gap": token("--tile-gap") },
      px: 2,
    });
    expect(items([place(60)])[0]!.change).toStartWith("in Station");
    expect(items([place(2)])[0]!.change).toContain("set --tile-gap");
  });

  test("the theme holds the value on another part of the same name", () => {
    // As Tailwind declares it: the token among its empty ring layers; the
    // element says it is a card by its classes, its component does not.
    const [it] = items(
      [
        {
          diff: at("tile", "shape", [
            { prop: "box-shadow", mock: { text: "none" } },
          ]),
          sources: {
            "box-shadow": {
              kind: "derived",
              declaration: {
                name: "box-shadow",
                value: "var(--tw-ring-shadow), var(--tw-shadow)",
                where: ".shadow-sm",
              },
              tokens: [{ token: "--shadow-sm", owner: OWNER }],
            },
          },
          owner: "TopArtists",
          classes: ["rounded-card", "p-card", "shadow-sm"],
        },
      ],
      {
        "--part-card-shadow": { text: "none" },
        "--part-menu-shadow": { text: "none" },
      },
    );
    expect(it!.change).toContain(
      "the shared part that reads --part-card-shadow",
    );
    expect(it!.change).toContain("they read --shadow-sm");
  });

  test("type: a role holding the mock's metrics, a pick of the theme's, else the role itself", () => {
    const roles: Record<string, TokenValue> = {
      "--font-scale": { text: "1" },
      "--font-size-label": { px: 14 },
      "--line-height-label": { px: 17 },
      "--font-weight-label": { text: "400" },
      "--font-weight-label-strong": { text: "600" },
    };
    const type = (weight: number, picks?: string[]): Case => {
      const diff = at("title", "type", [
        { prop: "font-size", mock: { px: 14 } },
      ]);
      diff.trace.type = { size: 14, weight, lineHeight: 17 };
      return {
        diff,
        sources: { "font-size": token("--font-size-body") },
        picks,
      };
    };
    expect(items([type(600)], roles)[0]!.change).toContain(
      'use variant="label" strong on these words, not the body role',
    );
    expect(items([type(500)], roles)[0]!.change).toContain(
      "set the theme's body role to the mock's 14px / 500 / line 17",
    );
    expect(
      items([type(600, ["--list-title-role"])], roles)[0]!.change,
    ).toContain("the theme picks this type: set --list-title-role");
    // The role it already draws, with another weight; and a difference no
    // role sets (the case) is never another role's.
    const strong = type(400);
    strong.sources = { "font-weight": token("--font-weight-label-strong") };
    strong.diff.trace.props = [{ prop: "font-weight", mock: { text: "400" } }];
    expect(items([strong], roles)[0]!.change).toContain(
      'use variant="label" on these words as it is',
    );
    const caps = type(400);
    caps.sources = { "text-transform": NONE };
    caps.diff.trace.props = [
      { prop: "text-transform", mock: { text: "uppercase" } },
    ];
    expect(items([caps], roles)[0]!.change).toStartWith("in Station");
  });

  test("words whose type the theme picks still ask their ink's setting", () => {
    const c = ink("Electro", token("--group-label-ink"));
    const type = at("Electro", "type", [
      { prop: "font-size", mock: { px: 15 } },
    ]);
    type.trace = {
      ...type.trace,
      node: c.diff.trace.node,
      on: "words",
      type: { size: 15, weight: 700, lineHeight: 18 },
    };
    // One element, read once: its picks stand beside its ink.
    const sources = { ...c.sources, "font-size": token("--font-size-body") };
    const picks = ["--group-label-role"];
    const its = items([
      { ...c, sources, picks },
      { diff: type, sources, picks },
    ]);
    expect(its.map((i) => i.change).join("\n")).toContain(
      "set --group-label-ink to #6b6b76",
    );
    expect(its.map((i) => i.change).join("\n")).toContain(
      "the theme picks this type: set --group-label-role",
    );
  });

  test("a shared part is used by its settings, not edited", () => {
    const [it] = items([
      length("a", "padding-top", 4, NONE, {
        owner: "Row",
        file: "plugins/primitives/plugins/css/plugins/row/web/row.tsx",
      }),
    ]);
    expect(it!.change).toContain("in the shared part Row");
    expect(it!.change).toContain("a primitive gap to file");
  });

  test("glyphs are one item per area; a padding on another wrapper is nothing to see", () => {
    const its = items([
      { diff: at("Play", "icon", []), sources: {} },
      { diff: at("Next", "icon", []), sources: {} },
      {
        diff: at("page", "spacing", [], { cancels: true, shows: 0 }),
        sources: {},
      },
    ]);
    expect(parts(its)).toEqual([["Play", "Next"], ["page"]]);
    expect(its[0]!.change).toContain("the glyphs of the main");
    expect(its[1]!.change).toContain("nothing to see");
  });
});

test("the most visible first, by the view a change shows most in", () => {
  const small = length("small", "height", 3, token("--a"));
  const big = length("big", "height", 3, token("--b"));
  // On many views, a little in each.
  const twice = ["start", "all", "explore"].map((state) => ({
    ...small,
    diff: { ...small.diff, state, shows: 0.02 },
  }));
  const its = items([...twice, { ...big, diff: { ...big.diff, shows: 0.03 } }]);
  expect(its.map((i) => [i.diffs[0]!.part, i.shows])).toEqual([
    ["big", 0.03],
    ["small", 0.02],
  ]);
  const text = openItemsText({ items: its, full: 2, file: "f", tol: TOL });
  expect(text).toContain("open items: 2 item(s) for the 4");
  expect(text).toContain("[3 views]");
});

test("an item's entry names every part, its aspects and each verdict once", () => {
  const its = items([
    ink("songs", token("--x-ink")),
    ink("plays", token("--x-ink")),
    ink("songs", token("--x-ink")),
  ]);
  expect(openEntries(its)).toEqual([
    {
      on: "pair",
      kind: "open",
      reason: expect.stringContaining("set --x-ink to #6b6b76"),
      area: "main",
      parts: ["songs", "plays"],
      aspect: "colour",
      against: ["text #6b6b76 → #a3a3ad"],
    },
  ]);
});

test("written back, the entries hold every difference and none reads as gone", () => {
  // Two components: the first entry (two parts, two verdicts) also holds the
  // second item's difference, whose verdict no other entry may then claim.
  const of = (part: string, what: string, owner: string): Case => {
    const c = length(part, "height", 0, NONE, { owner });
    c.diff.what = what;
    return c;
  };
  const its = items([
    of("a", "gap 4 → 8", "Station"),
    of("a", "gap 4 → 8", "Station"),
    of("b", "gap 6 → 12", "Station"),
    of("a", "gap 6 → 12", "Shelf"),
    of("c", "gap 6 → 12", "Shelf"),
    of("b", "gap 4 → 8", "Hero"),
  ]);
  const entries = openEntries(its);
  expect(entries.map((e) => [e.parts, e.against])).toEqual([
    [
      ["a", "b"],
      ["gap 4 → 8", "gap 6 → 12"],
    ],
    [["c"], ["gap 6 → 12"]],
  ]);
  const { decisions, problems } = parseDecisions(
    entries.map((e) => DecisionEntrySchema.parse(e)),
    ["start"],
  );
  expect(problems).toEqual([]);
  const diffs = its.flatMap((it) => it.diffs);
  for (const d of diffs)
    expect(coveringPairDecision(d, decisions)).not.toBeNull();
  for (const d of decisions)
    expect(
      judge(
        d,
        {
          ...emptySighting(),
          states: ["start"],
          pairsInScope: 1,
          pairDiffs: diffs
            .filter((x) => d.target.on === "pair" && isAboutPair(d.target, x))
            .map((diff) => ({
              diff,
              covered: coveringPairDecision(diff, decisions) === d,
              decided: true,
            })),
        },
        null,
        true,
      ),
    ).toEqual({ kind: "open" });
  // What an entry staying in the mapping holds is written in no other.
  expect(openEntries(its, () => true)).toEqual([]);
});

test("a run replaces the entries it wrote under its own picks, never one written by hand", () => {
  const entry = {
    on: "pair",
    kind: "open",
    reason: "not decided (open item 3): use another tone",
    when: { theme: "dark", density: "cozy" },
  };
  const picks = { density: "cozy", theme: "dark" };
  expect(isReplaced(entry, picks)).toBe(true);
  expect(
    isReplaced({ ...entry, reason: "not decided: main · size" }, picks),
  ).toBe(true);
  expect(
    isReplaced({ ...entry, reason: "asked the user, waiting" }, picks),
  ).toBe(false);
  expect(
    isReplaced({ ...entry, reason: "not decided yet, asked the user" }, picks),
  ).toBe(false);
  expect(isReplaced({ ...entry, scene: "menu" }, picks)).toBe(false);
  expect(isReplaced({ ...entry, when: undefined }, picks)).toBe(false);
  expect(isReplaced({ ...entry, kind: "tool-limit" }, picks)).toBe(false);
  expect(isReplaced(entry, { theme: "light", density: "cozy" })).toBe(false);
});

test("one request per element, every prop asked of it", () => {
  const a = length("a", "height", 1, NONE).diff;
  const b = {
    ...a,
    trace: { ...a.trace, props: [{ prop: "row-gap", mock: { px: 4 } }] },
  };
  expect(traceRequests([a, b]).map((r) => r.props)).toEqual([
    ["height", "row-gap"],
  ]);
});
