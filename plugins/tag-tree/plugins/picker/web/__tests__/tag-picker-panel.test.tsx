/**
 * The pure picker panel over a fixed tree: the tree view (every tag unfolded,
 * ✓ on the selection, "No tag"), the search (path matches, the
 * `Create a / b / c` row bolding only the segments to create) and picking —
 * every write is a spy.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PluginProvider } from "@plugins/framework/plugins/web-sdk/core";
import type { TagRow } from "@plugins/tag-tree/plugins/engine/core";
import { unsortedTagId } from "@plugins/tag-tree/plugins/engine/core/testing";
import { TagPickerPanel } from "../components/tag-picker-panel";
import type { TagPickerOptions, TagPickerWrites } from "../internal/types";

afterEach(cleanup);

const at = new Date(0);
function tag(
  id: string,
  name: string,
  parentId: string | null,
  rank: string,
  color: string | null = null,
): TagRow {
  return {
    id,
    name,
    parentId,
    rank,
    color,
    childColors: null,
    icon: null,
    createdAt: at,
    updatedAt: at,
  };
}

// The mockup's tree: app ▸ website ▸ homepage, chord, places; infra ▸ data-view; theme.
const TAGS: TagRow[] = [
  tag("app", "app", null, "a0", "#7c5cff"),
  tag("web", "website", "app", "a0"),
  tag("home", "homepage", "web", "a0"),
  tag("chord", "chord", "app", "a1", "#ec4899"),
  tag("places", "places", "app", "a2"),
  tag("infra", "infra", null, "a1", "#10b981"),
  tag("dv", "data-view", "infra", "a0"),
  tag("theme", "theme", null, "a2", "#ef6f6c"),
];

function writes(): TagPickerWrites {
  return {
    create: vi.fn(() => Promise.resolve({ id: "new" })),
    createPath: vi.fn(() => Promise.resolve({ id: "leaf", created: ["leaf"] })),
    update: vi.fn(() => Promise.resolve()),
    move: vi.fn(() => Promise.resolve()),
    remove: vi.fn(() => Promise.resolve()),
  };
}

function renderPanel(
  options: Partial<TagPickerOptions> = {},
  w: TagPickerWrites = writes(),
  tags: TagRow[] = TAGS,
) {
  const onPick = vi.fn();
  render(
    <PluginProvider plugins={[]}>
      <TagPickerPanel
        tags={tags}
        writes={w}
        selected={[]}
        onPick={onPick}
        {...options}
      />
    </PluginProvider>,
  );
  return { onPick, writes: w };
}

const search = () => screen.getByRole("textbox", { name: /search or create/i });
const rowOf = (text: string) => {
  const row = screen.getByText(text).closest("[data-tree-row]");
  if (!row) throw new Error(`no row holds "${text}"`);
  return row as HTMLElement;
};

describe("the keys (the tree is a focus-only tree)", () => {
  it("↓ moves focus without picking; Enter picks; ← folds; F2 renames", () => {
    const { onPick } = renderPanel();
    const app = rowOf("app");
    fireEvent.keyDown(app, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rowOf("website"));
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.keyDown(rowOf("website"), { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("web");
    fireEvent.keyDown(app, { key: "ArrowLeft" });
    // Folded: the row folds away (the tree draws its rows through row-fold),
    // drawn but inert until the fold ends.
    expect(
      rowOf("website").closest("[data-row-fold]")?.hasAttribute("inert"),
    ).toBe(true);
    fireEvent.keyDown(rowOf("theme"), { key: "F2" });
    expect(screen.getByRole("textbox", { name: "Tag name" })).toBeTruthy();
  });
});

describe("an Unsorted row (derived: `withUnsortedTags`)", () => {
  const id = unsortedTagId("app");
  const tags = [...TAGS, tag(id, "Unsorted", "app", "a9")];
  const buttonsOf = (text: string) =>
    [...rowOf(text).querySelectorAll("button")].map((b) =>
      b.getAttribute("aria-label"),
    );

  it("is picked and excluded like a tag, and offers no edit", () => {
    const onNegate = vi.fn();
    const { onPick, writes: w } = renderPanel({ onNegate }, writes(), tags);
    // A tag beside it has its sub-tag and ⋯ buttons; it has Exclude alone.
    expect(buttonsOf("places")).toContain("Add sub-tag");
    expect(buttonsOf("Unsorted")).toHaveLength(1);
    fireEvent.click(rowOf("Unsorted"));
    expect(onPick).toHaveBeenCalledWith(id);
    fireEvent.click(rowOf("Unsorted").querySelector("button")!);
    expect(onNegate).toHaveBeenCalledWith(id);
    fireEvent.keyDown(rowOf("Unsorted"), { key: "F2" });
    fireEvent.doubleClick(screen.getByText("Unsorted"));
    expect(screen.queryByRole("textbox", { name: "Tag name" })).toBeNull();
    expect(w.update).not.toHaveBeenCalled();
  });
});

describe("one walk: the search field, No tag, the tree, Create and New tag", () => {
  it("↓ from the search enters at No tag, walks the tree to New tag; ↑ from the top returns", () => {
    renderPanel({ selected: ["home"], offerNone: true });
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(document.activeElement).toBe(rowOf("No tag"));
    fireEvent.keyDown(rowOf("No tag"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(rowOf("app"));
    fireEvent.keyDown(rowOf("app"), { key: "End" });
    expect(document.activeElement).toBe(rowOf("New tag"));
    fireEvent.keyDown(rowOf("New tag"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(rowOf("theme"));
    fireEvent.keyDown(rowOf("theme"), { key: "Home" });
    expect(document.activeElement).toBe(rowOf("No tag"));
    fireEvent.keyDown(rowOf("No tag"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(search());
  });

  it("the rows hold one tab stop", async () => {
    renderPanel({ selected: ["home"], offerNone: true });
    await vi.waitFor(() =>
      expect(
        [...document.querySelectorAll("[data-tree-row]")].filter(
          (r) => r.getAttribute("tabindex") === "0",
        ),
      ).toHaveLength(1),
    );
  });

  it("a query: ↓ walks the results to Create; Enter on Create creates the path", async () => {
    const { writes: w } = renderPanel();
    fireEvent.change(search(), { target: { value: "app/website/h" } });
    // The one result (its leaf's "h" highlighted, so found by id).
    const home = document.querySelector<HTMLElement>('[data-tree-id="home"]')!;
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(document.activeElement).toBe(home);
    fireEvent.keyDown(home, { key: "ArrowDown" });
    const create = screen.getByText(/^Create/).closest("[data-tree-row]")!;
    expect(document.activeElement).toBe(create);
    fireEvent.keyDown(create, { key: "ArrowUp" });
    expect(document.activeElement).toBe(home);
    fireEvent.keyDown(create, { key: "Enter" });
    await vi.waitFor(() =>
      expect(w.createPath).toHaveBeenCalledWith(["app", "website", "h"]),
    );
  });

  it("a query: Enter on a focused result picks it", () => {
    const { onPick } = renderPanel();
    fireEvent.change(search(), { target: { value: "web" } });
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    const first = document.activeElement as HTMLElement;
    expect(first.textContent).toBe("app / website");
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect((document.activeElement as HTMLElement).textContent).toBe(
      "app / website / homepage",
    );
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("home");
  });

  it("Enter on New tag opens its draft; Escape drops it and focus returns to New tag", () => {
    renderPanel();
    fireEvent.keyDown(rowOf("New tag"), { key: "Enter" });
    const draft = screen.getByRole("textbox", { name: "Tag name" });
    expect(document.activeElement).toBe(draft);
    fireEvent.keyDown(draft, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Tag name" })).toBeNull();
    expect(document.activeElement).toBe(rowOf("New tag"));
  });

  it("a sub-tag's draft ended by a key returns focus to its parent row", async () => {
    const { writes: w } = renderPanel();
    const add = screen
      .getAllByRole("button", { name: "Add sub-tag" })
      .find((b) => b.closest('[data-tree-id="theme"]') !== null)!;
    fireEvent.click(add);
    const draft = screen.getByRole("textbox", { name: "Sub-tag name" });
    fireEvent.change(draft, { target: { value: "jobs" } });
    fireEvent.keyDown(draft, { key: "Enter" });
    expect(screen.queryByRole("textbox", { name: "Sub-tag name" })).toBeNull();
    expect(document.activeElement).toBe(rowOf("theme"));
    await vi.waitFor(() => expect(w.create).toHaveBeenCalled());
  });

  it("a rename ended by a key leaves focus on its row", () => {
    renderPanel();
    fireEvent.keyDown(rowOf("theme"), { key: "F2" });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Tag name" }), {
      key: "Escape",
    });
    expect(document.activeElement).toBe(rowOf("theme"));
    fireEvent.keyDown(rowOf("theme"), { key: "F2" });
    const field = screen.getByRole("textbox", { name: "Tag name" });
    fireEvent.change(field, { target: { value: "themes" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement).toBe(rowOf("theme"));
  });
});

describe("the tree (no query)", () => {
  it("shows the whole tree unfolded, ✓ on the selected tag", () => {
    renderPanel({ selected: ["home"] });
    expect(search().getAttribute("placeholder")).toBe("Search or create…");
    for (const name of [
      "app",
      "website",
      "homepage",
      "chord",
      "infra",
      "theme",
      "data-view",
    ]) {
      expect(screen.getByText(name)).toBeTruthy();
    }
    expect(rowOf("homepage").getAttribute("class")).toContain("bg-selected");
    expect(rowOf("chord").getAttribute("class")).not.toContain("bg-selected");
  });

  it("offers No tag only while something is selected; it picks null", () => {
    const { onPick } = renderPanel({ selected: ["home"], offerNone: true });
    fireEvent.click(screen.getByText("No tag"));
    expect(onPick).toHaveBeenCalledWith(null);
    cleanup();
    renderPanel({ selected: [], offerNone: true });
    expect(screen.queryByText("No tag")).toBeNull();
  });

  it("a click picks the row", () => {
    const { onPick } = renderPanel();
    fireEvent.click(screen.getByText("theme"));
    expect(onPick).toHaveBeenCalledWith("theme");
  });

  it("an excluded tag above a pickable one stays, dimmed and unpickable; others are hidden", () => {
    const { onPick } = renderPanel({
      selected: ["home"],
      exclude: (t) => t.id === "app" || t.id === "theme",
    });
    expect(screen.queryByText("theme")).toBeNull();
    expect(rowOf("app").getAttribute("class")).toContain(
      "text-muted-foreground",
    );
    fireEvent.click(screen.getByText("app"));
    expect(onPick).not.toHaveBeenCalled();
  });

  it("draws rolled-up counts", () => {
    renderPanel({ counts: new Map([["app", 7]]) });
    expect(rowOf("app").textContent).toContain("7");
  });

  it("countsOf=own: an open tag shows its own, a folded one its subtree's total", () => {
    const counts = new Map([
      ["app", 4],
      ["web", 1],
      ["home", 2],
    ]);
    renderPanel({ counts, countsOf: "own", defaultExpanded: "roots" });
    // app is open: its own 4. website is folded: 1 + homepage's 2.
    expect(rowOf("app").textContent).toContain("4");
    expect(rowOf("website").textContent).toContain("3");
  });
});

describe("a query", () => {
  it("lists every tag whose path contains it, as its path", () => {
    renderPanel();
    fireEvent.change(search(), { target: { value: "web" } });
    expect(rowOf("homepage").textContent).toBe("app / website / homepage");
    expect(screen.queryByText("chord")).toBeNull();
    expect(screen.queryByText("theme")).toBeNull();
    // Typed as a path, it matches the path.
    fireEvent.change(search(), { target: { value: "app/web" } });
    expect(rowOf("homepage").textContent).toBe("app / website / homepage");
    expect(screen.queryByText("data-view")).toBeNull();
  });

  it("offers Create with only the new segments bold; Enter creates the path and picks its leaf", async () => {
    const { onPick, writes: w } = renderPanel();
    fireEvent.change(search(), { target: { value: "App / website / blog" } });
    const create = screen.getByText(/^Create/);
    const bold = [...create.querySelectorAll("b")].map((b) => b.textContent);
    expect(bold).toEqual(["blog"]);
    expect(create.textContent).toBe("Create App / website / blog");
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(w.createPath).toHaveBeenCalledWith(["App", "website", "blog"]);
    await vi.waitFor(() => expect(onPick).toHaveBeenCalledWith("leaf"));
  });

  it("an existing path (any case) offers no Create; Enter picks it", () => {
    const { onPick, writes: w } = renderPanel();
    fireEvent.change(search(), { target: { value: "APP/Website" } });
    expect(screen.queryByText(/^Create/)).toBeNull();
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("web");
    expect(w.createPath).not.toHaveBeenCalled();
  });
});

describe("as a filter (checkbox)", () => {
  it("marks picked, negated (struck) and partial (an ancestor of either)", () => {
    renderPanel({
      indicator: "checkbox",
      selected: ["home"],
      negated: ["dv"],
    });
    const mark = (text: string) =>
      rowOf(text).querySelector("[data-mark]")?.getAttribute("data-mark");
    expect(mark("homepage")).toBe("picked");
    expect(mark("data-view")).toBe("negated");
    expect(screen.getByText("data-view").getAttribute("class")).toContain(
      "line-through",
    );
    // Ancestors of a picked / negated tag: the partial box.
    for (const name of ["app", "website", "infra"]) {
      expect(mark(name)).toBe("partial");
    }
    expect(mark("theme")).toBe("off");
  });

  it("opens the roots alone with defaultExpanded=roots", () => {
    renderPanel({ defaultExpanded: "roots" });
    expect(screen.getByText("website")).toBeTruthy();
    expect(screen.queryByText("homepage")).toBeNull();
  });

  it("a created path is left unpicked with pickCreated=false", async () => {
    const { onPick, writes: w } = renderPanel({ pickCreated: false });
    fireEvent.change(search(), { target: { value: "theme/dark" } });
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(w.createPath).toHaveBeenCalledWith(["theme", "dark"]);
    await vi.waitFor(() => expect(w.createPath).toHaveReturned());
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe("a backend that is not a tag tree", () => {
  function renderWith(props: Partial<Parameters<typeof TagPickerPanel>[0]>) {
    const onPick = vi.fn();
    render(
      <PluginProvider plugins={[]}>
        <TagPickerPanel tags={TAGS} selected={[]} onPick={onPick} {...props} />
      </PluginProvider>,
    );
    return { onPick };
  }

  it("without writes: a read-only picking tree (no create, ＋, ⋯ or New tag)", () => {
    const { onPick } = renderWith({});
    const box = screen.getByRole("textbox", { name: /search tags/i });
    expect(box.getAttribute("placeholder")).toBe("Search…");
    expect(screen.queryByText("New tag")).toBeNull();
    expect(screen.queryAllByRole("button", { name: "Add sub-tag" })).toEqual(
      [],
    );
    expect(screen.queryAllByRole("button", { name: "More" })).toEqual([]);
    fireEvent.change(box, { target: { value: "nothing-like-it" } });
    expect(screen.queryByText(/^Create/)).toBeNull();
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.click(screen.getByText("chord"));
    expect(onPick).toHaveBeenCalledWith("chord");
  });

  it("names its tags by `noun`, and can draw no search", () => {
    renderWith({ writes: writes(), noun: "label", search: false });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("New label")).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Add sub-label" }).length,
    ).toBeGreaterThan(0);
  });

  it("indicator=none highlights the selected row with no ✓ or box", () => {
    renderWith({ selected: ["chord"], indicator: "none" });
    expect(rowOf("chord").getAttribute("class")).toContain("bg-selected");
    expect(rowOf("chord").querySelector("[data-mark]")).toBeNull();
  });

  it("fadeEmpty=false keeps a 0-count tag's name at full tone", () => {
    renderWith({ counts: new Map([["app", 2]]), fadeEmpty: false });
    expect(screen.getByText("theme").getAttribute("class") ?? "").not.toContain(
      "faint",
    );
  });
});

describe("a name typed in place is a path (rename)", () => {
  const renameField = () => screen.getByRole("textbox", { name: "Tag name" });
  // A double-click whose first click landed on the row opens its rename.
  const openRename = (name: string) => {
    fireEvent.click(screen.getByText(name), { detail: 1 });
    fireEvent.doubleClick(screen.getByText(name));
  };

  it("theme → app/theme nests it under app; the field says where it goes", async () => {
    const { writes: w } = renderPanel();
    openRename("theme");
    fireEvent.change(renameField(), { target: { value: "app/theme" } });
    expect(screen.getByText("Goes in app")).toBeTruthy();
    fireEvent.keyDown(renameField(), { key: "Enter" });
    await vi.waitFor(() =>
      expect(w.move).toHaveBeenCalledWith("theme", {
        parentId: "app",
        targetId: null,
        zone: "after",
      }),
    );
    expect(w.createPath).not.toHaveBeenCalled();
    expect(w.update).not.toHaveBeenCalled();
  });

  it("a name the backend would refuse is said in the field, and Enter keeps it open", () => {
    const { writes: w } = renderPanel();
    openRename("theme");
    fireEvent.change(renameField(), { target: { value: "infra" } });
    expect(screen.getByRole("alert").textContent).toBe(
      "“infra” already exists at the top level",
    );
    expect(renameField().getAttribute("aria-invalid")).toBe("true");
    fireEvent.keyDown(renameField(), { key: "Enter" });
    expect(renameField()).toBeTruthy();
    expect(w.update).not.toHaveBeenCalled();
    expect(w.move).not.toHaveBeenCalled();
  });
});
