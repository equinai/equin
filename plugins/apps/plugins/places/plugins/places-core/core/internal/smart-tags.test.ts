import { expect, test } from "bun:test";
import { unsortedTagId } from "@plugins/tag-tree/plugins/engine/core/testing";
import {
  isClosed,
  patchSmartOverrides,
  placePrice,
  showPlace,
  smartPatchFor,
  withUnsorted,
  type SmartFacts,
  type SmartTagNode,
} from "./smart-tags";
import { ringColors, tagPlaceCounts, type PlaceTagNode } from "./tag-tree";

type Tag = SmartTagNode & PlaceTagNode & { readonly icon: string | null };
function tag(
  id: string,
  parentId: string | null,
  extra: Partial<Tag> = {},
): Tag {
  return {
    id,
    parentId,
    name: id,
    rank: "a0",
    color: null,
    childColors: null,
    icon: null,
    googleTypes: [],
    role: null,
    smart: null,
    onPin: true,
    ...extra,
  };
}
const TAGS: Tag[] = [
  tag("been", null, { role: "been", color: "#22c55e" }),
  tag("food", null, { color: "#f97316" }),
  tag("bar", "food"),
  tag("cafe", "food", { rank: "a1" }),
  tag("price", null, { color: "#d97706" }),
  tag("p2", "price", { smart: "price-2", onPin: false }),
  tag("p4", "price", { smart: "price-4", rank: "a1", color: "#990000" }),
  tag("closed", null, { smart: "closed", onPin: false, color: "#78716c" }),
];
function place(tags: string[], facts: Partial<SmartFacts> = {}) {
  return {
    tags,
    businessStatus: null,
    priceLevel: null,
    smartOverrides: {},
    ...facts,
  };
}
const shown = (tags: string[], facts?: Partial<SmartFacts>) =>
  showPlace(place(tags, facts), TAGS);

test("Google's facts set the smart tags, after the place's own", () => {
  expect(
    shown(["cafe"], { priceLevel: 2, businessStatus: "CLOSED_PERMANENTLY" }),
  ).toMatchObject({ tags: ["cafe", "p2", "closed"], ownTags: ["cafe"] });
  // Free, temporarily closed, or a level no tag holds: nothing.
  expect(
    shown(["cafe"], { priceLevel: 0, businessStatus: "CLOSED_TEMPORARILY" })
      .tags,
  ).toEqual(["cafe"]);
  expect(shown(["cafe"], { priceLevel: 3 }).tags).toEqual(["cafe"]);
});

test("the user's word wins over Google's, both ways", () => {
  const google = { priceLevel: 2, businessStatus: "CLOSED_PERMANENTLY" };
  expect(
    shown(["cafe"], { ...google, smartOverrides: { price: 4, closed: false } })
      .tags,
  ).toEqual(["cafe", "p4"]);
  expect(
    shown(["cafe"], { ...google, smartOverrides: { price: "none" } }).tags,
  ).toEqual(["cafe", "closed"]);
  expect(isClosed(place([], { smartOverrides: { closed: true } }))).toBe(true);
});

test("an override is set, kept, and taken back", () => {
  const set = patchSmartOverrides({ closed: false }, { price: 4 });
  expect(set).toEqual({ closed: false, price: 4 });
  expect(patchSmartOverrides(set, { price: "auto" })).toEqual({
    closed: false,
  });
  expect(patchSmartOverrides({}, smartPatchFor("price-3"))).toEqual({
    price: 3,
  });
  expect(placePrice(place([], { priceLevel: 1, smartOverrides: set }))).toBe(4);
});

test("a smart tag or Been is no category: the place is still unsorted", () => {
  expect(shown(["been"], { priceLevel: 4 }).tags).toEqual([
    "been",
    "p4",
    unsortedTagId(null),
  ]);
  expect(shown(["food"], { priceLevel: 4 }).tags).toEqual([
    "food",
    "p4",
    unsortedTagId("food"),
  ]);
});

test("Unsorted counts are part of their tag's, and an empty one has no row", () => {
  const places = [shown(["food"]), shown(["bar"]), shown(["cafe"])];
  const rows = withUnsorted(
    TAGS,
    places.flatMap((p) => p.tags),
  );
  expect(rows.slice(TAGS.length).map((t) => t.id)).toEqual([
    unsortedTagId("food"),
  ]);
  const counts = tagPlaceCounts(places, rows);
  expect(counts.get("food")).toBe(3);
  expect(counts.get(unsortedTagId("food"))).toBe(1);
});

test("a pin wears only the tags shown on pins, the price last", () => {
  expect(ringColors(shown(["cafe"], { priceLevel: 4 }), TAGS)).toEqual([
    "#f97316",
    "#990000",
  ]);
  expect(
    ringColors(
      shown(["cafe"], { priceLevel: 2, businessStatus: "CLOSED_PERMANENTLY" }),
      TAGS,
    ),
  ).toEqual(["#f97316"]);
});
