import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { clause } from "@plugins/network/plugins/live/plugins/filter/core";
import {
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import type {
  FieldDef,
  FilterGroup,
  FilterOperatorSet,
  SegmentedQuickFilter,
} from "../../core";
import { QuickFilters } from "../components/toolbar/quick-filters";
import {
  DataViewControlsProvider,
  type DataViewControlsContextValue,
} from "../components/controls/controls-context";

/**
 * `SegmentedQuickFilter.counts`: each option's count is the active filter
 * with that option picked, over the rows in memory — never a number handed
 * in; none while the rows are not known; a surface not holding its rows whole
 * refuses.
 */

const plugin = {
  id: "data-view-quick-filter-counts-test",
  description: "quick filter counts fixture",
  contributions: [],
} as unknown as LoadedPlugin;

interface Card {
  memory: string;
  deck: string;
}

const fields: FieldDef<unknown>[] = [
  {
    id: "memory",
    label: "Memory",
    type: "text",
    value: (r) => (r as Card).memory,
  },
  { id: "deck", label: "Deck", type: "text", value: (r) => (r as Card).deck },
];

const text: FilterOperatorSet = {
  match: "text",
  domain: "text",
  operators: [
    {
      id: "is",
      label: "Is",
      hasValue: true,
      ops: ["eq"],
      lower: (op, { column }) =>
        typeof op === "string" ? clause(column, "eq", op) : undefined,
    },
  ],
};

const rows: Card[] = [
  { memory: "new", deck: "fr" },
  { memory: "new", deck: "fr" },
  { memory: "new", deck: "de" },
  { memory: "ready", deck: "fr" },
  { memory: "resting", deck: "de" },
];

const memory: SegmentedQuickFilter = {
  kind: "segmented",
  id: "memory",
  fieldId: "memory",
  label: "Memory",
  counts: true,
  options: [
    { id: "all", label: "All", rule: null },
    { id: "new", label: "New", rule: { operatorId: "is", value: "new" } },
    { id: "ready", label: "Ready", rule: { operatorId: "is", value: "ready" } },
  ],
};

function group(...rules: [string, string][]): FilterGroup {
  return {
    kind: "group",
    id: "root",
    conjunction: "and",
    children: rules.map(([fieldId, value], i) => ({
      kind: "rule",
      id: `r${i}`,
      fieldId,
      operatorId: "is",
      value,
    })),
  };
}

function renderCounts(opts: {
  qf?: SegmentedQuickFilter;
  filter?: FilterGroup | null;
  rows?: readonly unknown[] | null;
  rowsWhole?: boolean;
  rowsPending?: boolean;
  fields?: FieldDef<unknown>[];
}) {
  return render(
    <PluginProvider plugins={[plugin]}>
      <DataViewControlsProvider
        {...({
          fields: opts.fields ?? fields,
          rowsPending: opts.rowsPending ?? false,
          rows: opts.rows === undefined ? rows : opts.rows,
          rowsWhole: opts.rowsWhole ?? true,
          filter: {
            filter: opts.filter ?? null,
            setFilter: () => {},
            resolveOperatorSet: (t: string) =>
              t === "text" ? text : undefined,
          },
          promotedSettings: [],
          searchScope: null,
        } as unknown as DataViewControlsContextValue)}
      >
        <QuickFilters quickFilters={[opts.qf ?? memory]} layout="row" />
      </DataViewControlsProvider>
    </PluginProvider>,
  );
}

/** The count each radio draws after its label, or null for none. */
function countOf(name: string): string | null {
  const radio = screen.getByRole("radio", { name: new RegExp(`^${name}`) });
  const text = radio.textContent ?? "";
  return text === name ? null : text.slice(name.length);
}

afterEach(cleanup);

describe("segmented quick filter counts", () => {
  it("counts each option's rule over the rows", () => {
    renderCounts({});
    expect(countOf("All")).toBe("5");
    expect(countOf("New")).toBe("3");
    expect(countOf("Ready")).toBe("1");
  });

  it("keeps the rest of the filter and replaces the field's own rule", () => {
    renderCounts({ filter: group(["deck", "fr"], ["memory", "ready"]) });
    expect(countOf("All")).toBe("3");
    expect(countOf("New")).toBe("2");
    expect(countOf("Ready")).toBe("1");
  });

  it("draws no number while the rows are not known", () => {
    renderCounts({ rows: null });
    expect(countOf("All")).toBeNull();
    expect(countOf("New")).toBeNull();
  });

  it("counts what a pick writes: the view's locked rules kept", () => {
    const locked = group(["memory", "new"]);
    (locked.children[0] as { locked?: true }).locked = true;
    renderCounts({ filter: locked });
    // A pick cannot drop or replace the locked rule, so every option leaves
    // the 3 new rows — what clicking it shows.
    expect(countOf("All")).toBe("3");
    expect(countOf("New")).toBe("3");
    expect(countOf("Ready")).toBe("3");
  });

  it("draws no number while some rows are held out pending a value", () => {
    renderCounts({ rowsPending: true });
    expect(countOf("All")).toBeNull();
  });

  it("draws no number for an option whose field a row's value is not known for", () => {
    const pending = fields.map((f) =>
      f.id === "memory"
        ? {
            ...f,
            rowState: (r: unknown) =>
              (r as Card).memory === "resting"
                ? { status: "pending" as const }
                : { status: "known" as const },
          }
        : f,
    ) as FieldDef<unknown>[];
    renderCounts({ fields: pending });
    // "All" reads no memory value; "New" would, and one is not known yet.
    expect(countOf("All")).toBe("5");
    expect(countOf("New")).toBeNull();
  });

  it("draws none unless asked", () => {
    const { counts: _, ...plain } = memory;
    renderCounts({ qf: plain });
    expect(countOf("All")).toBeNull();
  });

  it("refuses a surface whose rows are not whole", () => {
    expect(() => renderCounts({ rowsWhole: false })).toThrow(/counts/);
  });
});
