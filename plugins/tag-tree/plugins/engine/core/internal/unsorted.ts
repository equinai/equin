import {
  isUnsortedTagId,
  tagDescendants,
  tagPath,
  unsortedTagId,
  type NamedTagNode,
  type TagNode,
} from "./tree";

// "Unsorted": a derived tag, never stored. Under a tag that has sub-tags, it
// holds the items that carry the tag itself and none of its sub-tags; at the
// root (`null`), the items that carry no tag at all. An app turns it on by
// adding `unsortedTagIds` to each item's tags and `withUnsortedTags` to the
// tree's rows: counts, "incl. nested" filters and the picker then treat it as
// a tag like any other, and the picker offers no edit on it.

/** Its name, everywhere. "Other" would clash with a user's own catch-all tag. */
export const UNSORTED_TAG_NAME = "Unsorted";

/**
 * The Unsorted tags an item with these tags belongs to. `sorts` says whether
 * a tag files an item at all: one that does not (a status, an automatic tag)
 * neither has an Unsorted of its own nor takes the item out of the root's.
 */
export function unsortedTagIds<T extends TagNode>(
  itemTags: readonly string[],
  tags: readonly T[],
  sorts: (tag: T) => boolean,
): string[] {
  const filed: string[] = [];
  /** Every strict ancestor of a carried tag: that ancestor is sorted. */
  const narrowed = new Set<string>();
  for (const id of itemTags) {
    const path = tagPath(id, tags);
    const tag = path.at(-1);
    if (tag === undefined || !sorts(tag)) continue;
    filed.push(id);
    for (const ancestor of path.slice(0, -1)) narrowed.add(ancestor.id);
  }
  if (filed.length === 0) return [unsortedTagId(null)];
  return filed
    .filter((id) => !narrowed.has(id) && tagDescendants(id, tags).length > 0)
    .map((id) => unsortedTagId(id));
}

/**
 * The tree's rows plus one Unsorted row per id of `present`, last among its
 * siblings (`rankAfter` the last real one). `make` completes the row with
 * whatever the tree's own rows carry. An id whose parent is gone is dropped.
 */
export function withUnsortedTags<T extends NamedTagNode>(
  tags: readonly T[],
  present: Iterable<string>,
  make: (node: NamedTagNode) => T,
  rankAfter: (last: string | null) => string,
): readonly T[] {
  const ids = new Set(tags.map((t) => t.id));
  const parents = new Map<string, string | null>([[unsortedTagId(null), null]]);
  for (const id of ids) parents.set(unsortedTagId(id), id);
  const rows: T[] = [];
  for (const id of new Set(present)) {
    const parentId = parents.get(id);
    if (parentId === undefined) continue;
    const last = tags
      .filter((t) =>
        parentId === null
          ? t.parentId === null || !ids.has(t.parentId)
          : t.parentId === parentId,
      )
      .reduce<string | null>(
        (max, t) => (max === null || t.rank > max ? t.rank : max),
        null,
      );
    rows.push(
      make({
        id,
        parentId,
        name: UNSORTED_TAG_NAME,
        color: null,
        childColors: null,
        rank: rankAfter(last),
      }),
    );
  }
  return rows.length === 0 ? tags : [...tags, ...rows];
}

/**
 * A tag's name where its place in the tree is not shown (a filter chip, a
 * preset's name): an Unsorted tag says whose — "Unsorted Bar".
 */
export function standaloneTagName(
  tag: NamedTagNode,
  tags: readonly NamedTagNode[],
): string {
  if (!isUnsortedTagId(tag.id)) return tag.name;
  const parent = tags.find((t) => t.id === tag.parentId);
  return parent === undefined ? tag.name : `${tag.name} ${parent.name}`;
}
