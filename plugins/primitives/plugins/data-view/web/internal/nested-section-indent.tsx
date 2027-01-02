import type { ReactNode } from "react";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Placed } from "@plugins/primitives/plugins/css/plugins/coords/web";
import { PART_OWED_START } from "@plugins/primitives/plugins/css/plugins/surface-parts/web";

/** Where a `part-at-text` band's content starts (its start-side inset): what
 *  is still owed here, in the surface parts' edge protocol. */
const TEXT_START = PART_OWED_START;

export interface NestedSectionIndentProps {
  /** The section's nesting depth (`DataViewSection.nesting.depth`); 0 renders
   *  `children` untouched. */
  depth: number;
  /**
   * Draw a hairline per ancestor level, each under the chevron of the header
   * that level belongs to — so a parent's run of child headers and rows hangs
   * off one continuous rule, as a tree's indent guides do. The guides assume
   * the wrapper sits OUTSIDE the box that pays the inset (they start at what
   * is still owed, which is 0 inside a band that paid); a caller nested
   * inside such a band passes `false`.
   * Default `true`.
   */
  guides?: boolean;
  children: ReactNode;
}

/**
 * The indent of one nested group-by section's header or body: `depth` steps of
 * the tree indent (`--tree-indent`), the same step a tree row nests by, ahead of
 * whatever owed inset the band inside pays. Header and body of a section take
 * the same depth, so a section's rows sit under its own header's label edge
 * and its child sections one step further in.
 *
 * The guides reuse the tree's tokens (`--tree-guide`, `--tree-guide-x`): nested
 * sections ARE a tree, so a theme that softens a tree's guides softens these.
 * Decorative, in the indent padding: they take no click and move no content.
 */
export function NestedSectionIndent({
  depth,
  guides = true,
  children,
}: NestedSectionIndentProps): ReactNode {
  if (depth <= 0) return children;
  return (
    <Stack
      gap="none"
      className="relative"
      data-section-depth={depth}
      style={{ paddingInlineStart: `calc(${depth} * var(--tree-indent))` }}
    >
      {guides && (
        <Placed
          as="span"
          aria-hidden
          decorative
          data-section-guides={depth}
          x={{
            start: TEXT_START,
            size: `calc(${depth} * var(--tree-indent))`,
          }}
          y="fill"
          style={{
            backgroundImage:
              "linear-gradient(to right, transparent calc(var(--tree-guide-x) - 0.5px), var(--tree-guide) 0, var(--tree-guide) calc(var(--tree-guide-x) + 0.5px), transparent 0)",
            backgroundSize: "var(--tree-indent) 100%",
            backgroundRepeat: "repeat-x",
          }}
        />
      )}
      {children}
    </Stack>
  );
}
