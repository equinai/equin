import { createElement } from "react";
import { copiesAsText } from "@plugins/primitives/plugins/dom/plugins/copy-source-text/web";
import { PluginErrorBoundary } from "@plugins/primitives/plugins/error-boundary/web";
import {
  useTokenFamilies,
  type TokenFamily,
} from "@plugins/primitives/plugins/text-editor/plugins/token-extension/web";

// One anchored pattern per family (by its registered object), compiled once.
const anchored = new WeakMap<TokenFamily, RegExp>();
function anchoredPattern(family: TokenFamily): RegExp {
  let re = anchored.get(family);
  if (!re) {
    const { pattern } = family.extension;
    re = new RegExp(`^(?:${pattern.source})$`, pattern.flags.replace("g", ""));
    anchored.set(family, re);
  }
  return re;
}

/**
 * One claimed token (see `token-claims.ts`), drawn by its family's read form.
 *
 * The element carries the family's id and the token's characters, not a
 * match: the renderer memoizes its whole tree, so the token is re-matched here
 * against the family's pattern, from the registry's current set. A family no longer registered,
 * a pattern that no longer matches the token whole, or a read that answers
 * `null` all draw the characters as they were written.
 *
 * An inline chip copies as its characters (`copiesAsText`), selected as one
 * unit. A block does not: it shows its text to be read, so that text selects
 * and copies like any other (the declaration would hide its highlight and copy
 * the whole token for a few words of it). A read that throws stays in
 * its own boundary instead of taking the message down.
 */
export function TokenElement(props: Record<string, unknown>) {
  const token = String(props["data-token"] ?? "");
  const familyId = props["data-family"];
  const block = props["data-layout"] === "block";
  const vstart = props["data-vstart"];
  const family = useTokenFamilies().find((f) => f.extension.id === familyId);
  if (!family || family.read.kind !== "token") return token;
  const match = anchoredPattern(family).exec(token);
  const drawn = match ? family.read.render(match, token) : null;
  if (drawn === null || drawn === undefined) return token;
  return createElement(
    block ? "div" : "span",
    {
      className: block ? "my-flow-block" : "contents",
      "data-family": familyId,
      "data-vstart": vstart,
      ...(block ? null : copiesAsText(token)),
    },
    <PluginErrorBoundary label={`token:${String(familyId)}`}>
      {drawn}
    </PluginErrorBoundary>,
  );
}
