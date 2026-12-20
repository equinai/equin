/** A filter tree with every node's `id` removed; anything else as it is.
 *  A node's id is minted whenever a rule or group is (re)built, so two trees
 *  that differ only by ids are the same filter. */
export function withoutNodeIds(node: unknown): unknown {
  if (node === null || typeof node !== "object" || Array.isArray(node)) {
    return node;
  }
  const { kind } = node as { kind?: unknown };
  if (kind !== "rule" && kind !== "group") return node;
  const copy: Record<string, unknown> = { ...(node as object) };
  delete copy.id;
  if (Array.isArray(copy.children)) {
    copy.children = copy.children.map(withoutNodeIds);
  }
  return copy;
}
