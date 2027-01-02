import type { ComponentType, ReactNode } from "react";
import type {
  AxisScore,
  Note,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { defineRenderSlot } from "@plugins/primitives/plugins/slot-render/web";
import type { RollSign, RollSpace } from "./roll-sign";

/** The look's ink and ground, for what stands on the roll. */
export type RollCornerProps = Pick<RollSpace, "ink" | "ground">;

/** What a mark is for: its heading in the Piano roll display section. */
export type RollMarkGroup = "playing" | "reading" | "hover";

/**
 * A mark of the sheet on the piano roll: a switch in the Piano roll display
 * section, and what it puts on the roll while it is on. The roll and the section
 * name none: they read these fields.
 */
export interface RollMarkContribution {
  id: string;
  label: string;
  group: RollMarkGroup;
  /** SVG content of a 42 by 32 box, in `currentColor` on the roll's night. */
  picture: ReactNode;
  /** The switch before the user sets it. */
  defaultOn: boolean;
  /** Why it helps, behind an (i) beside its name. */
  about?: string;
  /**
   * Whether the song has any: when not, the switch says so. Asked of the whole
   * song, hidden tracks included. Left out, it is there when any other mark is.
   */
  inSong?: (score: Score) => boolean;

  /**
   * Its signs in a score: the axis the roll draws, loop copies included, without
   * the hidden tracks' notes (its annotations are all there: a dynamic between the
   * staves is for both hands). Pure; asked once per score, not as it plays. `axis` is
   * the same with every track, for what has to know where a loop was cut.
   */
  signs?: (
    score: Score,
    axis: Pick<AxisScore, "score" | "timeline">,
  ) => readonly RollSign[];
  /** The notes it draws in the second colour of their track, as on the keyboard. */
  secondColor?: (note: Note) => boolean;
  /** What it keeps standing in the roll's corner. Its signs are `StandingSign`s. */
  corner?: ComponentType<RollCornerProps>;
  /**
   * What it keeps standing at the foot of the loudness column, beside the
   * keyboard, on a lane wide enough to have one. A `StandingSign` too.
   */
  foot?: ComponentType<RollCornerProps>;
  /** Pointing at a sign says its name and what to do. */
  explains?: true;
}

/** What the piano roll opens to the marks of the sheet. */
export const SonataRoll = {
  Mark: defineRenderSlot<RollMarkContribution>({
    docLabel: (m) => m.label,
    layout: "items",
  }),
};
