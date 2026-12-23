import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import { turnIdKind } from "@plugins/conversations/plugins/turn-ledger/core";
import {
  backingProblem,
  coveringDecision,
  coveringPairDecision,
  DecisionEntrySchema,
  decisionsText,
  emptySighting,
  gateVerdict,
  judge,
  parseDecisions,
  type Decision,
  type RefFacts,
  type Sighting,
  type Undecided,
} from "./decisions";
import type { MetricRow } from "./values";
import type { PairDifference } from "./pair-differences";

const STATES = ["start", "explore", "menu"];
const TASK = "task-1797768059-0dp7qq";
const DEC = "dec-1796962307-bs1zoy";

/** An entry as written in the file (ids as plain strings), read the way the run reads it. */
type DecisionEntry = z.input<typeof DecisionEntrySchema>;

const parse = (entries: DecisionEntry[]) =>
  parseDecisions(
    entries.map((e) => DecisionEntrySchema.parse(e)),
    STATES,
  );
const one = (e: DecisionEntry): Decision => {
  const { decisions, problems } = parse([e]);
  expect(problems).toEqual([]);
  return decisions[0]!;
};

const facts = (over: Partial<RefFacts> = {}): RefFacts => ({
  tasks: new Map([[TASK, { status: "new", areas: ["UI Design"] }]]),
  decisions: new Map([
    [
      DEC,
      {
        label: "D7",
        answer: { pick: "B", words: "picked B", laterNote: null },
      },
    ],
  ]),
  conversations: new Map(),
  ...over,
});

const row = (
  key: string,
  prop: string,
  mock: string,
  app: string,
  ok = false,
): MetricRow => ({ part: key, key, prop, mock, app, delta: "≠", ok });

const gap = (over: Partial<DecisionEntry> = {}): DecisionEntry => ({
  on: "value",
  kind: "primitive-gap",
  task: TASK,
  reason: "the toolbar's gap is not a token",
  parts: ["toolbar"],
  prop: ["padding-top", "padding-left"],
  mockValue: "18",
  appValue: "12",
  ...over,
});

describe("parseDecisions", () => {
  test("each kind takes its own backing, never another's", () => {
    const { problems } = parse([
      {
        on: "view",
        scene: "explore",
        kind: "user-decided",
        task: TASK,
        reason: "x",
      },
      { on: "mock", mock: ".x", kind: "primitive-gap", reason: "x" },
      {
        on: "view",
        scene: "explore",
        kind: "app-better",
        decision: DEC,
        reason: "x",
      },
      {
        on: "view",
        scene: "explore",
        kind: "open",
        decision: DEC,
        reason: "x",
      },
    ]);
    expect(problems).toEqual([
      'decisions.0: kind user-decided takes no "task" — it is the user\'s: cite their answer in "decision", or their words in "said"',
      'decisions.0: kind user-decided is the user\'s to set: it needs "decision", a dec-… the user answered, or "said", their own words and the conversation they typed them in',
      'decisions.1: kind primitive-gap needs "task": the open task filed for it',
      'decisions.2: kind app-better needs "better": in which way the app is better',
      'decisions.3: kind open takes no "decision"',
    ]);
  });
  test("a primitive gap is about a part, and only it says what was tried", () => {
    const tried = [{ setting: "--a", lacks: "a second value" }];
    const { problems, decisions } = parse([
      {
        on: "view",
        scene: "explore",
        kind: "primitive-gap",
        task: TASK,
        reason: "x",
      },
      {
        on: "token-group",
        group: "chart",
        kind: "primitive-gap",
        task: TASK,
        reason: "x",
      },
      {
        on: "mock",
        mock: ".x",
        kind: "deferred-app-work",
        task: TASK,
        reason: "x",
        tried,
      },
      {
        on: "mock",
        mock: ".x",
        kind: "primitive-gap",
        task: TASK,
        reason: "x",
        tried,
      },
    ]);
    expect(problems).toEqual([
      "decisions.0: a view is no primitive: measure it, or decide it deferred-app-work",
      "decisions.1: a token group is the theme's to set: no primitive gap",
      'decisions.2: "tried" belongs to kind primitive-gap',
    ]);
    expect(decisions[0]!.tried).toEqual([
      { settings: ["--a"], lacks: "a second value" },
    ]);
  });
  test("a target takes its own fields, and names declared states", () => {
    const { problems } = parse([
      { on: "mock", app: ".x", kind: "open", reason: "x" },
      { on: "value", parts: ["a"], prop: "color", kind: "open", reason: "x" },
      { on: "view", scenes: ["nope"], kind: "open", reason: "x" },
    ]);
    expect(problems).toEqual([
      'decisions.0: "app" is not a field of a decision on mock',
      'decisions.0: a decision on mock names its selector: "mock"',
      'decisions.1: a decision on values records what it was made against: "parts", "prop", "mockValue" and "appValue", as the report prints them',
      'decisions.2: scene: the prototype declares no state "nope" (start, explore, menu)',
    ]);
  });
});

describe("backingProblem", () => {
  test("an open task in its area backs an agent's kind", () => {
    expect(backingProblem(one(gap()), facts())).toBeNull();
  });
  test("a closed task expires it; a task outside the area does not back it", () => {
    expect(
      backingProblem(
        one(gap()),
        facts({
          tasks: new Map([[TASK, { status: "done", areas: ["UI Design"] }]]),
        }),
      ),
    ).toContain("expired");
    expect(backingProblem(one(gap({ kind: "tool-limit" })), facts())).toContain(
      "is not a Harness task",
    );
    expect(
      backingProblem(one(gap({ kind: "deferred-app-work" })), facts()),
    ).toBeNull();
  });
  test("a user's kind needs the user's answer", () => {
    const d = one({
      on: "mock",
      mock: ".add",
      kind: "user-decided",
      decision: DEC,
      reason: "not built",
    });
    expect(backingProblem(d, facts())).toBeNull();
    expect(
      backingProblem(
        d,
        facts({
          decisions: new Map([[DEC, { label: "D7", answer: null }]]),
        }),
      ),
    ).toContain("no answer from the user");
    expect(backingProblem(d, facts({ decisions: new Map() }))).toContain(
      "main has no such decision",
    );
  });
  test("a note without a pick is an answer, printed so a reader can judge it", () => {
    const d = one({
      on: "mock",
      mock: ".add",
      kind: "user-decided",
      decision: DEC,
      reason: "not built",
    });
    const noted = facts({
      decisions: new Map([
        [
          DEC,
          {
            label: "D7",
            answer: { pick: null, words: "leave it out", laterNote: null },
          },
        ],
      ]),
    });
    expect(backingProblem(d, noted)).toBeNull();
    const textWith = (f: RefFacts): string =>
      decisionsText({
        mapping: "x.parts.json",
        standings: [{ d, s: { kind: "holds", notes: [] } }],
        facts: f,
        left: {
          values: 0,
          differences: 0,
          mockParts: 0,
          appParts: 0,
          tokenGroups: 0,
          unpaired: 0,
          pairAspects: 0,
          views: [],
        },
      });
    expect(textWith(noted)).toContain(
      `${DEC} (D7, the user's note: "leave it out"): not built`,
    );
    const overruled = facts({
      decisions: new Map([
        [
          DEC,
          {
            label: "D7",
            answer: { pick: "B", words: "picked B", laterNote: "no, build it" },
          },
        ],
      ]),
    });
    expect(textWith(overruled)).toContain(
      `${DEC} (D7, the user's note after the pick: "no, build it"): not built`,
    );
  });
  test("quoted words back a user's kind only when the user typed them there", () => {
    const CONV = "conv-1797360286-tlwpv9";
    const quoting = (words: string): Decision =>
      one({
        on: "token-group",
        group: "scrollbar",
        kind: "user-decided",
        said: { conversation: CONV, words },
        reason: "the mock styles no scrollbar",
      });
    const known = facts({
      conversations: new Map([
        [
          CONV,
          {
            turns: [
              {
                id: turnIdKind.mint(),
                kind: "turn",
                state: "accepted",
                text: "<go>Remove Flashcards'\n override</go> please",
              },
              {
                id: turnIdKind.mint(),
                kind: "launch",
                state: "accepted",
                text: "Investigate the crash. Also fix the theme pass",
              },
            ],
            personWords: [
              {
                id: "ptw-1",
                source: "launch",
                words: "Also fix the theme pass",
                forText: null,
              },
            ],
            description: null,
          },
        ],
      ]),
    });
    expect(
      backingProblem(quoting("remove Flashcards' override"), known),
    ).toBeNull();
    expect(backingProblem(quoting("fix the theme pass"), known)).toBeNull();
    expect(backingProblem(quoting("Investigate the crash."), known)).toContain(
      "no record that still counts says a person typed it",
    );
    expect(backingProblem(quoting("keep the grey bar"), known)).toContain(
      `no message the user typed in ${CONV} contains "keep the grey bar"`,
    );
    expect(backingProblem(quoting("remove the override"), facts())).toContain(
      `${CONV}: main has no such conversation`,
    );
  });
  test("a user's kind cites one of the two, an agent's kind neither", () => {
    const said = {
      conversation: "conv-1797360286-tlwpv9",
      words: "remove the override",
    };
    const target = {
      on: "token-group",
      group: "scrollbar",
      reason: "x",
    } as const;
    expect(
      parse([
        { ...target, kind: "user-decided", decision: DEC, said },
        { ...target, kind: "tool-limit", task: TASK, said },
      ]).problems,
    ).toEqual([
      'decisions.0: kind user-decided is the user\'s to set: it needs only one of "decision", a dec-… the user answered, or "said", their own words and the conversation they typed them in',
      'decisions.1: kind tool-limit takes no "said"',
    ]);
    expect(
      DecisionEntrySchema.safeParse({
        ...target,
        kind: "user-decided",
        said: { ...said, words: "yes" },
      }).success,
    ).toBe(false);
  });
});

describe("coveringDecision", () => {
  test("covers an off row of its parts and properties at its mock value", () => {
    const d = one(gap());
    expect(
      coveringDecision(row("toolbar", "padding-top", "18", "12"), [d]),
    ).toBe(d);
    expect(
      coveringDecision(row("toolbar", "padding-top", "18.2", "12"), [d]),
    ).toBe(d);
    expect(
      coveringDecision(row("toolbar", "padding-top", "20", "12"), [d]),
    ).toBeNull();
    expect(
      coveringDecision(row("other", "padding-top", "18", "12"), [d]),
    ).toBeNull();
    // A side it does not name is not its, even in the same family.
    expect(
      coveringDecision(row("toolbar", "padding-bottom", "18", "12"), [d]),
    ).toBeNull();
    expect(
      coveringDecision(row("toolbar", "padding-top", "18", "18", true), [d]),
    ).toBeNull();
  });
  test("a task's kind stays on a moved app value; a user's kind does not", () => {
    const moved = row("toolbar", "padding-left", "18", "14");
    expect(coveringDecision(moved, [one(gap())])).not.toBeNull();
    const user = one(
      gap({
        kind: "app-better",
        task: undefined,
        decision: DEC,
        better: "denser",
      }),
    );
    expect(coveringDecision(moved, [user])).toBeNull();
    expect(
      coveringDecision(row("toolbar", "padding-left", "18", "12"), [user]),
    ).toBe(user);
  });
});

const seen = (over: Partial<Sighting>): Sighting => ({
  ...emptySighting(),
  states: ["start"],
  ...over,
});

describe("judge", () => {
  test("a value decision goes stale when resolved, the mock moves, or a user-approved app value moves", () => {
    const d = one(gap());
    const at = (r: MetricRow) => seen({ rows: [{ state: "start", row: r }] });
    expect(
      judge(d, at(row("toolbar", "padding-top", "18", "12")), null, true).kind,
    ).toBe("holds");
    const resolved = judge(
      d,
      at(row("toolbar", "padding-top", "18", "18", true)),
      null,
      true,
    );
    expect(resolved.kind === "stale" && resolved.why).toContain("resolved");
    const mock = judge(
      d,
      at(row("toolbar", "padding-top", "16", "12")),
      null,
      true,
    );
    expect(mock.kind === "stale" && mock.why).toContain("the mock changed");
    const task = judge(
      d,
      at(row("toolbar", "padding-top", "18", "14")),
      null,
      true,
    );
    expect(task.kind === "holds" && task.notes[0]).toContain("update appValue");
    const user = one(
      gap({ kind: "user-decided", task: undefined, decision: DEC }),
    );
    const app = judge(
      user,
      at(row("toolbar", "padding-top", "18", "14")),
      null,
      true,
    );
    expect(app.kind === "stale" && app.why).toContain("the app changed");
  });
  test("a value decision over rows no side can read decides nothing", () => {
    const unread: MetricRow = {
      ...row("toolbar", "padding-top", "18", "12"),
      unread: true,
    };
    const s = judge(
      one(gap()),
      seen({ rows: [{ state: "start", row: unread }] }),
      null,
      true,
    );
    expect(s.kind === "stale" && s.why).toContain("nothing to decide");
  });
  test("orphaned when nothing it names is measured; not checked when it applied nowhere", () => {
    const d = one(gap());
    expect(judge(d, seen({}), null, true).kind).toBe("stale");
    expect(judge(d, emptySighting(), null, true).kind).toBe("not-checked");
    const part = one({ on: "app", app: ".x", kind: "open", reason: "r" });
    expect(judge(part, seen({ matched: 0 }), null, true).kind).toBe("stale");
    expect(judge(part, seen({ matched: 2 }), null, true).kind).toBe("open");
    const group = one({
      on: "token-group",
      group: "chart",
      kind: "deferred-app-work",
      task: TASK,
      reason: "r",
    });
    expect(judge(group, seen({ atDefaults: [] }), null, true).kind).toBe(
      "stale",
    );
    expect(judge(group, seen({ atDefaults: ["start"] }), null, true).kind).toBe(
      "holds",
    );
  });
  test("a failed backing wins; a view is judged only on a run opening every view", () => {
    const view = one({
      on: "view",
      scenes: ["explore", "menu"],
      kind: "open",
      reason: "inherited",
    });
    expect(judge(view, emptySighting(), "nope", true)).toEqual({
      kind: "invalid",
      why: "nope",
    });
    expect(judge(view, emptySighting(), null, true).kind).toBe("open");
    expect(judge(view, emptySighting(), null, false).kind).toBe("not-checked");
  });
});

describe("decisions on pairs", () => {
  const disc = (over: Partial<DecisionEntry> = {}): DecisionEntry => ({
    on: "pair",
    kind: "primitive-gap",
    task: TASK,
    reason: "the player has no round primary button",
    area: "bottom bar",
    parts: ["Play"],
    aspect: "shape",
    against: ["a box (fill #ececf1, radius 19) → no box"],
    ...over,
  });
  const diff = (over: Partial<PairDifference> = {}): PairDifference => ({
    state: "start",
    area: "bottom bar",
    part: "Play",
    el: "button.play",
    aspect: "shape",
    what: "a box (fill #ececf1, radius 19) → no box",
    how: "order",
    app: 1,
    shows: 0.01,
    trace: { node: 1, on: "self", props: [] },
    ...over,
  });
  const seen = (
    diffs: { diff: PairDifference; covered: boolean; decided?: boolean }[],
    inScope = 1,
  ): Sighting => ({
    ...emptySighting(),
    states: ["start"],
    pairsInScope: inScope,
    pairDiffs: diffs.map((x) => ({ ...x, decided: x.decided ?? x.covered })),
  });

  test("records what it was made against, and takes no other target's fields", () => {
    const { problems } = parse([
      { on: "pair", aspect: "shape", kind: "open", reason: "x" },
      {
        on: "pair",
        aspect: "shape",
        against: ["x"],
        mock: ".x",
        kind: "open",
        reason: "x",
      },
    ]);
    expect(problems).toEqual([
      'decisions.0: a decision on pairs records what it was made against: "aspect" and "against" (each verdict as the run prints it), with "area" and "parts" to narrow it',
      'decisions.1: "mock" is not a field of a decision on pair',
    ]);
  });

  test("covers a differing aspect of its scope at a verdict it was decided against, by the part's name or element", () => {
    const d = one(disc());
    expect(coveringPairDecision(diff(), [d])).toBe(d);
    const byEl = one(disc({ parts: ["button.play"] }));
    expect(coveringPairDecision(diff({ part: "▶" }), [byEl])).toBe(byEl);
    expect(coveringPairDecision(diff({ aspect: "icon" }), [d])).toBeNull();
    expect(coveringPairDecision(diff({ area: "main" }), [d])).toBeNull();
    expect(
      coveringPairDecision(
        diff({ what: "a box (fill #ececf1, radius 12) → no box" }),
        [d],
      ),
    ).toBeNull();
    // No parts: any part in its area, at its verdict.
    const any = one(
      disc({
        parts: undefined,
        aspect: "type",
        against: ["line height 17 → 24"],
      }),
    );
    expect(
      coveringPairDecision(
        diff({ part: "Films", aspect: "type", what: "line height 17.4 → 24" }),
        [any],
      ),
    ).toBe(any);
  });

  test("holds while its verdicts are seen; stale when the verdict changed, resolved, or orphaned", () => {
    const d = one(disc());
    expect(
      judge(d, seen([{ diff: diff(), covered: true }]), null, true).kind,
    ).toBe("holds");
    const moved = seen([
      {
        diff: diff({ what: "a box (fill #ececf1, radius 12) → no box" }),
        covered: false,
      },
    ]);
    // On one view, the recorded verdict may be another view's.
    expect(judge(d, moved, null, false).kind).toBe("holds");
    const changed = judge(d, moved, null, true);
    expect(changed).toEqual({
      kind: "stale",
      why: expect.stringContaining(
        'void, the verdict changed: Play shape is "a box (fill #ececf1, radius 12) → no box" now [start]',
      ),
    });
    expect(judge(d, seen([]), null, true)).toEqual({
      kind: "stale",
      why: expect.stringContaining("resolved:"),
    });
    // On a run seeing one view, a verdict seen nowhere may be in another.
    expect(judge(d, seen([]), null, false).kind).toBe("holds");
    expect(judge(d, seen([], 0), null, true)).toEqual({
      kind: "stale",
      why: expect.stringContaining("orphaned"),
    });
    expect(judge(d, seen([], 0), null, false).kind).toBe("holds");
    // Another decision's difference in its scope is not this one changing.
    const other = diff({ what: "radius 19 → 4" });
    expect(
      judge(
        d,
        seen([{ diff: other, covered: false, decided: true }]),
        null,
        false,
      ).kind,
    ).toBe("holds");
    // An unscoped decision: an undecided difference on a part it never covered is not its change.
    const wide = one(disc({ parts: undefined }));
    expect(
      judge(
        wide,
        seen([
          { diff: diff(), covered: true },
          {
            diff: diff({ part: "Queue", what: "radius 4 → 0" }),
            covered: false,
          },
        ]),
        null,
        false,
      ).kind,
    ).toBe("holds");
    const two = one(
      disc({
        against: ["a box (fill #ececf1, radius 19) → no box", "radius 19 → 4"],
      }),
    );
    expect(
      judge(two, seen([{ diff: diff(), covered: true }]), null, true),
    ).toEqual({
      kind: "stale",
      why: expect.stringContaining('resolved in part: "radius 19 → 4"'),
    });
  });

  test("an undecided pair aspect keeps the gate from a pass", () => {
    const none: Undecided = {
      values: 0,
      differences: 0,
      mockParts: 0,
      appParts: 0,
      tokenGroups: 0,
      unpaired: 0,
      pairAspects: 3,
      views: [],
    };
    expect(gateVerdict([], none).line).toBe(
      "not a pass — 3 differing aspect(s) of paired elements",
    );
  });
});

describe("the gate", () => {
  const none: Undecided = {
    values: 0,
    differences: 0,
    mockParts: 0,
    appParts: 0,
    tokenGroups: 0,
    unpaired: 0,
    pairAspects: 0,
    views: [],
  };
  test("clean, with decided differences, or not a pass", () => {
    const d = one(gap());
    expect(gateVerdict([], none).line).toBe("pass, clean");
    expect(
      gateVerdict([{ d, s: { kind: "holds", notes: [] } }], none).line,
    ).toBe("pass, with 1 decided difference");
    const v = gateVerdict([{ d, s: { kind: "open" } }], {
      ...none,
      values: 3,
      differences: 2,
    });
    expect(v.pass).toBe(false);
    expect(v.line).toBe(
      "not a pass — 3 value(s) off in 2 difference(s); 1 open item(s)",
    );
  });
  test("another failed check keeps the gate from a pass", () => {
    const v = gateVerdict([], none, 2);
    expect(v.pass).toBe(false);
    expect(v.line).toBe(
      "not a pass — 2 other check(s) failed (the FAIL lines above)",
    );
  });
  test("the closing block lists decided ones by kind, the open and the stale", () => {
    const decided = one(gap());
    const open = one({
      on: "view",
      scene: "explore",
      kind: "open",
      reason: "inherited skip",
    });
    const text = decisionsText({
      mapping: "x.parts.json",
      standings: [
        { d: decided, s: { kind: "holds", notes: [] } },
        { d: open, s: { kind: "open" } },
      ],
      facts: facts(),
      left: none,
    });
    expect(text).toBe(
      [
        "decisions (x.parts.json: 2):",
        "  decided differences, by kind:",
        "    Primitive gap:",
        `      decisions.0  padding-top, padding-left 18 → 12 on toolbar — ${TASK}: the toolbar's gap is not a token`,
        "  OPEN — not decided; each fails the gate until it is fixed or decided (a task for an agent's kind, the user's answer for theirs):",
        "    decisions.0  view explore — inherited skip",
        "  gate: not a pass — 1 open item(s)",
      ].join("\n"),
    );
  });
});
