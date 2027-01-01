import { expect, test } from "bun:test";
import { tagColor, unsortedTagId, type NamedTagNode } from "./tree";
import {
  standaloneTagName,
  unsortedTagIds,
  withUnsortedTags,
} from "./unsorted";

function tag(
  id: string,
  parentId: string | null,
  rank = "a0",
  extra: Partial<NamedTagNode> = {},
): NamedTagNode {
  return {
    id,
    parentId,
    rank,
    name: id,
    color: null,
    childColors: null,
    ...extra,
  };
}

const TAGS = [
  tag("food", null, "a0", { color: "#f97316" }),
  tag("bar", "food", "a0"),
  tag("wine", "bar"),
  tag("cafe", "food", "a1"),
  tag("been", null, "a1"),
];
const sorts = (t: NamedTagNode) => t.id !== "been";
const unsorted = (...ids: string[]) => unsortedTagIds(ids, TAGS, sorts);

test("an item directly in a tag that has sub-tags is unsorted there", () => {
  expect(unsorted("bar")).toEqual([unsortedTagId("bar")]);
  expect(unsorted("food", "cafe")).toEqual([]);
  expect(unsorted("wine")).toEqual([]);
  // Carrying the parent beside the sub-tag is sorted.
  expect(unsorted("bar", "wine")).toEqual([]);
  // One sorted branch does not sort another.
  expect(unsorted("bar", "cafe")).toEqual([unsortedTagId("bar")]);
});

test("an item no tag files is unsorted at the root, a status not counting", () => {
  expect(unsorted()).toEqual([unsortedTagId(null)]);
  expect(unsorted("been")).toEqual([unsortedTagId(null)]);
  expect(unsorted("gone")).toEqual([unsortedTagId(null)]);
  expect(unsorted("been", "cafe")).toEqual([]);
});

test("the tree gets a row per present id, last among its siblings", () => {
  const rows = withUnsortedTags(
    TAGS,
    [unsortedTagId("food"), unsortedTagId(null), unsortedTagId("gone"), "bar"],
    (node) => node,
    (last) => `${last}+`,
  );
  expect(rows.slice(TAGS.length)).toMatchObject([
    { id: unsortedTagId("food"), parentId: "food", rank: "a1+" },
    { id: unsortedTagId(null), parentId: null, rank: "a1+" },
  ]);
  expect(
    withUnsortedTags(
      TAGS,
      [],
      (n) => n,
      () => "",
    ),
  ).toBe(TAGS);
  // It wears its parent's colour, and is named after it out of the tree.
  expect(tagColor(unsortedTagId("food"), rows)).toBe("#f97316");
  expect(standaloneTagName(rows[TAGS.length]!, rows)).toBe("Unsorted food");
  expect(standaloneTagName(rows[TAGS.length + 1]!, rows)).toBe("Unsorted");
});
