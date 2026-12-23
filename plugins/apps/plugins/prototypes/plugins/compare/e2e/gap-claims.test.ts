import { describe, expect, test } from "bun:test";
import type { CallSite, PartCatalog } from "./call-sites";
import {
  DecisionEntrySchema,
  parseDecisions,
  type DecisionEntry,
} from "./decisions";
import { gapRefusal, unknownTried, type GapFacts } from "./gap-claims";
import { changesOf, type OpenDiff, type TraceRead } from "./open-items";
import type { ValueSource } from "./value-source";
import type { MetricRow, RawColor } from "./values";
import type { DiffTrace } from "./verdicts";

const TOL = { px: 0.5, de: 3 };
const color = (r: number, g: number, b: number): { color: RawColor } => ({
  color: { css: `rgb(${r}, ${g}, ${b})`, rgba: [r, g, b, 1] },
});
const INK = color(236, 236, 241);
const FAINT = color(107, 107, 118);
const NONE: ValueSource = { kind: "none", reset: null };
const token = (name: string): ValueSource => ({
  kind: "token",
  declaration: { name: "p", value: `var(${name})`, where: ".x" },
  token: name,
  owner: { group: "g", file: "plugins/ui/g/core/group.ts" },
  via: [name],
  setAt: ":root",
});

const PARTS: PartCatalog = new Map([
  [
    "primitives/icon-button",
    {
      says: "Ghost icon button. PrimaryActionLook: a player's transport Play.",
      drawsWith: ["Button (primitives/css/ui-kit)"],
      settings: ["--primary-action", "--primary-action-size"],
    },
  ],
  ["primitives/css/line", { says: "A line.", drawsWith: [], settings: [] }],
  ["primitives/app-shell", { says: "The shell.", drawsWith: [], settings: [] }],
]);
const call = (over: Partial<CallSite>): CallSite => ({
  tag: "IconButton",
  part: "primitives/icon-button",
  passes: ["icon", "label"],
  children: "none",
  draws: [],
  statesGap: false,
  ...over,
});
const factsOf = (calls: CallSite[]): GapFacts => ({
  parts: PARTS,
  tokens: new Set(["--primary-action", "--primary-action-size", "--row-h"]),
  callsOf: () => calls,
});

const APP = {
  name: "PlayerBar",
  file: "plugins/apps/plugins/jukebox/web/bar.tsx",
  line: "9",
};
const SHELL = {
  name: "AppShellLayout",
  file: "plugins/primitives/plugins/app-shell/web/components/layout.tsx",
  line: "3",
};

function diff(
  aspect: OpenDiff["aspect"],
  props: {
    trace: DiffTrace["props"][number];
    source: ValueSource;
    px?: number;
  }[],
  over: {
    on?: DiffTrace["on"];
    owner?: typeof APP;
    stamped?: boolean;
    source?: typeof APP;
  } = {},
): OpenDiff {
  const read: TraceRead = {
    kind: "read",
    element: "button",
    classes: [],
    root: 0,
    stamped: over.stamped ?? true,
    source: over.source ?? null,
    owner: over.owner ?? APP,
    usedAt: null,
    props: Object.fromEntries(
      props.map((p) => [
        p.trace.prop,
        { source: p.source, picks: [], px: p.px ?? null },
      ]),
    ),
  };
  return {
    state: "start",
    area: "bottom bar",
    part: "Play",
    el: "button",
    aspect,
    what: "differs",
    how: "order",
    app: 1,
    shows: 0.01,
    trace: { node: 1, on: over.on ?? "self", props: props.map((p) => p.trace) },
    read,
    values: new Map<string, { color: RawColor } | { px: number }>([
      ["--primary-action", FAINT],
      ["--primary-action-size", { px: 36 }],
      ["--muted-foreground", FAINT],
      ["--strong-foreground", INK],
      ["--space-md", { px: 12 }],
      ["--space-lg", { px: 16 }],
    ]),
  };
}

type TriedEntry = DecisionEntry["tried"];
const claim = (tried?: TriedEntry) => {
  const { decisions, problems } = parseDecisions(
    [
      DecisionEntrySchema.parse({
        on: "pair",
        kind: "primitive-gap",
        task: "task-1700000000-abcdef",
        reason: "x",
        aspect: "shape",
        against: ["differs"],
        ...(tried ? { tried } : {}),
      }),
    ],
    ["start"],
  );
  expect(problems).toEqual([]);
  return decisions[0]!;
};
const refusal = (
  d: OpenDiff | null,
  tried?: TriedEntry,
  calls = [call({})],
  rows: MetricRow[] = [],
): string | null => {
  const diffs = d === null ? [] : [d];
  const changes = changesOf(diffs, TOL);
  return gapRefusal({
    decision: claim(tried),
    diffs: diffs.map((x) => ({ diff: x, change: changes.get(x)! })),
    rows,
    facts: factsOf(calls),
    tol: TOL,
  });
};
const ALL: TriedEntry = [
  { part: "primitives/icon-button", lacks: "x" },
  { part: "primitives/css/line", lacks: "x" },
  { setting: ["--primary-action", "--primary-action-size"], lacks: "x" },
];

describe("a primitive-gap claim is held against what the run knows", () => {
  const disc = () =>
    diff("shape", [
      { trace: { prop: "background-color", mock: INK }, source: NONE },
      { trace: { prop: "box-shadow", mock: { text: "none" } }, source: NONE },
    ]);

  test("the part drawing it and its own setting for the property are named", () => {
    const why = refusal(disc())!;
    expect(why).toContain(
      "primitives/icon-button (the app draws it with IconButton)",
    );
    expect(why).toContain("PrimaryActionLook");
    expect(why).toContain("Button (primitives/css/ui-kit)");
    expect(why).toContain("the setting --primary-action");
    expect(why).not.toContain("--primary-action-size");
  });

  test("it stands once each is answered for, not when some are", () => {
    const part = { part: "primitives/icon-button", lacks: "x" };
    expect(refusal(disc(), [part])).toContain("--primary-action");
    expect(
      refusal(disc(), [part, { setting: "--primary-action", lacks: "x" }]),
    ).toBeNull();
  });

  const height = (mock: number, source: ValueSource) =>
    diff("size", [
      { trace: { prop: "height", mock: { px: mock } }, source, px: 28 },
    ]);
  const PART = [{ part: "primitives/icon-button", lacks: "x" }];

  test("a setting the value reads is answered for, also when two differences ask two values of it, or the app sets over it", () => {
    const [a, b] = [height(38, token("--row-h")), height(40, token("--row-h"))];
    const changes = changesOf([a, b], TOL);
    expect(
      gapRefusal({
        decision: claim(PART),
        diffs: [{ diff: a, change: changes.get(a)! }],
        rows: [],
        facts: factsOf([call({})]),
        tol: TOL,
      }),
    ).toContain("--row-h");
    const over: ValueSource = {
      kind: "overridden",
      declaration: { name: "height", value: "var(--row-h)", where: ".x" },
      token: "--row-h",
      owner: { group: "g", file: "plugins/ui/g/core/group.ts" },
      via: ["--row-h"],
      setAt: { name: "--row-h", value: "28px", where: ".app" },
    };
    expect(refusal(height(38, over), PART)).toContain("--row-h");
  });

  test("what was not traced does not stand, whatever is answered", () => {
    const gone: OpenDiff = { ...disc(), read: { kind: "gone" } };
    expect(refusal(gone, ALL)).toContain("run again");
    expect(refusal(disc(), ALL, [])).toContain("not the one the app was built");
  });

  test("an app's wrapper or a call around it hides no part: the file writing the element names it", () => {
    const source = {
      name: "",
      file: "plugins/primitives/plugins/icon-button/web/components/x.tsx",
      line: "4",
    };
    const wrapped = diff("size", [], { source });
    expect(
      refusal(wrapped, ALL!.slice(1), [
        call({ tag: "PlayButton", part: null }),
      ]),
    ).toContain("primitives/icon-button");
  });

  const inPart = (plugin: string) => ({
    name: "",
    file: `plugins/primitives/plugins/${plugin}/web/components/x.tsx`,
    line: "4",
  });
  test("inside a part, the call around it answers only when it draws with that part", () => {
    const row = diff("size", [], {
      stamped: false,
      source: inPart("icon-button"),
    });
    const line = [
      call({ tag: "Line", part: "primitives/css/line", children: "elements" }),
    ];
    expect(
      refusal(row, [{ part: "primitives/css/line", lacks: "x" }], line),
    ).toContain("primitives/icon-button");
    expect(refusal(row, PART, line)).toBeNull();
  });

  test("no shared part draws it: one unrelated name does not answer", () => {
    const own = diff("size", [], { stamped: false, source: APP });
    expect(refusal(own, ALL)).toContain("its own markup");
    const wrapper = (draws: CallSite["draws"]) =>
      refusal(
        diff("size", []),
        [ALL![1]!],
        [call({ tag: "PlayButton", part: null, draws })],
      );
    expect(wrapper([])).toContain("its own markup");
    expect(wrapper(["primitives/icon-button"])).toContain(
      "primitives/icon-button (the app draws it with PlayButton)",
    );
    expect(wrapper("unknown")).toContain("not checked");
    const launcher = { ...SHELL, file: "plugins/apps-core/web/launcher.tsx" };
    expect(refusal(diff("size", [], { owner: launcher }), ALL)).toContain(
      "no shared part: the change is that plugin's",
    );
  });

  test("a part's own glyph beside the words passed is its own to answer for", () => {
    const select = [call({ passes: [], children: "words" })];
    expect(refusal(diff("icon", []), ALL, select)).toBeNull();
    expect(refusal(diff("label", []), ALL, select)).toContain("no gap");
  });

  test("the glyph and the words the app's call gives are the app's, whatever is answered", () => {
    expect(refusal(diff("icon", []), ALL)).toContain("no gap");
    expect(refusal(diff("label", []), ALL)).toContain(
      "the words the app gives",
    );
    // Drawn inside a shared part: only its part can say.
    expect(
      refusal(
        diff("icon", [], { owner: SHELL, source: SHELL }),
        [{ part: "primitives/app-shell", lacks: "a glyph setting" }],
        [],
      ),
    ).toBeNull();
    // A call passing no glyph draws the part's own.
    expect(refusal(diff("icon", []), ALL, [call({ passes: [] })])).toBeNull();
  });

  test("a tone holding the mock's ink is the app's pick", () => {
    const d = diff(
      "colour",
      [
        {
          trace: { prop: "color", mock: INK },
          source: token("--muted-foreground"),
        },
      ],
      { on: "words" },
    );
    const text = [
      call({ tag: "Text", part: "primitives/css/text", children: "words" }),
    ];
    expect(refusal(d, ALL, text)).toContain('use tone="strong"');
    // A part drawing the words itself, given no tone: its own to answer for.
    const why = refusal(d, [{ setting: "--row-h", lacks: "x" }]);
    expect(why).toContain("primitives/icon-button");
    expect(why).toContain("--muted-foreground");
    expect(why).not.toContain("no gap");
  });

  const gap = (mock: number, seen: number) =>
    diff(
      "spacing",
      [
        {
          trace: { prop: "column-gap", mock: { px: mock }, seen },
          source: token("--space-md"),
          px: 12,
        },
      ],
      { on: "parent" },
    );
  const line = [
    call({ tag: "Line", part: "primitives/css/line", statesGap: true }),
  ];

  test("the app's own layout: placed by it, or a step holds the gap", () => {
    expect(refusal(gap(16, 12), ALL, line)).toContain("--space-lg holds");
    expect(refusal(gap(316, 40), ALL, line)).toContain("places these");
  });
  test("a plain element the app writes is its layout", () => {
    const d = gap(16, 12);
    const plain: OpenDiff = {
      ...d,
      read: { ...(d.read as object), stamped: false, source: APP } as TraceRead,
    };
    expect(refusal(plain, ALL, [])).toContain("its own markup");
  });
  test("no step of the scale holds the gap: the scale is answered for", () => {
    expect(refusal(gap(18, 12), ALL, line)).toContain("the setting --space-md");
    expect(
      refusal(
        gap(18, 12),
        [...ALL!, { setting: "--space-md", lacks: "x" }],
        line,
      ),
    ).toBeNull();
  });

  test("a shared part's own element names that part", () => {
    const d = diff(
      "spacing",
      [{ trace: { prop: "padding-left", mock: { px: 18 } }, source: NONE }],
      { owner: SHELL },
    );
    expect(refusal(d, ALL, [])).toContain("primitives/app-shell");
  });

  test("an off value answers for the settings it reads", () => {
    const row: MetricRow = {
      part: "row",
      key: "row",
      prop: "height",
      mock: "31",
      app: "28",
      delta: "-3",
      ok: false,
      appSettings: ["--row-h"],
    };
    expect(refusal(null, ALL, [], [row])).toContain("the setting --row-h");
    expect(
      refusal(null, [{ setting: "--row-h", lacks: "x" }], [], [row]),
    ).toBeNull();
  });

  test("nothing tried is no claim; an unknown name is refused", () => {
    expect(refusal(null)).toContain("names no shared part or setting");
    expect(unknownTried(claim(ALL), factsOf([]))).toBeNull();
    expect(
      unknownTried(
        claim([
          { part: "primitives/nope", lacks: "x" },
          { setting: "--nope", lacks: "x" },
        ]),
        factsOf([]),
      ),
    ).toMatch(
      /"primitives\/nope" is no shared part.*"--nope" is no theme token/,
    );
  });
});
