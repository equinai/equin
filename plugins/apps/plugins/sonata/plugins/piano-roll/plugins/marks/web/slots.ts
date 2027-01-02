import type { ComponentType, ReactNode } from "react";
import type { Score } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { defineRenderSlot } from "@plugins/primitives/plugins/slot-render/web";
import type { RollSign, RollSpace } from "./roll-sign";

/** The look's ink and ground, for what stands in the roll's corner. */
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
   * the hidden tracks. Pure; asked once per score, not as it plays.
   */
  signs?: (score: Score) => readonly RollSign[];
  /** What it keeps standing in the roll's corner. Its signs are `StandingSign`s. */
  corner?: ComponentType<RollCornerProps>;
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
