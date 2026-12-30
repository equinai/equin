import { afterEach, describe, expect, it, vi } from "vitest";
import { FocusGroup } from "@plugins/primitives/plugins/dom/plugins/focus-group/web";
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import type {
  CreateOption,
  DataViewDensity,
  FilterGroup,
  QuickFilter,
  ToolbarArrangement,
  ToolbarParts,
} from "../../core";
import { DataViewToolbar } from "../components/toolbar/data-view-toolbar";
import { ToolbarPill } from "../components/toolbar/pills-toolbar";
import { ToolbarLine } from "../components/toolbar/toolbar-line";
import {
  DataViewControlsProvider,
  type DataViewControlsContextValue,
} from "../components/controls/controls-context";

/** Every surface shortcut the toolbar registers, newest render last. */
const surfaceShortcuts: { keys: string; handler: () => void }[][] = [];
vi.mock(
  "@plugins/primitives/plugins/shortcuts/web",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useSurfaceShortcuts: (d: { keys: string; handler: () => void }[]) => {
      surfaceShortcuts.push(d);
    },
  }),
);

/** The `/` binding the latest render registered, if any. */
function slashShortcut(): { handler: () => void } | undefined {
  return surfaceShortcuts.at(-1)?.find((d) => d.keys === "/");
}

/**
 * The arrangement seam: no `toolbar` renders the default inline bar; an
 * arrangement receives the parts built in the forms it asked for; and the
 * compact fold stays the host's, whatever arrangement was passed.
 */

const plugin = {
  id: "data-view-toolbar-arrangement-test",
  description: "toolbar arrangement fixture",
  contributions: [],
} as unknown as LoadedPlugin;

const CREATORS: CreateOption[] = [
  { id: "new", label: "New thing", onSelect: () => {} },
];

let lastParts: ToolbarParts | null = null;

const recordingArrangement: ToolbarArrangement = {
  id: "recording",
  forms: { search: "bare", controls: "round", creators: "round" },
  component: (parts) => {
    lastParts = parts;
    return (
      <div data-testid="arrangement">
        {parts.switcher.chip}
        {parts.search}
        {parts.creators}
      </div>
    );
  },
};

function renderToolbar(opts: {
  arrangement?: ToolbarArrangement;
  density?: DataViewDensity;
  searchPlaceholder?: string;
  asideInset?: string;
  creators?: CreateOption[];
  createLabel?: string;
  quickFilters?: readonly QuickFilter[];
  controls?: Partial<DataViewControlsContextValue>;
  searchable?: boolean;
  reservesFloatingBar?: boolean;
  measured?: boolean;
}) {
  lastParts = null;
  surfaceShortcuts.length = 0;
  return render(
    <PluginProvider plugins={[plugin]}>
      <FocusGroup>
        <DataViewControlsProvider
          {...({
            promotedSettings: [],
            searchScope: null,
            ...opts.controls,
          } as DataViewControlsContextValue)}
        >
          <DataViewToolbar
            searchable={opts.searchable ?? true}
            query=""
            onQueryChange={() => {}}
            creators={"creators" in opts ? opts.creators : CREATORS}
            createLabel={opts.createLabel}
            switcher={{
              strip: <div data-testid="strip" />,
              chip: <div data-testid="chip" />,
            }}
            switcherCount={2}
            quickFilters={opts.quickFilters}
            density={opts.density}
            arrangement={opts.arrangement}
            searchPlaceholder={opts.searchPlaceholder}
            asideInset={opts.asideInset}
            reservesFloatingBar={opts.reservesFloatingBar}
            measured={opts.measured}
          />
        </DataViewControlsProvider>
      </FocusGroup>
    </PluginProvider>,
  );
}

/** Reports every box it watches as 316px wide: a band in a narrow window. */
class NarrowBandObserver {
  static all: NarrowBandObserver[] = [];
  private readonly watched = new Set<Element>();
  constructor(private readonly cb: ResizeObserverCallback) {
    NarrowBandObserver.all.push(this);
  }
  observe(el: Element): void {
    this.watched.add(el);
  }
  unobserve(el: Element): void {
    this.watched.delete(el);
  }
  disconnect(): void {
    this.watched.clear();
  }
  deliver(): void {
    const box = [{ inlineSize: 316, blockSize: 40 }];
    this.cb(
      [...this.watched].map(
        (target) =>
          ({ target, borderBoxSize: box }) as unknown as ResizeObserverEntry,
      ),
      this as unknown as ResizeObserver,
    );
  }
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  NarrowBandObserver.all = [];
});

describe("DataViewToolbar arrangements", () => {
  it("renders the default bar when no arrangement is passed", () => {
    renderToolbar({});

    expect(screen.getByTestId("strip")).toBeTruthy();
    expect(screen.queryByTestId("chip")).toBeNull();
    // The search as a quiet well in its fixed lane, and a labelled creator.
    const input = screen.getByPlaceholderText("Search…");
    // `w-search`: the data-view token group's `searchWidth` (12rem = w-48).
    expect(input.parentElement!.className).toContain("w-search");
    const create = screen.getByRole("button", { name: "New thing" });
    expect(create.textContent).toBe("New thing");
    // The well's trailing `/` — the key the host binds to it.
    expect(screen.getByText("/").closest("kbd")).not.toBeNull();
    // Two pills: the views (the strip) and the tools (search, then a divider
    // before create) — float surfaces that go flat under the default
    // `toolbarPillSurface: flat`.
    const views = screen.getByRole("group", { name: "Views" });
    const tools = screen.getByRole("group", { name: "Tools" });
    for (const pill of [views, tools]) {
      expect(pill.className).toContain("bg-float-fill");
      expect(pill.className).toContain(
        "[@container_style(--toolbar-pill-surface:flat)]:bg-transparent",
      );
      expect(pill.className).toContain(
        "[@container_style(--toolbar-pill-surface:flat)]:p-none",
      );
    }
    expect(views.contains(screen.getByTestId("strip"))).toBe(true);
    expect(tools.contains(input)).toBe(true);
    expect(tools.contains(create)).toBe(true);
    expect(tools.querySelector('[data-slot="separator"]')).not.toBeNull();
  });

  it("places the quick filters on a row under the views and tools, reading and writing the filter", () => {
    const owner: QuickFilter = {
      id: "whose",
      kind: "segmented",
      fieldId: "owner",
      label: "Whose visits",
      options: [
        {
          id: "visitors",
          label: "Visitors",
          rule: { operatorId: "is", value: false },
        },
        { id: "you", label: "You", rule: { operatorId: "is", value: true } },
        { id: "all", label: "All", rule: null },
      ],
    };
    const saved: FilterGroup = {
      kind: "group",
      id: "root",
      conjunction: "and",
      children: [
        {
          kind: "rule",
          id: "r",
          fieldId: "owner",
          operatorId: "is",
          value: false,
        },
      ],
    };
    const setFilter = vi.fn();
    renderToolbar({
      quickFilters: [owner],
      controls: {
        fields: [{ id: "owner", label: "Owner" }],
        filter: { filter: saved, setFilter } as never,
      },
    });

    const pill = screen.getByRole("group", { name: "Quick filters" });
    const views = screen.getByRole("group", { name: "Views" });
    const tools = screen.getByRole("group", { name: "Tools" });
    // On a row of its own, under the row holding the views and tools pills
    // (the views pill sits in its lane, a line of the row).
    const row = views.parentElement?.parentElement;
    expect(row?.contains(tools)).toBe(true);
    expect(row?.contains(pill)).toBe(false);
    expect(row?.nextElementSibling?.contains(pill)).toBe(true);
    const group = screen.getByRole("radiogroup", { name: "Whose visits" });
    expect(pill.contains(group)).toBe(true);
    const visitors = screen.getByRole("radio", { name: "Visitors" });
    expect(visitors.getAttribute("aria-checked")).toBe("true");

    act(() => screen.getByRole("radio", { name: "All" }).click());
    expect(setFilter).toHaveBeenCalledWith(null);
  });

  it("draws no quick-filter pill when the surface declares none", () => {
    renderToolbar({});
    expect(screen.queryByRole("group", { name: "Quick filters" })).toBeNull();
  });

  it("drops the divider when the surface declares no creators", () => {
    renderToolbar({ creators: undefined });

    const tools = screen.getByRole("group", { name: "Tools" });
    expect(tools.querySelector('[data-slot="separator"]')).toBeNull();
  });

  it("hangs the fade under an opaque band, then the default bar's runway", () => {
    const { container } = renderToolbar({});

    const band = container.firstElementChild as HTMLElement;
    // The band itself is opaque and draws no tail of its own…
    expect(band.className).toContain("bg-chrome-mask");
    expect(band.className).not.toContain("sticky-fade");
    // …the tail is the next sibling, pinned at the band's measured bottom,
    // below the band's layer (so pinned group headers cover it)…
    const tail = band.nextElementSibling as HTMLElement;
    expect(tail.className).toContain("sticky-fade");
    expect(tail.className).toContain("z-raised");
    expect(tail.style.top).toBe("var(--dv-header-offset, 0px)");
    // …and the runway that keeps an unscrolled first row out of it.
    const runway = tail.nextElementSibling as HTMLElement;
    // (`toolbarSpaceBelow`, whose default is the `--sticky-fade-tail` runway.)
    expect(runway.style.height).toBe("var(--toolbar-space-below)");
  });

  it("hands an arrangement the parts, built in the forms it asked for", () => {
    renderToolbar({
      arrangement: recordingArrangement,
      searchPlaceholder: "Search apps",
    });

    expect(screen.getByTestId("arrangement")).toBeTruthy();
    expect(screen.getByTestId("chip")).toBeTruthy();
    expect(screen.queryByTestId("strip")).toBeNull();
    // Bare search: the `/` hint, and the surface's own placeholder.
    expect(screen.getByText("/")).toBeTruthy();
    const input = screen.getByPlaceholderText("Search apps");
    // Round creator: the label moves off the button face.
    expect(screen.getByRole("button", { name: "New thing" }).textContent).toBe(
      "",
    );

    // `/` focuses it, whatever the arrangement.
    act(() => slashShortcut()!.handler());
    expect(document.activeElement).toBe(input);
  });

  it("puts an arrangement's spaceBelow after the sticky band, never inside it", () => {
    const { container } = renderToolbar({
      arrangement: { ...recordingArrangement, spaceBelow: "50px" },
    });

    const spacer = container.querySelector<HTMLElement>(
      '[aria-hidden="true"][style*="height: 50px"]',
    );
    expect(spacer).not.toBeNull();
    // A later sibling of the band that holds the arrangement — so the pinned
    // band (and its measured header offset) never grows by it.
    const band = container.firstElementChild!;
    expect(band.contains(screen.getByTestId("arrangement"))).toBe(true);
    expect(band.contains(spacer)).toBe(false);
    expect(spacer!.parentElement).toBe(band.parentElement);
  });

  it("drops spaceBelow and the fade in the compact fold", () => {
    const { container } = renderToolbar({
      arrangement: { ...recordingArrangement, spaceBelow: "50px" },
      density: "compact",
    });

    expect(container.querySelector('[style*="height: 50px"]')).toBeNull();
    expect(container.querySelector(".sticky-fade")).toBeNull();
  });

  it("folds to the compact bar under density=compact, whatever the arrangement", () => {
    renderToolbar({ arrangement: recordingArrangement, density: "compact" });

    expect(screen.queryByTestId("arrangement")).toBeNull();
    expect(lastParts).toBeNull();
    // The compact bar shows the strip (more than one view) and folds search away.
    expect(screen.getByTestId("strip")).toBeTruthy();
    expect(screen.queryByPlaceholderText("Search…")).toBeNull();
    // …so there is no field for `/` to focus.
    expect(slashShortcut()).toBeUndefined();
    // Still two pills: the views, and the tools holding create + options.
    const views = screen.getByRole("group", { name: "Views" });
    const tools = screen.getByRole("group", { name: "Tools" });
    expect(views.contains(screen.getByTestId("strip"))).toBe(true);
    expect(
      tools.contains(screen.getByRole("button", { name: "New thing" })),
    ).toBe(true);
    const options = screen.getByRole("button", { name: "View options" });
    expect(tools.contains(options)).toBe(true);
    // The trigger reveals on hover; the pill (holding create) stays.
    expect(options.className).toContain("opacity-0");
    expect(tools.className).not.toContain("opacity-0");
  });

  it("folds on a band too narrow for a wide row, unless the arrangement fits it (narrow: own)", () => {
    vi.stubGlobal("ResizeObserver", NarrowBandObserver);
    const own = { ...recordingArrangement, narrow: "own" as const };
    const drawn = (
      arrangement: ToolbarArrangement,
      density?: DataViewDensity,
    ) => {
      renderToolbar({ arrangement, density });
      act(() => {
        for (const o of NarrowBandObserver.all) o.deliver();
      });
      const found = screen.queryByTestId("arrangement") !== null;
      cleanup();
      return found;
    };

    expect(drawn(recordingArrangement)).toBe(false);
    expect(drawn(own)).toBe(true);
    // A surface that asks for the fold still gets it.
    expect(drawn(own, "compact")).toBe(false);
  });

  it("draws no search field, in any form, when the list has nothing to search", () => {
    renderToolbar({ searchable: false });
    expect(screen.queryByPlaceholderText("Search…")).toBeNull();
    expect(slashShortcut()).toBeUndefined();
    cleanup();

    renderToolbar({ arrangement: recordingArrangement, searchable: false });
    expect(lastParts!.search).toBeNull();
    cleanup();

    // Folded with nothing else behind it: no options trigger at all.
    renderToolbar({ density: "compact", searchable: false });
    expect(screen.queryByRole("button", { name: "View options" })).toBeNull();
  });

  it("keeps the compact options trigger for quick filters when nothing is searchable", () => {
    renderToolbar({
      density: "compact",
      searchable: false,
      quickFilters: [
        {
          id: "whose",
          kind: "segmented",
          fieldId: "owner",
          label: "Whose visits",
          options: [{ id: "all", label: "All", rule: null }],
        },
      ],
      controls: { fields: [{ id: "owner", label: "Owner" }] },
    });
    expect(screen.getByRole("button", { name: "View options" })).toBeTruthy();
  });

  it("reveals the compact tools pill itself when it holds only the trigger", () => {
    renderToolbar({ density: "compact", creators: undefined });

    const tools = screen.getByRole("group", { name: "Tools" });
    const options = screen.getByRole("button", { name: "View options" });
    expect(tools.contains(options)).toBe(true);
    // No empty pill at rest: the reveal moves from the trigger onto the pill.
    expect(tools.className).toContain("opacity-0");
    expect(options.className).not.toContain("opacity-0");
  });

  it("floats an overlay arrangement's band: absolute, click-through, past the aside", () => {
    renderToolbar({
      arrangement: {
        ...recordingArrangement,
        overlay: true,
        spaceBelow: "50px",
      },
      asideInset: "240px",
    });

    // The band (the `dv.toolbar` part) — the arrangement sits in a box-less
    // wrapper publishing the narrow stage.
    const band = screen
      .getByTestId("arrangement")
      .closest<HTMLElement>('[data-part~="dv.toolbar"]')!;
    expect(band.className).toContain("absolute");
    expect(band.className).toContain("pointer-events-none");
    expect(lastParts!.asideInset).toBe("240px");
    // An overlay band takes no room, so it owes the view no space below.
    expect(document.querySelector('[style*="height: 50px"]')).toBeNull();
  });

  it("hands an in-flow arrangement a zero aside inset by default", () => {
    renderToolbar({ arrangement: recordingArrangement });

    expect(lastParts!.asideInset).toBe("0px");
    // The band (the `dv.toolbar` part) — the arrangement sits in a box-less
    // wrapper publishing the narrow stage.
    const band = screen
      .getByTestId("arrangement")
      .closest<HTMLElement>('[data-part~="dv.toolbar"]')!;
    expect(band.className).not.toContain("pointer-events-none");
  });

  it("floats the compact fold as one card under an overlay arrangement", () => {
    renderToolbar({
      arrangement: { ...recordingArrangement, overlay: true },
      density: "compact",
    });

    expect(screen.queryByTestId("arrangement")).toBeNull();
    const strip = screen.getByTestId("strip");
    // The card opts back into pointer events over the click-through band.
    expect(strip.closest(".pointer-events-auto")).not.toBeNull();
    expect(strip.closest(".pointer-events-none")).not.toBeNull();
  });

  it("draws N creators as the + menu, or a labelled trigger given createLabel", () => {
    const two: CreateOption[] = [
      { id: "a", label: "Song", onSelect: () => {} },
      { id: "b", label: "Folder", onSelect: () => {} },
    ];
    renderToolbar({ creators: two });
    const plus = screen.getByRole("button", { name: "Create" });
    expect(plus.getAttribute("data-part")).toBe("dv.create");
    expect(plus.textContent).toBe("");
    cleanup();

    renderToolbar({ creators: two, createLabel: "Add" });
    const add = screen.getByRole("button", { name: "Add" });
    expect(add.getAttribute("data-part")).toBe("dv.create");
    expect(add.textContent).toBe("Add");
    expect(add.getAttribute("aria-haspopup")).toBe("menu");
  });

  it("keeps an overlay pill's glass under toolbarPillSurface: flat", () => {
    render(
      <ToolbarPill overlay label="Tools" part="dv.tools-pill">
        <span />
      </ToolbarPill>,
    );
    const pill = screen.getByRole("group", { name: "Tools" });
    expect(pill.className).toContain("bg-float-fill");
    expect(pill.className).not.toContain("--toolbar-pill-surface");
  });

  it("stamps the toolbar's parts", () => {
    const { container } = renderToolbar({});
    expect(
      (container.firstElementChild as HTMLElement).getAttribute("data-part"),
    ).toBe("dv.toolbar");
    for (const part of [
      "dv.views-pill",
      "dv.tools-pill",
      "dv.search",
      "dv.pill-divider",
      "dv.create",
    ])
      expect(container.querySelector(`[data-part="${part}"]`)).not.toBeNull();
  });
});

describe("DataViewToolbar: the global floating bar's room", () => {
  const band = (c: HTMLElement) =>
    c.querySelector<HTMLElement>('[data-part~="dv.toolbar"]')!;
  const room = (c: HTMLElement) =>
    band(c).querySelector<HTMLElement>(":scope > [class*=floating-bar-room]");

  it("the band reserves it for any arrangement, not the arrangement's row", () => {
    const { container } = renderToolbar({
      arrangement: recordingArrangement,
      reservesFloatingBar: true,
    });
    // The room is one box inside the band: the band's own padding is the
    // `edge` placement's (its mask spans the region), the anchor names its box.
    expect(band(container).className).toContain("anchor-floating-bar-band");
    expect(band(container).className).toContain("part-at-edge-pad");
    expect(band(container).className).not.toContain("floating-bar-room");
    expect(room(container)?.className).toBe("pr-floating-bar-room");
  });

  it("on both sides when the row follows a centred reading column", () => {
    const { container } = renderToolbar({
      arrangement: recordingArrangement,
      reservesFloatingBar: true,
      measured: true,
    });
    expect(room(container)?.className).toBe("px-floating-bar-room");
  });

  it("not when the band is not the surface's top bar", () => {
    const { container } = renderToolbar({ arrangement: recordingArrangement });
    expect(band(container).className).not.toContain("floating-bar");
  });

  // A band drawn on two lines (Mail: the search line, then the view's rule
  // chips): the bar's anchor is the line it sits on, the innermost anchor in
  // tree order, so a second line growing under it leaves the bar where it is.
  const twoLines: ToolbarArrangement = {
    ...recordingArrangement,
    component: (parts) => (
      <div>
        <ToolbarLine>
          <div data-testid="bar-line">{parts.search}</div>
        </ToolbarLine>
        <div data-testid="second-line" />
      </div>
    ),
  };

  it("anchors a many-line arrangement's ToolbarLine, inside the reserving band", () => {
    const { container } = renderToolbar({
      arrangement: twoLines,
      reservesFloatingBar: true,
    });
    // The band reserves (and names the anchor); the line names the anchor
    // alone, never the class that marks a reserving header.
    const anchors = [
      ...container.querySelectorAll(
        ".anchor-floating-bar-band, .anchor-floating-bar-line",
      ),
    ];
    expect(anchors[0]).toBe(band(container));
    expect(
      container.querySelectorAll(".anchor-floating-bar-band"),
    ).toHaveLength(1);
    const line = anchors.at(-1)!;
    expect(line.className).toContain("anchor-floating-bar-line");
    expect(line.contains(screen.getByTestId("bar-line"))).toBe(true);
    expect(line.contains(screen.getByTestId("second-line"))).toBe(false);
  });

  it("a ToolbarLine anchors nothing when the band does not reserve", () => {
    const { container } = renderToolbar({ arrangement: twoLines });
    expect(container.querySelector(".anchor-floating-bar-band")).toBeNull();
    expect(container.querySelector(".anchor-floating-bar-line")).toBeNull();
  });

  it("not for an arrangement that is never the top bar (topBar: false)", () => {
    const { container } = renderToolbar({
      arrangement: { ...recordingArrangement, topBar: false },
      reservesFloatingBar: true,
    });
    expect(band(container).className).not.toContain("floating-bar");
  });
});
