import { describe, expect, test } from "bun:test";
import {
  cdpCascade,
  describeSource,
  sourceOf,
  themePicks,
  type CdpMatched,
  type CdpProperty,
  type CdpRuleMatch,
  type TokenOwner,
} from "./value-source";

const decl = (name: string, value: string, important = false): CdpProperty => ({
  name,
  value,
  important,
  range: {},
});
const rule = (
  selector: string,
  props: CdpProperty[],
  origin = "regular",
): CdpRuleMatch => ({
  rule: {
    origin,
    selectorList: { text: selector },
    style: { cssProperties: props },
  },
});

const owners = new Map<string, TokenOwner>([
  [
    "--part-pane-pad-x",
    { group: "surface-parts", file: "surface-parts-tokens.ts" },
  ],
  ["--spacing", { group: "shape", file: "shape-tokens.ts" }],
  ["--foreground", { group: "color-palette", file: "palette-tokens.ts" }],
]);

describe("sourceOf", () => {
  test("a bare token var names its group", () => {
    const m: CdpMatched = {
      matchedCSSRules: [
        rule(".pane", [decl("padding-left", "var(--part-pane-pad-x)")]),
      ],
    };
    const s = sourceOf(cdpCascade(m), "padding-left", owners);
    expect(s).toMatchObject({ kind: "token", token: "--part-pane-pad-x" });
    expect(describeSource("padding-left", s!)).toContain(
      'token --part-pane-pad-x (group "surface-parts"',
    );
  });

  test("a shorthand sets the longhand; the later rule wins, !important over both", () => {
    const m: CdpMatched = {
      matchedCSSRules: [
        rule(".a", [decl("padding", "4px", true)]),
        rule(".b", [decl("padding-inline", "var(--part-pane-pad-x)")]),
      ],
    };
    expect(sourceOf(cdpCascade(m), "padding-left", owners)).toMatchObject({
      kind: "literal",
      declaration: { name: "padding", value: "4px", where: ".a" },
    });
    const n: CdpMatched = {
      matchedCSSRules: [
        rule(".a", [decl("padding", "4px")]),
        rule(".b", [decl("padding-inline", "var(--part-pane-pad-x)")]),
      ],
    };
    expect(sourceOf(cdpCascade(n), "padding-left", owners)).toMatchObject({
      kind: "token",
    });
  });

  test("a local var is followed to the token it is", () => {
    const m: CdpMatched = {
      matchedCSSRules: [
        rule(".x", [
          decl("--gutter", "var(--part-pane-pad-x)"),
          decl("padding-left", "var(--gutter)"),
        ]),
      ],
    };
    expect(sourceOf(cdpCascade(m), "padding-left", owners)).toMatchObject({
      kind: "token",
      token: "--part-pane-pad-x",
      via: ["--gutter", "--part-pane-pad-x"],
    });
  });

  test("a calc over a token is derived: no token sets it alone", () => {
    const m: CdpMatched = {
      matchedCSSRules: [
        rule(".px-2\\.5", [decl("padding-left", "calc(var(--spacing) * 2.5)")]),
      ],
    };
    const s = sourceOf(cdpCascade(m), "padding-left", owners)!;
    expect(s).toMatchObject({ kind: "derived" });
    expect(describeSource("padding-left", s)).toContain(
      "no token holds this value alone",
    );
  });

  test("a literal, an unowned var, and no declaration are gaps", () => {
    const lit: CdpMatched = {
      inlineStyle: { cssProperties: [decl("padding-left", "10px")] },
    };
    expect(sourceOf(cdpCascade(lit), "padding-left", owners)).toMatchObject({
      kind: "literal",
      declaration: { where: "style attribute" },
    });
    const local: CdpMatched = {
      matchedCSSRules: [
        rule(".x", [
          decl("padding-left", "var(--mine)"),
          decl("--mine", "6px"),
        ]),
      ],
    };
    expect(sourceOf(cdpCascade(local), "padding-left", owners)).toMatchObject({
      kind: "literal",
      unowned: ["--mine"],
    });
    const ua: CdpMatched = {
      matchedCSSRules: [
        rule("button", [decl("padding-left", "6px")], "user-agent"),
      ],
    };
    expect(sourceOf(cdpCascade(ua), "padding-left", owners)).toEqual({
      kind: "none",
      reset: null,
    });
    expect(sourceOf(cdpCascade(ua), "x", owners)).toBeNull();
  });

  test("an inherited property comes from the nearest ancestor declaring it", () => {
    const m: CdpMatched = {
      matchedCSSRules: [rule("span", [decl("padding-left", "1px")])],
      inherited: [
        {
          matchedCSSRules: [rule(".row", [decl("color", "var(--foreground)")])],
        },
        { matchedCSSRules: [rule("body", [decl("color", "black")])] },
      ],
    };
    expect(sourceOf(cdpCascade(m), "color", owners)).toMatchObject({
      kind: "token",
      token: "--foreground",
      declaration: { where: ".row (inherited)" },
    });
    // A non-inherited property never looks up.
    expect(sourceOf(cdpCascade(m), "background-color", owners)).toEqual({
      kind: "none",
      reset: null,
    });
  });

  test("an expanded longhand is skipped for its written shorthand", () => {
    const m: CdpMatched = {
      matchedCSSRules: [
        rule(".p", [
          decl("padding", "var(--part-pane-pad-x)"),
          { name: "padding-left", value: "" },
        ]),
      ],
    };
    expect(sourceOf(cdpCascade(m), "padding-left", owners)).toMatchObject({
      kind: "token",
    });
  });

  test("a shorthand gives each longhand its own part", () => {
    const pad: CdpMatched = {
      matchedCSSRules: [
        rule(".p", [decl("padding", "var(--py) var(--part-pane-pad-x)")]),
      ],
    };
    expect(sourceOf(cdpCascade(pad), "padding-left", owners)).toMatchObject({
      kind: "token",
      token: "--part-pane-pad-x",
    });
    expect(sourceOf(cdpCascade(pad), "padding-top", owners)).toMatchObject({
      kind: "literal",
      unowned: ["--py"],
    });
    const border: CdpMatched = {
      matchedCSSRules: [
        rule(".b", [decl("border", "1px solid var(--foreground)")]),
      ],
    };
    expect(sourceOf(cdpCascade(border), "border-color", owners)).toMatchObject({
      kind: "token",
      token: "--foreground",
    });
    expect(
      sourceOf(cdpCascade(border), "border-top-width", owners),
    ).toMatchObject({
      kind: "literal",
      unowned: [],
    });
    // Two vars: width, then colour (the written order).
    const two: CdpMatched = {
      matchedCSSRules: [
        rule(".b", [
          decl("border", "var(--spacing, 1px) solid var(--foreground)"),
        ]),
      ],
    };
    expect(sourceOf(cdpCascade(two), "border-color", owners)).toMatchObject({
      token: "--foreground",
    });
    expect(
      sourceOf(cdpCascade(two), "border-left-width", owners),
    ).toMatchObject({
      token: "--spacing",
    });
  });

  test("the border side measured is the side named", () => {
    const m: CdpMatched = {
      matchedCSSRules: [
        rule(".a", [decl("border-bottom", "2px solid var(--foreground)")]),
        rule(".b", [decl("border-top-color", "red")]),
      ],
    };
    expect(
      sourceOf(cdpCascade(m), "border-color", owners, "bottom"),
    ).toMatchObject({
      kind: "token",
      token: "--foreground",
    });
    expect(
      sourceOf(cdpCascade(m), "border-color", owners, "top"),
    ).toMatchObject({
      kind: "literal",
    });
  });

  test("an unset var falls back; a var() with more after it is no bare var", () => {
    const m: CdpMatched = {
      matchedCSSRules: [
        rule(".leading", [
          decl("line-height", "var(--tw-leading, var(--foreground))"),
        ]),
      ],
    };
    expect(sourceOf(cdpCascade(m), "line-height", owners)).toMatchObject({
      kind: "token",
      token: "--foreground",
      via: ["--tw-leading", "--foreground"],
    });
  });

  test("inherit and currentColor hand over to what they name", () => {
    const m: CdpMatched = {
      matchedCSSRules: [
        rule("button", [decl("color", "inherit")]),
        rule(".b", [decl("border-color", "currentColor")]),
      ],
      inherited: [
        {
          matchedCSSRules: [rule(".row", [decl("color", "var(--foreground)")])],
        },
      ],
    };
    expect(sourceOf(cdpCascade(m), "color", owners)).toMatchObject({
      kind: "token",
      token: "--foreground",
    });
    const s = sourceOf(cdpCascade(m), "border-color", owners)!;
    expect(s).toMatchObject({
      kind: "token",
      token: "--foreground",
      through: { name: "border-color" },
    });
    expect(describeSource("border-color", s)).toContain(
      "border-color: currentColor (.b) → color: ",
    );
  });

  test("a var read by an inherited declaration resolves at the ancestor", () => {
    const m: CdpMatched = {
      matchedCSSRules: [rule(".x", [decl("--ink", "red")])],
      inherited: [
        {
          matchedCSSRules: [
            rule(".row", [
              decl("color", "var(--ink)"),
              decl("--ink", "var(--foreground)"),
            ]),
          ],
        },
      ],
    };
    expect(sourceOf(cdpCascade(m), "color", owners)).toMatchObject({
      kind: "token",
      token: "--foreground",
    });
  });

  test("a token the app's own CSS sets is an override, not the theme's", () => {
    const m: CdpMatched = {
      matchedCSSRules: [
        rule(":root", [decl("--part-pane-pad-x", "12px")]),
        rule(".dv-toolbar", [
          decl("--part-pane-pad-x", "4px"),
          decl("padding-left", "var(--part-pane-pad-x)"),
        ]),
      ],
    };
    const s = sourceOf(cdpCascade(m), "padding-left", owners)!;
    expect(s).toMatchObject({
      kind: "overridden",
      setAt: { where: ".dv-toolbar", value: "4px" },
    });
    expect(describeSource("padding-left", s)).toContain("a hand override");
    const themed: CdpMatched = {
      matchedCSSRules: [
        rule('[data-theme-scope="app:x"]', [decl("--part-pane-pad-x", "12px")]),
        rule(".p", [decl("padding-left", "var(--part-pane-pad-x)")]),
      ],
    };
    expect(sourceOf(cdpCascade(themed), "padding-left", owners)).toMatchObject({
      kind: "token",
      setAt: '[data-theme-scope="app:x"]',
    });
  });

  test("a reset rule is no declaration of the app's", () => {
    const m: CdpMatched = {
      matchedCSSRules: [
        {
          rule: {
            origin: "regular",
            selectorList: { text: "*, ::after, ::before" },
            style: { cssProperties: [decl("padding", "0")] },
            layers: [{ text: "base" }],
          },
        },
      ],
    };
    expect(sourceOf(cdpCascade(m), "padding-left", owners)).toMatchObject({
      kind: "none",
      reset: { name: "padding" },
    });
  });

  test("!important across layers: the earlier layer wins, layered over unlayered", () => {
    const layered = (
      sel: string,
      layer: string,
      p: CdpProperty,
    ): CdpRuleMatch => ({
      rule: {
        origin: "regular",
        selectorList: { text: sel },
        style: { cssProperties: [p] },
        layers: [{ text: layer }],
      },
    });
    const m: CdpMatched = {
      matchedCSSRules: [
        layered(".a", "components", decl("padding-left", "1px", true)),
        layered(".b", "utilities", decl("padding-left", "2px", true)),
        rule(".c", [decl("padding-left", "3px", true)]),
      ],
    };
    expect(sourceOf(cdpCascade(m), "padding-left", owners)).toMatchObject({
      declaration: { where: ".a", value: "1px" },
    });
  });
});

describe("describeSource: what decides the value, when it is not the element's own declaration", () => {
  test("a fill an ancestor paints names that ancestor and its token, not the element's absence", () => {
    const painter: CdpMatched = {
      matchedCSSRules: [
        rule(".bar", [decl("background-color", "var(--foreground)")]),
      ],
    };
    const by = sourceOf(cdpCascade(painter), "background-color", owners);
    const own = sourceOf(cdpCascade({}), "background-color", owners);
    const line = describeSource("background-color", {
      ...own!,
      paintedBy: { element: "div.bar", source: by! },
    });
    expect(line).toContain("drawn by its ancestor div.bar");
    expect(line).toContain('token --foreground (group "color-palette"');
    expect(line).toContain("Point the entry's app side at div.bar");
  });

  test("a height held by its min-height names the min-height's declaration", () => {
    const m: CdpMatched = {
      matchedCSSRules: [rule(".row", [decl("min-height", "var(--spacing)")])],
    };
    const bound = sourceOf(cdpCascade(m), "min-height", owners);
    const line = describeSource("height", {
      ...bound!,
      size: {
        prop: "height",
        by: "min",
        content: 18,
        padding: "4+4",
        border: "0+0",
      },
    });
    expect(line).toContain("the min-height holds it");
    expect(line).toContain("min-height: var(--spacing) (.row)");
    expect(line).toContain("token --spacing");
  });

  test("a height no declaration sets is its content's, broken down", () => {
    const line = describeSource("height", {
      ...sourceOf(cdpCascade({}), "height", owners)!,
      size: {
        prop: "height",
        by: "flow",
        content: 20,
        padding: "6+6",
        border: "1+0",
      },
    });
    expect(line).toBe(
      "no height declared: its content sets it — content 20 + padding 6+6 + border 1+0. Judge the children (their sizes, gaps) and the padding, not the box",
    );
  });
});

test("a declaration dispatching on a pick names the theme token that picks", () => {
  const roleOwners = new Map<string, TokenOwner>([
    ["--list-title-role", { group: "data-view", file: "dv.ts" }],
    ["--row-height-label", { group: "density", file: "ts.ts" }],
  ]);
  const m: CdpMatched = {
    matchedCSSRules: [
      rule(".pick", [
        decl("--role-pick", "var(--list-title-role, label)"),
        decl(
          "height",
          "if(style(--role-pick: label): var(--row-height-label); else: 1rem)",
        ),
      ]),
    ],
  };
  const s = sourceOf(cdpCascade(m), "height", roleOwners)!;
  expect(themePicks(cdpCascade(m), s, roleOwners)).toEqual([
    {
      token: "--list-title-role",
      owner: { group: "data-view", file: "dv.ts" },
    },
  ]);
});
