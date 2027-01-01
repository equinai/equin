import { describe, expect, test } from "bun:test";
import {
  createDateFormatter,
  DEFAULT_DATE_FORMAT_PREFS,
} from "@plugins/fields/plugins/date/plugins/format/core/testing";
import {
  entryRowKey,
  formatSectionCount,
  placementKey,
  recordKeyOf,
  sectionsHoldingRow,
  type DataViewSection,
  type FieldDef,
  type FieldGrouping,
} from "../../core";
import { IDENTITY_GROUPING } from "./identity-grouping";
import {
  aggregateSections,
  countPlacedRows,
  hangAttached,
  isGroupableField,
  isMultiValuedGroup,
  NULL_GROUP_KEY,
  partitionIntoSections,
  rollUpNestedCounts,
  type PartitionOptions,
} from "./use-data-view-sections";
import { tallyOfSections } from "./section-tally";
import { liveGroupLowering } from "./live-fields";
import { resolveAttach } from "./attach";

// A flashcard in several sections of a deck: the field that places it is
// multi-valued (`values`), and grouping by it puts the card in each.

interface Card {
  id: string;
  sections: string[];
  parent?: string;
}

const sectionsField: FieldDef<Card> = {
  id: "sections",
  label: "Sections",
  type: "tags",
  values: (c) => c.sections,
  groupable: true,
};

const opts = (
  groupings: Record<string, FieldGrouping> = {},
): PartitionOptions<Card> => ({
  now: 0,
  format: createDateFormatter(DEFAULT_DATE_FORMAT_PREFS),
  order: "asc",
  resolveGrouping: (typeId) => groupings[typeId] ?? IDENTITY_GROUPING,
});

const by = { fieldId: "sections", groupingId: IDENTITY_GROUPING.id };
const cardKey = (c: Card) => c.id;

const CARDS: Card[] = [
  { id: "c1", sections: ["verbs", "nouns"] },
  { id: "c2", sections: ["nouns"] },
  { id: "c3", sections: [] },
  { id: "c4", sections: ["verbs", "verbs"] },
];

const shape = (sections: DataViewSection<Card>[]) =>
  sections.map((s) => [
    s.key,
    s.entries.map((e) => [e.key, e.placement?.rowKey ?? null]),
    formatSectionCount(s.count),
  ]);

describe("multi-valued group-by: a row in each section of its values", () => {
  test("places a row once per distinct value, keys each placement apart, and puts a row with none under None", () => {
    const sections = partitionIntoSections(
      CARDS,
      [sectionsField],
      by,
      cardKey,
      opts(),
    );
    expect(shape(sections)).toEqual([
      [
        "nouns",
        [
          [placementKey("c1", "nouns"), "c1"],
          [placementKey("c2", "nouns"), "c2"],
        ],
        "2",
      ],
      [
        "verbs",
        [
          [placementKey("c1", "verbs"), "c1"],
          // Two values in one bucket: one placement.
          [placementKey("c4", "verbs"), "c4"],
        ],
        "2",
      ],
      [NULL_GROUP_KEY, [[placementKey("c3", NULL_GROUP_KEY), "c3"]], "1"],
    ]);
    // Every entry key is unique across the surface; the record is one.
    const keys = sections.flatMap((s) => s.entries.map((e) => e.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect(
      sections
        .flatMap((s) => s.entries.map(entryRowKey))
        .filter((k) => k === "c1"),
    ).toEqual(["c1", "c1"]);
  });

  test("a single-valued partition keeps its row keys and no placement", () => {
    const tag: FieldDef<Card> = {
      id: "first",
      label: "First",
      value: (c) => c.sections[0] ?? null,
    };
    const sections = partitionIntoSections(
      CARDS,
      [tag],
      { fieldId: "first", groupingId: IDENTITY_GROUPING.id },
      cardKey,
      opts(),
    );
    const entries = sections.flatMap((s) => s.entries);
    expect(entries.map((e) => e.key).sort()).toEqual(["c1", "c2", "c3", "c4"]);
    expect(entries.some((e) => e.placement)).toBe(false);
    expect(countPlacedRows(sections)).toBeNull();
  });

  test("the tally counts a placed row once; the groups stay the sections", () => {
    const sections = partitionIntoSections(
      CARDS,
      [sectionsField],
      by,
      cardKey,
      opts(),
    );
    const placed = countPlacedRows(sections)!;
    expect(placed.all).toBe(4);
    expect(tallyOfSections(sections, true, placed.all)).toEqual({
      rows: { kind: "exact", n: 4 },
      groups: { kind: "exact", n: 3 },
    });
    // Summed, it would read 5.
    expect(tallyOfSections(sections, true).rows.n).toBe(5);
  });

  test("never in a server's sections", () => {
    expect(() =>
      partitionIntoSections(CARDS, [sectionsField], by, cardKey, {
        ...opts(),
        sectioning: { kind: "appearance" },
      }),
    ).toThrow(/multi-valued/);
  });

  test("an aggregate keeps its first member's placement", () => {
    const sections = partitionIntoSections(
      CARDS,
      [sectionsField],
      by,
      cardKey,
      opts(),
    );
    const out = aggregateSections(sections, { getKey: () => "all" });
    const nouns = out.find((s) => s.key === "nouns")!;
    expect(nouns.entries).toHaveLength(1);
    expect(nouns.entries[0]!.placement).toEqual({
      rowKey: "c1",
      sectionKey: "nouns",
    });
  });

  test("attached rows ride with each placement of their parent, keyed apart", () => {
    const rows: Card[] = [
      { id: "c1", sections: ["verbs", "nouns"] },
      { id: "n1", sections: [], parent: "c1" },
    ];
    const attach = {
      getKey: (c: Card) => c.id,
      getParentKey: (c: Card) => c.parent ?? null,
    };
    const resolved = resolveAttach(rows, attach);
    const sections = hangAttached(
      partitionIntoSections(
        resolved.roots,
        [sectionsField],
        by,
        cardKey,
        opts(),
      ),
      resolved,
      { attach, rowKey: cardKey },
    );
    expect(
      sections.map((s) => [
        s.key,
        s.entries[0]!.children!.map((c) => [c.key, entryRowKey(c)]),
      ]),
    ).toEqual([
      ["nouns", [[placementKey("n1", "nouns"), "n1"]]],
      ["verbs", [[placementKey("n1", "verbs"), "n1"]]],
    ]);
  });
});

describe("multi-valued group-by: nested sections count distinct rows", () => {
  // a ▸ b, a ▸ c: a card in b and c counts once in a.
  const forest: FieldGrouping = {
    id: "value",
    label: "Nested",
    ownOrder: () => "value",
    plan: () => (value) => {
      const key = String(value);
      return key === "a"
        ? { key, label: key, order: 0 }
        : {
            key,
            label: key,
            order: key === "b" ? 1 : 2,
            ancestors: [{ key: "a", label: "a", order: 0 }],
          };
    },
  };
  test("a parent's roll-up counts a row placed under two children once", () => {
    const sections = partitionIntoSections(
      [
        { id: "x", sections: ["b", "c"] },
        { id: "y", sections: ["b"] },
      ],
      [sectionsField],
      by,
      cardKey,
      opts({ tags: forest }),
    );
    const placed = countPlacedRows(sections)!;
    const rolled = rollUpNestedCounts(sections, placed);
    expect(rolled.map((s) => [s.key, formatSectionCount(s.count)])).toEqual([
      ["a", "2"],
      ["b", "2"],
      ["c", "1"],
    ]);
    // Without the distinct counts, a would sum to 3.
    expect(formatSectionCount(rollUpNestedCounts(sections)[0]!.count)).toBe(
      "3",
    );
  });
});

describe("multi-valued group-by: who offers it", () => {
  const has = () => true;
  test("a `values` field groups only when it asks to", () => {
    const { groupable: _, ...asked } = sectionsField;
    expect(isGroupableField(asked, has)).toBe(false);
    expect(isGroupableField(sectionsField, has)).toBe(true);
    expect(isMultiValuedGroup(sectionsField)).toBe(true);
    expect(isMultiValuedGroup(asked)).toBe(false);
  });
  test("a view state naming one that did not ask reads as ungrouped, as before", () => {
    const { groupable: _, ...asked } = sectionsField;
    const sections = partitionIntoSections(CARDS, [asked], by, cardKey, opts());
    expect(sections.map((s) => [s.key, s.entries.length])).toEqual([[null, 4]]);
  });
  test("a live source never lowers it", () => {
    const plan = {
      sortFields: [sectionsField],
      groupColumns: new Map([["sections", "sections"]]),
      columnOf: new Map([["sections", "sections"]]),
    } as unknown as Parameters<typeof liveGroupLowering<Card>>[0];
    expect(liveGroupLowering(plan, sectionsField, IDENTITY_GROUPING).kind).toBe(
      "none",
    );
  });
});

describe("multi-valued group-by: the selection names the record", () => {
  const sections = partitionIntoSections(
    CARDS,
    [sectionsField],
    by,
    cardKey,
    opts(),
  );
  test("every section drawing the selected row holds it", () => {
    expect([...sectionsHoldingRow(sections, "c1")].sort()).toEqual([
      "nouns",
      "verbs",
    ]);
  });
});

describe("recordKeyOf: the record a drawn key names", () => {
  test("a placement key names its row; a row key and a fold key name themselves", () => {
    expect(recordKeyOf(placementKey("c1", "nouns"))).toBe("c1");
    expect(recordKeyOf("c1")).toBe("c1");
    const fold = "\u0000fold:sections:nouns";
    expect(recordKeyOf(fold)).toBe(fold);
  });
});

describe("groupRank: a row's order inside each of its sections", () => {
  // A card's position in each section (deck order per section).
  const POS: Record<string, Record<string, number>> = {
    a: { verbs: 2, nouns: 1 },
    b: { verbs: 0, nouns: 0 },
    c: { verbs: 1 },
  };
  const ranked: FieldDef<Card> = {
    ...sectionsField,
    groupRank: (c, value) => POS[c.id]![value]!,
  };
  const rows: Card[] = [
    { id: "a", sections: ["verbs", "nouns"] },
    { id: "b", sections: ["verbs", "nouns"] },
    { id: "c", sections: ["verbs"] },
    { id: "d", sections: [] },
  ];
  const keysOf = (sections: DataViewSection<Card>[]) =>
    sections.map((s) => [s.key, s.entries.map((e) => entryRowKey(e))]);

  test("orders each section by the rank its value gives, when the view has no order", () => {
    const sections = partitionIntoSections(rows, [ranked], by, cardKey, {
      ...opts(),
      unordered: true,
    });
    expect(keysOf(sections)).toEqual([
      ["nouns", ["b", "a"]],
      ["verbs", ["b", "c", "a"]],
      [NULL_GROUP_KEY, ["d"]],
    ]);
  });

  test("keeps the incoming order when the view is ordered (a sort or a manual rank)", () => {
    const sections = partitionIntoSections(rows, [ranked], by, cardKey, opts());
    expect(keysOf(sections)).toEqual([
      ["nouns", ["a", "b"]],
      ["verbs", ["a", "b", "c"]],
      [NULL_GROUP_KEY, ["d"]],
    ]);
  });

  test("without groupRank, an unordered view keeps one order for the row in every section", () => {
    const sections = partitionIntoSections(rows, [sectionsField], by, cardKey, {
      ...opts(),
      unordered: true,
    });
    expect(keysOf(sections)).toEqual([
      ["nouns", ["a", "b"]],
      ["verbs", ["a", "b", "c"]],
      [NULL_GROUP_KEY, ["d"]],
    ]);
  });

  test("a non-finite rank throws, even in a section of one row", () => {
    const nan: FieldDef<Card> = { ...sectionsField, groupRank: () => NaN };
    expect(() =>
      partitionIntoSections([rows[2]!], [nan], by, cardKey, {
        ...opts(),
        unordered: true,
      }),
    ).toThrow(/groupRank returned NaN/);
  });

  test("a mix of number and string ranks throws", () => {
    const mixed: FieldDef<Card> = {
      ...sectionsField,
      groupRank: (c) => (c.id === "a" ? 1 : "x"),
    };
    expect(() =>
      partitionIntoSections(rows, [mixed], by, cardKey, {
        ...opts(),
        unordered: true,
      }),
    ).toThrow(/both a number and a string/);
  });

  test("groupRank on a field that does not group multi-valued throws when grouped by", () => {
    const single: FieldDef<Card> = {
      id: "sections",
      label: "Sections",
      type: "text",
      value: (c) => c.sections[0] ?? null,
      groupRank: () => 0,
    };
    expect(() =>
      partitionIntoSections(rows, [single], by, cardKey, opts()),
    ).toThrow(/declares groupRank/);
  });
});
