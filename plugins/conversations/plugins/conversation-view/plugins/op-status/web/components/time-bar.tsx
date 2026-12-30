import type { ComponentProps } from "react";
import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";
import type { BarPiece, TimeTone } from "../../core";
import "../internal/activity.css";

const lengthVar = defineScriptVar({ name: "--op-length", reach: "self" });
const weightVar = defineScriptVar({ name: "--op-weight", reach: "self" });

/** A mark in a tone, for a step of a tooltip. */
export const ToneMark = ({ tone }: { tone: TimeTone }) => (
  <span className="op-piece" data-tone={tone} />
);

/**
 * Time as length: each stretch as long as it took, `share` (0–1) of the track
 * for all of them. The rest of its props are the track's, which is a line tall
 * so a tooltip on it is easy to reach.
 */
export function TimeBar({
  pieces,
  share,
  ...rest
}: { pieces: readonly BarPiece[]; share: number } & Omit<
  ComponentProps<"span">,
  "className" | "children"
>) {
  return (
    <span {...rest} className="op-track">
      <span className="op-bar" style={lengthVar.style(`${share * 100}%`)}>
        {pieces.map(({ tone, ms }, i) => (
          // Positional: the stretches are in the order they happened.
          <span
            key={i}
            className="op-piece"
            data-tone={tone}
            style={weightVar.style(ms)}
          />
        ))}
      </span>
    </span>
  );
}
