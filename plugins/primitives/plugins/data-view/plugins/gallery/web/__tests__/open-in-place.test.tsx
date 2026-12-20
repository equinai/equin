import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import {
  installStorage,
  QuotaStorage,
} from "@plugins/primitives/plugins/dom/plugins/web-storage/web/testing";
import {
  flushKept,
  KeepScope,
} from "@plugins/primitives/plugins/kept-state/web";
import {
  DataViewSlots,
  type DataViewRenderProps,
  type FieldDef,
} from "@plugins/primitives/plugins/data-view/web";
import type { ExpandChange } from "@plugins/primitives/plugins/tree/core";
import { Fields } from "@plugins/fields/web";
import { sealedRowActivation } from "@plugins/primitives/plugins/data-view/web/testing";
import { GalleryView } from "../components/gallery-view";
import type { GalleryViewOptions } from "../internal/options";

/**
 * A card opened in place (`GalleryViewOptions.detail`, the list's shared
 * `RowDetailOptions`): ONE tile across the grid's full width in the card's
 * place, its summary over the surface's detail; activating it again, or
 * another card (exclusive), closes it.
 */

beforeAll(() => {
  installStorage("local", new QuotaStorage());
  installStorage("session", new QuotaStorage());
});
afterEach(cleanup);

const plugin = {
  id: "data-view-gallery-open-test",
  description: "gallery open-in-place fixture",
  contributions: [],
  slots: { ...DataViewSlots, Identity: Fields.Identity },
} as unknown as LoadedPlugin;

type Row = { id: string; name: string };

const FIELDS: FieldDef<Row>[] = [
  {
    id: "name",
    label: "Name",
    type: "plain",
    value: (r) => r.name,
    primary: true,
  },
];

const ROWS: Row[] = ["a", "b", "c", "d"].map((id) => ({
  id,
  name: `card ${id}`,
}));

const detail: GalleryViewOptions<Row>["detail"] = (r, controls) => (
  <div>
    <p>{`detail of ${r.id}`}</p>
    <button type="button" onClick={() => controls.openNext()}>
      next
    </button>
  </div>
);

function Gallery({
  options,
  expanded,
  setExpanded,
  activates,
}: {
  options: GalleryViewOptions<Row>;
  expanded?: Record<string, boolean>;
  setExpanded?: (changes: readonly ExpandChange[]) => void;
  activates?: boolean;
}): ReactNode {
  const props: DataViewRenderProps<Row> = {
    revealSelection: true,
    placement: {},
    rows: ROWS,
    fields: FIELDS,
    rowKey: (r) => r.id,
    state: { sort: [], query: "", filter: null },
    setSort: () => {},
    setSortDirection: () => {},
    updateViewOptions: () => {},
    hideField: () => {},
    sortHeader: { active: [], sortable: new Set<string>() },
    setFilter: () => {},
    expanded: expanded ?? {},
    keep: "surface/gallery",
    setExpanded: setExpanded ?? (() => {}),
    now: 0,
    groupOrder: "asc",
    rowsComplete: true,
    sectioning: { kind: "bucket" },
    options,
    ...(activates === true
      ? { rowActivation: sealedRowActivation(() => () => {}) }
      : {}),
  };
  return (
    <GalleryView {...(props as unknown as DataViewRenderProps<unknown>)} />
  );
}

function mount(node: ReactNode, place = "p:gallery") {
  return render(
    <PluginProvider plugins={[plugin]}>
      <KeepScope segment="t:tab">
        <KeepScope segment={place}>{node}</KeepScope>
      </KeepScope>
    </PluginProvider>,
  );
}

const EXCLUSIVE: GalleryViewOptions<Row> = {
  detail,
  detailOnActivate: true,
  detailExclusive: true,
};

/** The keys of the cards drawn closed, and of the tiles drawn open. */
function drawn(container: HTMLElement) {
  const keys = (part: string) =>
    [...container.querySelectorAll(`[data-part~="${part}"]`)].map((el) =>
      el.getAttribute("data-row-key"),
    );
  return { closed: keys("dv.card"), open: keys("dv.card-open") };
}

const card = (container: HTMLElement, key: string) =>
  container.querySelector(`[data-row-key="${key}"]`)!;
const summary = (container: HTMLElement) =>
  container.querySelector('[data-part~="dv.card-open-summary"]')!;

describe("data-view gallery: a card opened in place", () => {
  it("draws the opened card as one full-width tile in its place, the others around it", () => {
    const { container } = mount(<Gallery options={EXCLUSIVE} />);
    expect(drawn(container)).toEqual({
      closed: ["a", "b", "c", "d"],
      open: [],
    });
    expect(card(container, "b").getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(card(container, "b"));
    expect(drawn(container)).toEqual({ closed: ["a", "c", "d"], open: ["b"] });
    const tile = card(container, "b");
    // In the card's place in the flow, across every column.
    expect(tile.className).toContain("col-span-full");
    const order = [...container.querySelectorAll("[data-row-key]")].map((el) =>
      el.getAttribute("data-row-key"),
    );
    expect(order).toEqual(["a", "b", "c", "d"]);
    expect(screen.getByText("detail of b")).toBeTruthy();
    // The summary is the record: its title, and the stop that closes it.
    expect(summary(container).getAttribute("aria-expanded")).toBe("true");
    expect(summary(container).textContent).toContain("card b");
  });

  it("closes on the summary's activation, and on another card's (exclusive)", () => {
    const { container } = mount(<Gallery options={EXCLUSIVE} />);
    fireEvent.click(card(container, "b"));
    fireEvent.click(card(container, "d"));
    expect(drawn(container).open).toEqual(["d"]);
    fireEvent.click(summary(container));
    expect(drawn(container).open).toEqual([]);
  });

  it("moves on with openNext", () => {
    const { container } = mount(<Gallery options={EXCLUSIVE} />);
    fireEvent.click(card(container, "a"));
    fireEvent.click(screen.getByRole("button", { name: "next" }));
    expect(drawn(container).open).toEqual(["b"]);
  });

  it("keeps the exclusive open card as view state of its place", () => {
    const first = mount(<Gallery options={EXCLUSIVE} />, "p:kept");
    fireEvent.click(card(first.container, "c"));
    first.unmount();
    flushKept();
    const again = mount(<Gallery options={EXCLUSIVE} />, "p:kept");
    expect(drawn(again.container).open).toEqual(["c"]);
    again.unmount();
    const fresh = mount(<Gallery options={EXCLUSIVE} />, "p:fresh");
    expect(drawn(fresh.container).open).toEqual([]);
  });

  it("reads and writes the expand map without detailExclusive", () => {
    const writes: (readonly ExpandChange[])[] = [];
    const { container } = mount(
      <Gallery
        options={{ detail, detailOnActivate: true }}
        expanded={{ a: true, c: true }}
        setExpanded={(c) => writes.push(c)}
      />,
    );
    expect(drawn(container).open).toEqual(["a", "c"]);
    fireEvent.click(card(container, "b"));
    expect(writes).toEqual([[{ id: "b", expanded: true }]]);
  });

  it("refuses options it cannot draw", () => {
    const quiet = (node: ReactNode) => () => mount(node);
    expect(quiet(<Gallery options={{ detail }} />)).toThrow(/detailOnActivate/);
    expect(
      quiet(<Gallery options={{ ...EXCLUSIVE, layout: "strip" }} />),
    ).toThrow(/grid layout/);
    expect(quiet(<Gallery options={{ detailExclusive: true }} />)).toThrow(
      /needs a `detail`/,
    );
    expect(quiet(<Gallery options={EXCLUSIVE} activates />)).toThrow(
      /the surface activates it too/,
    );
  });
});
