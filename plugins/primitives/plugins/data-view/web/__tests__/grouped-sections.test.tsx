import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { DataViewSection } from "../../core";
import { GroupedSections } from "../internal/grouped-sections";
import { SectionBody } from "../components/section-body";
import { symbol } from "@plugins/ui/plugins/icons/core";
import {
  FocusGroup,
  useFocusStop,
} from "@plugins/primitives/plugins/dom/plugins/focus-group/web";

afterEach(cleanup);

const SECTIONS = [
  { key: "queue", label: "Queue", count: { kind: "exact", n: 6 }, entries: [] },
  {
    key: "working",
    label: "Working",
    count: { kind: "exact", n: 2 },
    entries: [],
  },
] as unknown as DataViewSection<unknown>[];

function renderSections(
  headerActions?: (s: DataViewSection<unknown>) => ReactNode,
  collapsed: string[] = [],
) {
  return render(
    <GroupedSections
      sections={SECTIONS}
      headerActions={headerActions}
      collapsedSections={new Set(collapsed)}
    >
      {(section) => <div>rows of {section.key}</div>}
    </GroupedSections>,
  );
}

describe("GroupedSections — stacking", () => {
  it("seals each body's stacking, so a row's raised overlay never paints over a pinned header", () => {
    renderSections();
    const bodies = document.querySelectorAll('[data-part="dv.group"]');
    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      expect(body.getAttribute("class")).toContain("isolate");
    }
  });

  it("unseals the body holding the dragged row — never lifts it — and only that one", () => {
    // The row's own `z-drag` would be sealed inside its body's `isolate`, and
    // slide UNDER a section header it is dragged beneath (the Queue →
    // user-section drag, 2026-11-12). Lifting the whole body instead raised
    // every one of its rows over the new-section card; so the body holding
    // the drag stops being a stacking context and the row orders itself.
    render(
      <GroupedSections sections={SECTIONS} draggedSection="working">
        {(section) => <div>rows of {section.key}</div>}
      </GroupedSections>,
    );
    const bodies = [
      ...document.querySelectorAll<HTMLElement>('[data-part="dv.group"]'),
    ];
    const [queue, working] = bodies;
    expect(working!.className).toContain("isolation-auto");
    expect(working!.className).not.toContain("isolate ");
    expect(working!.className).not.toContain("z-drag");
    expect(working!.hasAttribute("data-holds-drag")).toBe(true);
    expect(queue!.className).toContain("isolate");
    expect(queue!.hasAttribute("data-holds-drag")).toBe(false);
    for (const header of document.querySelectorAll(
      '[data-part="dv.group-header"]',
    )) {
      const band = header.closest(".sticky")!;
      expect(band.className).toContain("z-raised");
    }
  });

  it("unseals nothing while no row drags", () => {
    renderSections();
    for (const body of document.querySelectorAll('[data-part="dv.group"]')) {
      expect(body.getAttribute("class")).toContain("isolate");
      expect(body.getAttribute("class")).not.toContain("z-drag");
    }
  });
});

describe("GroupedSections — group header", () => {
  it("one run: label, count beside it, the rule, then the chevron", () => {
    renderSections();
    const header = screen.getByRole("button", { name: "Queue6" });
    expect(header.getAttribute("aria-expanded")).toBe("true");
    // The count is part of the label's run, in the group role.
    const count = header.querySelector('[data-part="dv.group-count"]')!;
    expect(count.textContent).toBe("6");
    expect(count.getAttribute("class")).toContain("text-group-count-ink");
    // The rule's box sits after the count, out of the a11y tree, shown only
    // under the `rule` style (a style query on the theme token).
    const rule = header.querySelector('[data-part="dv.group-rule"]')!;
    const ruleBox = rule.closest('[aria-hidden="true"]')!;
    expect(ruleBox.getAttribute("class")).toContain("hidden");
    expect(ruleBox.getAttribute("class")).toContain(
      "[@container_style(--group-header-style:rule)]:block",
    );
    expect(
      count.compareDocumentPosition(ruleBox) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The chevron trails the run, hidden at rest while the section is open.
    const chevron = header.lastElementChild!;
    expect(chevron.tagName.toLowerCase()).toBe("svg");
    expect(chevron.getAttribute("data-part")).toBe("dv.group-chevron");
    expect(chevron.getAttribute("class")).toContain("opacity-0");
  });

  it("reveals the chevron on hover", () => {
    renderSections();
    const header = screen.getByRole("button", { name: "Queue6" });
    fireEvent.pointerEnter(header);
    expect(header.lastElementChild!.getAttribute("class")).toContain(
      "opacity-100",
    );
  });

  it("a collapsed section keeps its chevron and its label's ink", () => {
    renderSections(undefined, ["queue"]);
    const header = screen.getByRole("button", { name: "Queue6" });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(header.lastElementChild!.getAttribute("class")).toContain(
      "opacity-100",
    );
    const label = header.querySelector('[data-part="dv.group-label"]')!;
    expect(label.getAttribute("class")).toContain("text-group-label-ink");
    expect(label.getAttribute("class")).not.toContain("text-faint-foreground");
    const open = screen.getByRole("button", { name: "Working2" });
    expect(
      open.querySelector('[data-part="dv.group-label"]')!.getAttribute("class"),
    ).toContain("text-group-label-ink");
  });

  it("the label wears the pill only under the `pill` style", () => {
    renderSections();
    const label = document.querySelector('[data-part="dv.group-label"]')!;
    expect(label.getAttribute("class")).toContain(
      "[@container_style(--group-header-style:pill)]:bg-group-pill-fill",
    );
  });

  it("keeps a section's header actions in the trailing cluster", () => {
    renderSections((s) =>
      s.key === "queue" ? <button type="button">Fold</button> : null,
    );
    const header = screen.getByRole("button", { name: "Queue6" });
    // The hover cluster mounts its buttons once its row is reached.
    fireEvent.pointerOver(header);
    const action = screen.getByRole("button", { name: "Fold" });
    // A sibling of the control, never inside it.
    expect(header.contains(action)).toBe(false);
    expect(header.parentElement!.contains(action)).toBe(true);
  });

  // Mail's day "Done all" disappears once nothing is left to mark: were the
  // header's height its action's, every row below would jump at the click.
  it("holds the action slot one control tall whether or not the section has an action", () => {
    const slotOf = (name: string) => {
      const header = screen.getByRole("button", { name });
      fireEvent.pointerOver(header);
      const slots = header.parentElement!.querySelectorAll<HTMLElement>(
        '[style*="min-block-size"]',
      );
      expect(slots).toHaveLength(1);
      return slots[0]!;
    };
    const { rerender } = renderSections((s) =>
      s.key === "queue" ? <button type="button">Done all</button> : null,
    );
    for (const name of ["Queue6", "Working2"]) {
      expect(slotOf(name).style.minBlockSize).toBe("var(--control-height-xs)");
    }
    // The action goes away: the slot, and so the header's height, stays.
    rerender(
      <GroupedSections
        sections={SECTIONS}
        headerActions={() => null}
        collapsedSections={new Set()}
      >
        {(section) => <div>rows of {section.key}</div>}
      </GroupedSections>,
    );
    expect(screen.queryByRole("button", { name: "Done all" })).toBeNull();
    expect(slotOf("Queue6").style.minBlockSize).toBe(
      "var(--control-height-xs)",
    );
  });

  it("hands an action the rows its section draws: none while collapsed", () => {
    const entries = [
      { key: "a", row: "a" },
      { key: "b", row: "b" },
    ];
    const handed: Record<string, readonly unknown[]> = {};
    render(
      <GroupedSections
        sections={SECTIONS.map((s) => ({ ...s, entries }))}
        headerActions={(section, drawn) => {
          handed[section.key!] = drawn.rows;
          return null;
        }}
        collapsedSections={new Set(["working"])}
      >
        {(section) => <div>rows of {section.key}</div>}
      </GroupedSections>,
    );
    expect(handed).toEqual({ queue: ["a", "b"], working: [] });
  });

  it("a view without header actions draws no action slot", () => {
    renderSections();
    const header = screen.getByRole("button", { name: "Queue6" });
    expect(
      header.parentElement!.querySelector('[style*="min-block-size"]'),
    ).toBeNull();
  });

  it("the band pays what is owed and the header keeps its row pad", () => {
    renderSections();
    const header = screen.getByRole("button", { name: "Queue6" });
    // The header row itself is no follower (its own `p-row` stays), so its
    // label lands on the rows' text column; its sticky band pays the owed inset.
    expect(header.className).not.toContain("part-at-text");
    expect(header.className).toContain("p-row");
    expect(header.closest(".part-at-text")).not.toBeNull();
  });
});

// The fold line is the SectionBody's (see section-body.test.tsx); this pins only
// that a grouped view's body — fold line included — is hidden with its group.
describe("GroupedSections — section body", () => {
  it("a collapsed section hides its body, fold line included", () => {
    const sections = [
      {
        key: "done",
        label: "Done",
        count: { kind: "exact", n: 5 },
        entries: [],
        fold: { hidden: 3, open: false },
      },
    ] as unknown as DataViewSection<unknown>[];
    render(
      <GroupedSections
        sections={sections}
        collapsedSections={new Set(["done"])}
      >
        {(section) => (
          <SectionBody
            section={section}
            foldLines={{ open: new Set(), setOpen: () => {} }}
          >
            <div>rows of {section.key}</div>
          </SectionBody>
        )}
      </GroupedSections>,
    );
    expect(screen.queryByText("rows of done")).toBeNull();
    expect(screen.queryByRole("button", { name: "… 3 more" })).toBeNull();
  });
});

// Nested sections (a forest-shaped grouping): tree order, each level folding on
// its own, a collapsed parent hiding every descendant.
describe("GroupedSections — nested sections", () => {
  const exact = (n: number) => ({ kind: "exact", n });
  const NESTED = [
    {
      key: "app",
      label: "app",
      count: exact(4),
      entries: [{ key: "p2", row: {} }],
      nesting: { depth: 0, parentKey: null },
      identity: { swatch: "#7c5cff" },
    },
    {
      key: "website",
      label: "website",
      count: exact(2),
      entries: [],
      nesting: { depth: 1, parentKey: "app" },
    },
    {
      key: "homepage",
      label: "homepage",
      count: exact(2),
      entries: [{ key: "p1", row: {} }],
      nesting: { depth: 2, parentKey: "website" },
    },
    {
      key: "chord",
      label: "chord",
      count: exact(1),
      entries: [{ key: "p3", row: {} }],
      nesting: { depth: 1, parentKey: "app" },
    },
  ] as unknown as DataViewSection<unknown>[];

  function renderNested(collapsed: string[]) {
    return render(
      <GroupedSections sections={NESTED} collapsedSections={new Set(collapsed)}>
        {(section) => <div>rows of {section.key}</div>}
      </GroupedSections>,
    );
  }

  // A header's text is its label then its count ("app" + "4"): strip the
  // trailing tally to read the label.
  const headers = () =>
    screen
      .getAllByRole("button")
      .map((b) => (b.textContent ?? "").replace(/\d+\+?$/, ""))
      .filter((t) => t !== "");

  it("renders every section in tree order, each header indented by its depth", () => {
    renderNested([]);
    expect(headers()).toEqual(["app", "website", "homepage", "chord"]);
    const depthOf = (label: string) =>
      screen
        .getByRole("button", { name: new RegExp(`^${label}\\d`) })
        .closest("[data-section-depth]")
        ?.getAttribute("data-section-depth") ?? "0";
    expect(["app", "website", "homepage", "chord"].map(depthOf)).toEqual([
      "0",
      "1",
      "2",
      "1",
    ]);
    // A parent's own rows sit above its child sections.
    expect(screen.getByText("rows of app")).toBeTruthy();
    // A section with no rows of its own draws its header alone.
    expect(screen.queryByText("rows of website")).toBeNull();
  });

  it("draws the section's swatch as a dot before its label", () => {
    const { container } = renderNested([]);
    const dots = container.querySelectorAll("[data-section-swatch]");
    expect(dots).toHaveLength(1);
    expect((dots[0] as HTMLElement).style.backgroundColor).toBe(
      "rgb(124, 92, 255)",
    );
  });

  it("collapsing a parent hides every descendant, header and rows", () => {
    renderNested(["app"]);
    expect(headers()).toEqual(["app"]);
    expect(screen.queryByText("rows of app")).toBeNull();
    expect(screen.queryByText("rows of homepage")).toBeNull();
    expect(screen.queryByText("rows of chord")).toBeNull();
  });

  it("children fold independently: a collapsed child hides only its subtree", () => {
    renderNested(["website"]);
    expect(headers()).toEqual(["app", "website", "chord"]);
    expect(screen.getByText("rows of app")).toBeTruthy();
    expect(screen.queryByText("rows of homepage")).toBeNull();
    expect(screen.getByText("rows of chord")).toBeTruthy();
  });

  // Siblings swap (only the current header shows) but each header pins below
  // its whole parent chain, and each branch is its own box so a finished
  // branch takes its pinned headers with it.
  it("a nested header pins below its parent chain, siblings swap", () => {
    const many = [
      ...NESTED,
      ...["x", "y"].map((key) => ({
        key,
        label: key,
        count: exact(1),
        entries: [{ key: `r${key}`, row: {} }],
        nesting: { depth: 0, parentKey: null },
      })),
    ] as unknown as DataViewSection<unknown>[];
    render(
      <GroupedSections sections={many}>
        {(section) => <div>rows of {section.key}</div>}
      </GroupedSections>,
    );
    const band = (label: string) =>
      screen
        .getByRole("button", { name: new RegExp(`^${label}\\d`) })
        .closest<HTMLElement>(".sticky") ??
      (() => {
        throw new Error(`no sticky band for ${label}`);
      })();
    const tops = ["app", "website", "homepage", "chord", "x"].map(
      (label) => band(label).style.top,
    );
    // Roots pin at the base; every nested header below its ancestors (their
    // heights are 0 under jsdom, so the chain shows as a calc over them).
    expect(tops[0]).toBe("var(--dv-header-offset, 0px)");
    expect(tops[1]).toBe("calc(var(--dv-header-offset, 0px) + 0px)");
    expect(tops[2]).toBe("calc(var(--dv-header-offset, 0px) + 0px)");
    expect(tops[3]).toBe("calc(var(--dv-header-offset, 0px) + 0px)");
    expect(tops[4]).toBe("var(--dv-header-offset, 0px)");
    // Each branch is a box: website's band and homepage's share one, inside
    // app's, which x is outside of.
    const app = band("app").parentElement!;
    expect(app.contains(band("homepage"))).toBe(true);
    expect(band("homepage").parentElement).toBe(band("website").parentElement);
    expect(app.contains(band("x"))).toBe(false);
  });
});

describe("GroupedSections — identity chip", () => {
  const withIdentity = [
    {
      key: "doing",
      label: "Doing",
      identity: { icon: symbol("list"), tint: "--categorical-3" },
      count: { kind: "exact", n: 2 },
      entries: [],
    },
    {
      key: "tinted",
      label: "Tinted",
      // A tint alone draws no chip (the chip is the glyph's) — its dot.
      identity: { tint: "--categorical-4" },
      count: { kind: "exact", n: 1 },
      entries: [],
    },
  ] as unknown as DataViewSection<unknown>[];

  function chips() {
    render(
      <GroupedSections sections={withIdentity}>
        {(section) => <div>rows of {section.key}</div>}
      </GroupedSections>,
    );
    return [...document.querySelectorAll('[data-part="dv.group-chip"]')];
  }

  it("draws the chip before the label, tinted, only with an icon", () => {
    const found = chips();
    expect(found).toHaveLength(1);
    const chip = found[0] as HTMLElement;
    expect(chip.style.color).toBe("var(--categorical-3)");
    expect(chip.querySelector("svg")).not.toBeNull();
    // Before the label, in the same run.
    const label = chip.parentElement!.querySelector(
      '[data-part="dv.group-label"]',
    )!;
    expect(label.textContent).toBe("Doing");
    expect(
      chip.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("a colour without a glyph draws the dot, the token's colour through its var", () => {
    render(
      <GroupedSections sections={withIdentity}>
        {(section) => <div>rows of {section.key}</div>}
      </GroupedSections>,
    );
    const dots = [...document.querySelectorAll("[data-section-swatch]")];
    expect(dots).toHaveLength(1);
    expect((dots[0] as HTMLElement).style.backgroundColor).toBe(
      "var(--categorical-4)",
    );
  });

  it("no chip for a section without identity (every existing surface)", () => {
    renderSections();
    expect(document.querySelector('[data-part="dv.group-chip"]')).toBeNull();
    // The parts are still stamped for the metrics diff.
    for (const part of [
      "dv.group-header",
      "dv.group-label",
      "dv.group-count",
      "dv.group-rule",
      "dv.group-chevron",
      "dv.group",
    ]) {
      expect(document.querySelector(`[data-part="${part}"]`)).not.toBeNull();
    }
  });
});

describe("GroupedSections — a collapsed section holding the selection", () => {
  const exact = (n: number) => ({ kind: "exact", n });
  const SECTIONS_WITH_ROWS = [
    {
      key: "pinned",
      label: "Pinned",
      count: exact(1),
      entries: [{ key: "a", row: {} }],
    },
    {
      key: "park",
      label: "Park",
      count: exact(1),
      entries: [{ key: "b", row: {} }],
    },
    {
      key: "app",
      label: "app",
      count: exact(1),
      entries: [],
    },
    {
      key: "website",
      label: "website",
      count: exact(1),
      entries: [
        { key: "parent", row: {}, children: [{ key: "attached", row: {} }] },
      ],
      nesting: { depth: 1, parentKey: "app" },
    },
  ] as unknown as DataViewSection<unknown>[];

  const marked = () =>
    [...document.querySelectorAll("[data-holds-selection]")].map(
      (el) => el.textContent?.replace(/\d+\+?$/, "") ?? "",
    );

  function renderWith(selected: string | undefined, collapsed: string[]) {
    return render(
      <GroupedSections
        sections={SECTIONS_WITH_ROWS}
        collapsedSections={new Set(collapsed)}
        selectedRowId={selected}
      >
        {(section) => <div>rows of {section.key}</div>}
      </GroupedSections>,
    );
  }

  it("marks the collapsed section whose rows hold the selected row", () => {
    renderWith("b", ["pinned", "park"]);
    expect(marked()).toEqual(["Park"]);
  });

  it("marks nothing while that section is open — the row itself shows", () => {
    renderWith("b", ["pinned"]);
    expect(marked()).toEqual([]);
  });

  it("marks the collapsed ancestor of a sub-section holding it (an attached row too)", () => {
    renderWith("attached", ["app"]);
    expect(marked()).toEqual(["app"]);
  });

  it("marks nothing without a selection", () => {
    renderWith(undefined, ["pinned", "park"]);
    expect(marked()).toEqual([]);
  });
});

describe("GroupedSections — a section leaving folds out", () => {
  // jsdom has no animation frames worth running here: the fold's tween is
  // row-fold's (pinned by its own suite). What is pinned here is presence —
  // the section that left is still drawn, inert, while it folds.
  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const day = (key: string) =>
    ({
      key,
      label: key,
      count: { kind: "exact", n: 1 },
      entries: [],
    }) as unknown as DataViewSection<unknown>;
  const draw = (sections: DataViewSection<unknown>[], query?: string) => (
    <GroupedSections sections={sections} query={query}>
      {(section) => <div>rows of {section.key}</div>}
    </GroupedSections>
  );
  const labels = () =>
    [...document.querySelectorAll('[data-part="dv.group-header"]')].map(
      (header) => header.textContent?.replace(/\d+$/, ""),
    );
  const foldBoxes = (key: string) => [
    ...document.querySelectorAll<HTMLElement>(`[data-row-fold="${key}"]`),
  ];

  it("keeps a section that left under the same query, header and body inert", () => {
    const { rerender } = render(
      draw([day("today"), day("yesterday"), day("older")], "q"),
    );
    rerender(draw([day("today"), day("older")], "q"));
    expect(labels()).toEqual(["today", "yesterday", "older"]);
    // Its header and its body box fold as one block.
    const boxes = foldBoxes("yesterday");
    expect(boxes).toHaveLength(2);
    for (const box of boxes) expect(box.hasAttribute("inert")).toBe(true);
    for (const box of foldBoxes("older"))
      expect(box.hasAttribute("inert")).toBe(false);
  });

  describe("a row moving out of a section that leaves", () => {
    // The Queue: a conversation, alone in Working, turns Waiting. Working
    // leaves and folds out; the conversation lands in Waiting, drawn once —
    // twice, it was two focus stops of one key (report-1797369717-ocsq8d).
    const withRows = (key: string, rows: string[]) =>
      ({
        ...day(key),
        entries: rows.map((k) => ({ key: k })),
      }) as unknown as DataViewSection<unknown>;
    function RowStop({ id }: { id: string }) {
      return <div {...useFocusStop(id)}>{id}</div>;
    }
    const drawRows = (sections: DataViewSection<unknown>[]) => (
      <FocusGroup>
        <GroupedSections sections={sections} query="q">
          {(section) =>
            (section.entries as unknown as { key: string }[]).map((e) => (
              <RowStop key={e.key} id={e.key} />
            ))
          }
        </GroupedSections>
      </FocusGroup>
    );
    const drawnIn = (key: string) => {
      const box = foldBoxes(key).find(
        (b) =>
          b.getAttribute("data-part") === "dv.group" ||
          b.querySelector('[data-part="dv.group"]') !== null,
      )!;
      return [...box.querySelectorAll<HTMLElement>("[data-focus-key]")].map(
        (el) => el.dataset.focusKey,
      );
    };

    it("lands in its new section, and the leaving one no longer draws it", () => {
      const { rerender } = render(
        drawRows([
          withRows("working", ["conv"]),
          withRows("waiting", ["other"]),
        ]),
      );
      rerender(drawRows([withRows("waiting", ["conv", "other"])]));
      // Working still folds out, without the row that moved.
      expect(labels()).toEqual(["working", "waiting"]);
      expect(drawnIn("working")).toEqual([]);
      expect(drawnIn("waiting")).toEqual(["conv", "other"]);
    });

    it("keeps drawing the rows that left with the section", () => {
      const { rerender } = render(
        drawRows([
          withRows("working", ["conv", "gone"]),
          withRows("waiting", ["other"]),
        ]),
      );
      rerender(drawRows([withRows("waiting", ["conv", "other"])]));
      expect(drawnIn("working")).toEqual(["gone"]);
    });
  });

  it("lands as is under a new query (a filter, not a departure)", () => {
    const { rerender } = render(
      draw([day("today"), day("yesterday"), day("older")], "q"),
    );
    rerender(draw([day("today"), day("older")], "q2"));
    expect(labels()).toEqual(["today", "older"]);
  });

  it("lands as is without a query", () => {
    const { rerender } = render(
      draw([day("today"), day("yesterday"), day("older")]),
    );
    rerender(draw([day("today"), day("older")]));
    expect(labels()).toEqual(["today", "older"]);
  });
});
