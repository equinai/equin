import { describe, expect, it } from "bun:test";
import { drawnPlace, drawnPlacesOf, movedPlaces } from "./drawn-places";
import type { DataViewRowEntry, DataViewSection } from "./types";

type Entry = DataViewRowEntry<unknown>;
const entry = (key: string, extra: Partial<Entry> = {}): Entry => ({
  key,
  row: { id: key },
  ...extra,
});
const section = (
  key: string | null,
  ...entries: Entry[]
): DataViewSection<unknown> => ({
  key,
  count: { kind: "exact", n: entries.length },
  entries,
});

describe("drawnPlacesOf", () => {
  it("places a row by its section and what it is drawn beneath", () => {
    const { places, doubled } = drawnPlacesOf([
      section("a", entry("p", { children: [entry("c")] })),
      section("b", entry("q")),
    ]);
    expect(places.get("p")).toBe(drawnPlace("a", null));
    expect(places.get("c")).toBe(drawnPlace("a", "p"));
    expect(places.get("q")).toBe(drawnPlace("b", null));
    expect(doubled).toEqual([]);
  });

  it("the entries drawn beneath one replace its children", () => {
    const { places } = drawnPlacesOf(
      [section("a", entry("p", { children: [entry("c")] }))],
      {
        beneath: (e) => ({
          entries: e.key === "p" ? [entry("read")] : [],
          open: true,
        }),
      },
    );
    expect([...places.keys()]).toEqual(["p", "read"]);
  });

  it("a key listed at two places has the first, and says so", () => {
    const { places, doubled } = drawnPlacesOf([
      section("a", entry("x")),
      section("b", entry("p", { children: [entry("x")] })),
    ]);
    expect(places.get("x")).toBe(drawnPlace("a", null));
    expect(doubled).toEqual([
      { key: "x", drawn: drawnPlace("a", null), refused: drawnPlace("b", "p") },
    ]);
  });

  it("a place that draws the key has it over one that only lists it", () => {
    const at = drawnPlace("b", null);
    const collapsed = drawnPlacesOf(
      [section("a", entry("x")), section("b", entry("x"))],
      { collapsed: new Set(["a"]) },
    );
    expect(collapsed.places.get("x")).toBe(at);
    expect(collapsed.doubled).toEqual([]);

    const nested = drawnPlacesOf(
      [
        section("a"),
        { ...section("a1", entry("x")), nesting: { depth: 1, parentKey: "a" } },
        section("b", entry("x")),
      ],
      { collapsed: new Set(["a"]) },
    );
    expect(nested.places.get("x")).toBe(at);

    const closed = drawnPlacesOf(
      [
        section("a", entry("p", { children: [entry("x")] })),
        section("b", entry("x")),
      ],
      { beneath: (e) => ({ entries: e.children ?? [], open: false }) },
    );
    expect(closed.places.get("x")).toBe(at);
    expect(closed.doubled).toEqual([]);
  });

  it("a key only a shut place lists is there", () => {
    const { places } = drawnPlacesOf([section("a", entry("x"))], {
      collapsed: new Set(["a"]),
    });
    expect(places.get("x")).toBe(drawnPlace("a", null));
  });

  it("an aggregate's member stands where its entry does, unless listed", () => {
    const { places, doubled } = drawnPlacesOf([
      section("a", entry("g", { memberKeys: ["g", "m", "own"] })),
      section("b", entry("own")),
    ]);
    expect(places.get("m")).toBe(drawnPlace("a", null));
    expect(places.get("own")).toBe(drawnPlace("b", null));
    expect(doubled).toEqual([]);
  });
});

describe("movedPlaces", () => {
  it("is the same map while nothing moves", () => {
    const last = new Map([["x", "1"]]);
    expect(movedPlaces(last, new Map([["x", "1"]]))).toBe(last);
    expect(movedPlaces(last, new Map())).toBe(last);
  });

  it("keeps the last place of a key no longer listed", () => {
    const moved = movedPlaces(new Map([["x", "1"]]), new Map([["x", "2"]]));
    expect(movedPlaces(moved, new Map([["y", "1"]])).get("x")).toBe("2");
  });
});
