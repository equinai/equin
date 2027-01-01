import { describe, expect, test } from "bun:test";
import {
  exactCount,
  atLeastCount,
  foldGroupKey,
  type DataViewRowEntry,
  type DataViewSection,
  type FieldDef,
  type FieldGrouping,
} from "../../core";
import {
  foldByValue,
  foldGroupingOf,
  nextReleasedFolds,
  NO_RELEASED_FOLDS,
  planFoldBuckets,
  releasedValues,
  type FoldBucket,
} from "./fold-by";
import { foldRuleOf, makeFoldKeep } from "./fold-sections";
import { IDENTITY_GROUPING } from "./identity-grouping";

interface Mail {
  id: string;
  day: string;
  bundle: string | null;
  needsYou?: boolean;
}

const entry = (m: Mail): DataViewRowEntry<Mail> => ({ row: m, key: m.id });

/** Sections by day, in the order given (a date-desc read). */
function byDay(mails: Mail[]): DataViewSection<Mail>[] {
  const days = [...new Set(mails.map((m) => m.day))];
  return days.map((day) => {
    const rows = mails.filter((m) => m.day === day);
    return {
      key: day,
      label: day,
      count: exactCount(rows.length),
      entries: rows.map(entry),
    };
  });
}

const bucketOf = (m: Mail): FoldBucket | null =>
  m.bundle === null ? null : { key: m.bundle, label: m.bundle.toUpperCase() };

const keepNeedsYou = makeFoldKeep<Mail>((m) => m.needsYou === true, {
  rowKey: (m) => m.id,
});
const keepNone = makeFoldKeep<Mail>(() => false, { rowKey: (m) => m.id });

const fold = (
  sections: DataViewSection<Mail>[],
  opts: {
    canGrow?: boolean;
    keep?: typeof keepNone;
    above?: ReadonlySet<string>;
  } = {},
) =>
  foldByValue(sections, {
    fieldId: "bundle",
    keep: opts.keep ?? keepNeedsYou,
    bucketOf,
    canGrow: opts.canGrow ?? false,
    ...(opts.above ? { above: opts.above } : {}),
  });

/** Each section as `day: key…`, a fold row as `[VALUE:member,member]`. */
const shape = (sections: DataViewSection<Mail>[]): string[] =>
  sections.map(
    (s) =>
      `${s.key}: ${s.entries
        .map((e) =>
          e.foldGroup
            ? `[${e.foldGroup.label}:${(e.children ?? []).map((c) => c.key).join(",")}]`
            : e.key,
        )
        .join(" ")}`,
  );

describe("foldByValue", () => {
  test("one fold row per value, at its first row, members window-wide", () => {
    const sections = fold(
      byDay([
        { id: "a", day: "today", bundle: "code" },
        { id: "b", day: "today", bundle: null },
        { id: "c", day: "today", bundle: "news", needsYou: true },
        { id: "d", day: "yesterday", bundle: "code" },
        { id: "e", day: "yesterday", bundle: "news" },
        { id: "f", day: "yesterday", bundle: null },
      ]),
    );
    expect(shape(sections)).toEqual([
      // `c` needs you: kept on its own though it has a value; `b` has none.
      "today: [CODE:a,d] b c",
      // `e` is the first news row not kept: news's fold row starts here.
      "yesterday: [NEWS:e] f",
    ]);
  });

  test("the fold row is keyed by field and value, its row its first member", () => {
    const [today] = fold(
      byDay([
        { id: "a", day: "today", bundle: "code" },
        { id: "b", day: "today", bundle: "code" },
      ]),
    );
    const row = today!.entries[0]!;
    expect(row.key).toBe(foldGroupKey("bundle", "code"));
    expect(row.row.id).toBe("a");
    expect(row.foldGroup).toMatchObject({
      fieldId: "bundle",
      valueKey: "code",
      label: "CODE",
      count: 2,
      more: false,
    });
    expect(row.foldGroup!.rows.map((m) => (m as Mail).id)).toEqual(["a", "b"]);
  });

  test("a section whose rows all joined an earlier fold row is dropped", () => {
    const sections = fold(
      byDay([
        { id: "a", day: "today", bundle: "code" },
        { id: "d", day: "yesterday", bundle: "code" },
        { id: "g", day: "older", bundle: null },
      ]),
    );
    expect(shape(sections)).toEqual(["today: [CODE:a,d]", "older: g"]);
  });

  test("section counts drop the rows that left; a fold row counts once", () => {
    const sections = fold(
      byDay([
        { id: "a", day: "today", bundle: "code" },
        { id: "b", day: "today", bundle: "code" },
        { id: "c", day: "today", bundle: null },
        { id: "d", day: "yesterday", bundle: "code" },
        { id: "e", day: "yesterday", bundle: null },
      ]),
    );
    expect(sections.map((s) => s.count)).toEqual([
      exactCount(2),
      exactCount(1),
    ]);
  });

  test("a section with unloaded rows keeps a lower bound", () => {
    const [today] = fold([
      {
        key: "today",
        count: exactCount(5),
        entries: [
          entry({ id: "a", day: "today", bundle: "code" }),
          entry({ id: "b", day: "today", bundle: "code" }),
        ],
      },
    ]);
    expect(today!.count).toEqual(atLeastCount(1));
  });

  test("while the read can grow, a fold row counts what it holds and says more may come", () => {
    const [today] = fold(
      byDay([
        { id: "a", day: "today", bundle: "code" },
        { id: "b", day: "today", bundle: "code" },
      ]),
      { canGrow: true },
    );
    expect(today!.entries[0]!.foldGroup).toMatchObject({
      count: 2,
      more: true,
    });
  });

  test("rows loaded later join the existing fold row, never a second one", () => {
    const first = [
      { id: "a", day: "today", bundle: "code" },
      { id: "b", day: "today", bundle: null },
    ] satisfies Mail[];
    const later = [
      ...first,
      { id: "z", day: "last-week", bundle: "code" },
    ] satisfies Mail[];
    expect(shape(fold(byDay(first), { keep: keepNone }))).toEqual([
      "today: [CODE:a] b",
    ]);
    expect(shape(fold(byDay(later), { keep: keepNone }))).toEqual([
      "today: [CODE:a,z] b",
    ]);
  });

  test("an aggregate or attached rows fold whole, every row counted", () => {
    const [today] = fold([
      {
        key: "today",
        count: exactCount(1),
        entries: [
          {
            row: { id: "a", day: "today", bundle: "code" },
            key: "a",
            members: [
              { id: "a", day: "today", bundle: "code" },
              { id: "a2", day: "today", bundle: "code" },
            ],
            aggregateCount: 2,
            children: [entry({ id: "k", day: "today", bundle: null })],
          },
        ],
      },
    ]);
    const group = today!.entries[0]!.foldGroup!;
    expect(group.rows.map((m) => (m as Mail).id)).toEqual(["a", "a2", "k"]);
    expect(group.count).toBe(3);
  });

  test("nothing to fold leaves the sections as they are", () => {
    const sections = byDay([{ id: "b", day: "today", bundle: null }]);
    expect(fold(sections)).toBe(sections);
  });
});

describe("foldByValue: a fold row in a released page above", () => {
  test("its loaded members are not drawn, nor re-placed at the next one", () => {
    const sections = fold(
      byDay([
        { id: "d", day: "older", bundle: "code" },
        { id: "e", day: "older", bundle: null },
        { id: "f", day: "older", bundle: "news" },
        { id: "g", day: "oldest", bundle: "code", needsYou: true },
      ]),
      { above: new Set(["code"]) },
    );
    // `d` would have become CODE's fold row; `g` needs you, kept on its own.
    expect(shape(sections)).toEqual(["older: e [NEWS:f]", "oldest: g"]);
  });

  test("every value above: no fold row is formed, and the members are still not drawn", () => {
    const sections = fold(
      byDay([
        { id: "d", day: "older", bundle: "code" },
        { id: "e", day: "older", bundle: null },
        { id: "f", day: "oldest", bundle: "news" },
      ]),
      { above: new Set(["code", "news"]) },
    );
    // `oldest` held only `f`: dropped with it.
    expect(shape(sections)).toEqual(["older: e"]);
  });
});

describe("nextReleasedFolds", () => {
  const loaded = (
    above: number,
    rows: [string, string | null][],
  ): Parameters<typeof nextReleasedFolds>[1] => ({
    above,
    order: rows.map(([k]) => k),
    foldOf: new Map(rows),
  });
  const page1: [string, string | null][] = [
    ["a", "code"],
    ["b", null],
    ["c", "news"],
  ];
  const page2: [string, string | null][] = [
    ["d", "code"],
    ["e", "promo"],
  ];

  test("rows leaving the front as the rows above grow were released: their values are remembered", () => {
    let st = nextReleasedFolds(
      NO_RELEASED_FOLDS,
      loaded(0, [...page1, ...page2]),
    );
    expect([...releasedValues(st)]).toEqual([]);
    st = nextReleasedFolds(st, loaded(3, page2));
    expect([...releasedValues(st)].sort()).toEqual(["code", "news"]);
  });

  test("a row removed from the front with nothing released is not remembered", () => {
    let st = nextReleasedFolds(
      NO_RELEASED_FOLDS,
      loaded(3, [...page2, ["f", "news"]]),
    );
    // `d` (Done) leaves the front; the rows above did not grow.
    st = nextReleasedFolds(
      st,
      loaded(3, [
        ["e", "promo"],
        ["f", "news"],
      ]),
    );
    expect([...releasedValues(st)]).toEqual([]);
  });

  test("only as many rows as the rows above grew by", () => {
    let st = nextReleasedFolds(
      NO_RELEASED_FOLDS,
      loaded(0, [...page1, ...page2]),
    );
    // One row released, and `d` removed in the same render.
    st = nextReleasedFolds(
      st,
      loaded(1, [
        ["b", null],
        ["c", "news"],
        ["e", "promo"],
      ]),
    );
    expect([...releasedValues(st)]).toEqual(["code"]);
  });

  test("a row coming back forgets its entry; no rows above forgets every one", () => {
    let st = nextReleasedFolds(
      NO_RELEASED_FOLDS,
      loaded(0, [...page1, ...page2]),
    );
    st = nextReleasedFolds(st, loaded(3, page2));
    st = nextReleasedFolds(
      st,
      loaded(1, [["b", null], ["c", "news"], ...page2]),
    );
    expect([...releasedValues(st)]).toEqual(["code"]);
    st = nextReleasedFolds(st, loaded(0, [...page1, ...page2]));
    expect([...releasedValues(st)]).toEqual([]);
  });
});

describe("planFoldBuckets", () => {
  const field: FieldDef<Mail> = {
    id: "bundle",
    label: "Bundle",
    type: "enum",
    value: (m) => m.bundle,
  };
  test("buckets each value through the grouping; no value → null", () => {
    const grouping: FieldGrouping = {
      id: "value",
      label: "Value",
      ownOrder: () => "declared",
      oneBucketPerValue: true,
      plan: () => (value) => ({
        key: String(value),
        label: `#${String(value)}`,
        order: 0,
        tint: "--categorical-3",
      }),
    };
    const rows: Mail[] = [
      { id: "a", day: "d", bundle: "code" },
      { id: "b", day: "d", bundle: null },
    ];
    const bucket = planFoldBuckets(rows, field, [field], grouping, {
      now: 0,
      format: undefined as never,
    });
    expect(bucket(rows[0]!)).toEqual({
      key: "code",
      label: "#code",
      identity: { tint: "--categorical-3" },
    });
    expect(bucket(rows[1]!)).toBeNull();
  });

  test("a field with no value cannot be folded by", () => {
    expect(() =>
      planFoldBuckets([], { id: "x", label: "X" }, [], IDENTITY_GROUPING, {
        now: 0,
        format: undefined as never,
      }),
    ).toThrow(/no value to fold by/);
  });
});

describe("foldGroupingOf", () => {
  test("the type's one-bucket-per-value grouping, else the identity one", () => {
    const { oneBucketPerValue: _, ...coarse } = IDENTITY_GROUPING;
    const smart: FieldGrouping = { ...coarse, id: "smart" };
    const exact: FieldGrouping = { ...IDENTITY_GROUPING, id: "exact" };
    expect(foldGroupingOf({ label: "", groupings: [smart, exact] }).id).toBe(
      "exact",
    );
    expect(foldGroupingOf({ label: "", groupings: [smart] })).toBe(
      IDENTITY_GROUPING,
    );
  });
});

describe("foldRuleOf with a field", () => {
  const keep = {
    kind: "group" as const,
    id: "k",
    conjunction: "and" as const,
    children: [
      {
        kind: "rule" as const,
        id: "r",
        fieldId: "needsYou",
        operatorId: "is-true",
        value: null,
      },
    ],
  };
  test("a by keeps its keep and drops the limit", () => {
    expect(foldRuleOf(keep, 10, "bundle")).toEqual({ by: "bundle", keep });
    expect(foldRuleOf(null, undefined, "bundle")).toEqual({ by: "bundle" });
  });
  test("without a by, as before", () => {
    expect(foldRuleOf(keep, 10)).toEqual({ keep, limit: 10 });
    expect(foldRuleOf(null, undefined)).toBeNull();
  });
});
