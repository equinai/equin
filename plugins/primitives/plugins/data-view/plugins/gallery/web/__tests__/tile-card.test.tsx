import { describe, it, expect, afterEach } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import {
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import {
  DataViewSlots,
  type DataViewRenderProps,
  type FieldDef,
  type TableCellProps,
} from "@plugins/primitives/plugins/data-view/web";
import { defineFieldType, defineFieldIdentity } from "@plugins/fields/core";
import { Fields } from "@plugins/fields/web";
import { sealedRowActivation } from "@plugins/primitives/plugins/data-view/web/testing";
import { GalleryView } from "../components/gallery-view";
import type { GalleryViewOptions } from "../internal/options";

/**
 * The tile card (`card: "tile"`): a picture-less raised tile, the lead drawn
 * large on top (`dv.card-mark`, the `cardMark` pick), the title and subtitle
 * centred under it, the tokens centred at its foot — and no cover. Local
 * fixture cells for a synthetic type (no `fields/*` import: that is a cycle).
 */
function PlainCell(props: TableCellProps) {
  return <span>{String(props.value ?? "")}</span>;
}

const plainIdentity = defineFieldIdentity<string>({
  type: defineFieldType<string>("plain"),
  kind: "label",
});

const plugin = {
  id: "data-view-gallery-tile-test",
  description: "gallery tile fixture",
  contributions: [
    DataViewSlots.Cell({ match: "plain", component: PlainCell }),
    Fields.Identity({ identity: plainIdentity }),
  ],
  slots: { ...DataViewSlots, Identity: Fields.Identity },
} as unknown as LoadedPlugin;

type Row = {
  id: string;
  glyph: string;
  word: string;
  meaning: string;
  state: string;
};

const FIELDS: FieldDef<Row>[] = [
  { id: "glyph", label: "Glyph", type: "plain", value: (r) => r.glyph },
  {
    id: "word",
    label: "Word",
    type: "plain",
    primary: true,
    value: (r) => r.word,
  },
  { id: "meaning", label: "Meaning", type: "plain", value: (r) => r.meaning },
  { id: "state", label: "State", type: "plain", value: (r) => r.state },
];

const ROWS: Row[] = [
  {
    id: "1",
    glyph: "◐",
    word: "telo",
    meaning: "water, liquid",
    state: "Ready",
  },
];

function renderGallery(
  card: GalleryViewOptions["card"],
  extra: Partial<DataViewRenderProps<Row>> = {},
) {
  const props: DataViewRenderProps<Row> = {
    revealSelection: true,
    placement: {
      place: { glyph: "lead", meaning: "line2", state: "trail" },
    },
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
    keep: "test",
    setExpanded: () => {},
    now: 0,
    groupOrder: "asc",
    rowsComplete: true,
    sectioning: { kind: "bucket" },
    options: { card } satisfies GalleryViewOptions,
    cover: () => ({ kind: "node", node: <i data-testid="photo" /> }),
    ...extra,
  };
  return render(
    <PluginProvider plugins={[plugin]}>
      <GalleryView {...(props as DataViewRenderProps<unknown>)} />
    </PluginProvider>,
  );
}

const card = (container: HTMLElement, key: string) =>
  container.querySelector<HTMLElement>(`[data-row-key="${key}"]`)!;

const follows = (a: Element, b: Element) =>
  (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

afterEach(cleanup);

describe("data-view gallery tile card", () => {
  it("draws the mark on top, then the title and subtitle, then the tokens — no cover", () => {
    const { container } = renderGallery("tile");
    const tile = card(container, "1");
    expect(tile.querySelector('[data-part="dv.cover"]')).toBeNull();
    expect(within(tile).queryByTestId("photo")).toBeNull();
    const mark = tile.querySelector('[data-part="dv.card-mark"]')!;
    expect(mark.textContent).toBe("◐");
    const title = tile.querySelector('[data-part="dv.card-title"]')!;
    const subtitle = tile.querySelector('[data-part="dv.card-subtitle"]')!;
    const tokens = tile.querySelector('[data-part="dv.card-tokens"]')!;
    expect(title.textContent).toBe("telo");
    expect(subtitle.textContent).toBe("water, liquid");
    expect(tokens.textContent).toContain("Ready");
    expect(follows(mark, title)).toBe(true);
    expect(follows(title, subtitle)).toBe(true);
    expect(follows(subtitle, tokens)).toBe(true);
  });

  it("centres every line", () => {
    const { container } = renderGallery("tile");
    const tile = card(container, "1");
    // The title is a fit-width block, centred by its margins.
    expect(
      tile.querySelector('[data-part="dv.card-title"]')!.className,
    ).toContain("mx-auto");
    expect(
      tile.querySelector('[data-part="dv.card-subtitle"]')!.className,
    ).toContain("text-center");
    // The token run is inline content of its clip, centred as text.
    const clip = tile.querySelector('[data-part="dv.card-token"]')!
      .parentElement!.parentElement!;
    expect(clip.className).toContain("text-center");
  });

  it("the panel card keeps its lines at their start edge", () => {
    const { container } = renderGallery("panel");
    const panel = card(container, "1");
    expect(panel.querySelector('[data-part="dv.card-mark"]')).toBeNull();
    expect(
      panel.querySelector('[data-part="dv.card-title"]')!.className,
    ).not.toContain("mx-auto");
  });

  it("rings the selected tile and activates on click, like every card", () => {
    const activated: string[] = [];
    const { container } = renderGallery("tile", {
      selectedRowId: "1",
      rowActivation: sealedRowActivation((r: Row) => () => {
        activated.push(r.id);
      }),
    });
    const tile = card(container, "1");
    // The ring is on the panel that lifts, inside the still hover box.
    expect(tile.firstElementChild!.className).toContain("state-ring");
    expect(tile.className).toContain("group/cover");
    fireEvent.click(tile);
    expect(activated).toEqual(["1"]);
  });

  it("keeps the mark on one line, cut at its end rather than wrapped", () => {
    const { container } = renderGallery("tile");
    const mark = card(container, "1").querySelector<HTMLElement>(
      '[data-part="dv.card-mark"]',
    )!;
    expect(mark.className).toContain("whitespace-nowrap");
    expect(mark.className).toContain("overflow-x-hidden");
  });
});
