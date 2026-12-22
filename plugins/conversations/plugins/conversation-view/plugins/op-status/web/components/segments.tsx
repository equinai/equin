import type { ComponentProps } from "react";
import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";
import type { Segment } from "../../core";
import "../internal/activity.css";

/** The share a counted segment is filled up to. */
const shareVar = defineScriptVar({ name: "--op-share", reach: "self" });

/** One segment of a progress mark. */
export function SegmentBar({ segment }: { segment: Segment }) {
  const { tone, share } = segment;
  return (
    <span
      className="op-segment"
      data-tone={tone}
      data-counted={share === null ? undefined : ""}
      style={share === null ? undefined : shareVar.style(`${share * 100}%`)}
    />
  );
}

/**
 * The progress mark: a segment per phase, or one for a run without phases. The
 * rest of its props are its element's, so a tooltip can be put on it.
 */
export function Segments({
  segments,
  ...rest
}: { segments: readonly Segment[] } & Omit<
  ComponentProps<"span">,
  "className" | "children"
>) {
  return (
    <span {...rest} className="op-segments">
      {segments.map((segment, i) => (
        // Positional: a mark's segments are its phases, in their fixed order.
        <SegmentBar key={i} segment={segment} />
      ))}
    </span>
  );
}
