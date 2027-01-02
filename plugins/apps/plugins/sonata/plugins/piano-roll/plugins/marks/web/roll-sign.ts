import type { ReactNode } from "react";
import type { MarkInk } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import type { Explanation } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import type { Projection } from "@plugins/apps/plugins/sonata/plugins/score/core";

/**
 * Where a sign is laid: the roll's content, in px. y is 0 at beat 0 and falls
 * below 0 as the song goes on, so nothing here moves with playback.
 */
export interface RollSpace {
  /** The notes' width. */
  readonly width: number;
  /** A key's width, white key to white key. */
  readonly keyWidth: number;
  readonly beatToY: (beat: number) => number;
  /** A pitch's middle, `null` off the keyboard. */
  readonly pitchToX: (pitch: number) => number | null;
  /** A note's bar: it is struck at its foot, `y + h`. */
  readonly noteToRect: NonNullable<Projection["noteToRect"]>;
  /** The loudness column, `null` on a lane too narrow to spare one. */
  readonly column: { readonly x: number; readonly width: number } | null;
  /** The look's ink, and the ground it is on. */
  readonly ink: string;
  readonly ground: string;
}

/** A sign, laid: its drawing and where that is, said once for both. */
export interface LaidSign extends MarkInk {
  /** SVG, in the space's px. */
  readonly drawing: ReactNode;
  /** What hovering it says, `null` for words nobody explains. */
  readonly says: Explanation | null;
}

export type RollLayer = "under" | "column" | "over";

/** One sign on the roll, from beat to beat of the axis drawn. */
export interface RollSign {
  /** Its own among those of its mark. */
  readonly id: string;
  readonly from: number;
  readonly to: number;
  /**
   * Behind the notes, over them, or in the loudness column: also over them, and
   * faded out above what stands at the column's foot.
   */
  readonly layer: RollLayer;
  /**
   * Lay it: `null` when it has no place here (a note off the keyboard, no
   * loudness column). Called only while the sign is near the screen.
   */
  readonly lay: (space: RollSpace) => LaidSign | null;
}
