import type { ComponentType, ReactNode } from "react";
import { defineRenderSlot } from "@plugins/primitives/plugins/slot-render/web";
import type { SheetLayout } from "../shared/config";
import type { SheetLine } from "./sheet-line";
import type { SheetPointer, SheetReading } from "./sheet-reading";

/** What an aid's layer is drawn for: one line of the sheet. */
export interface SheetLayerProps {
  line: SheetLine;
}

/** When an aid helps: its heading in the Sheet display section. */
export type SheetAidGroup = "playing" | "reading" | "hover";

/**
 * A learning aid: a switch in the Sheet display section, and what it does to
 * the sheet while it is on. The sheet and the section name none: they read
 * these fields. A layer that follows the playhead reads `useLineMoment(line)`.
 */
export interface SheetAidContribution {
  id: string;
  /** The switch's name, or one per layout. */
  label: string | Readonly<Record<SheetLayout, string>>;
  group: SheetAidGroup;
  /**
   * SVG content of a 42 by 32 box, drawn in `currentColor` on white paper: the
   * small picture beside the name.
   */
  picture: ReactNode;
  /** The switch before the user sets it. */
  defaultOn: boolean;
  /** Why it helps, behind an (i) beside its name. */
  about?: string;
  /**
   * Another aid, by its id, that this one is nothing without: switching this on
   * brings it, switching it off takes this along.
   */
  needs?: string;
  /** Settings of the aid's own, shown under its switch while it is on. */
  controls?: ComponentType;

  /** Drawn inside the line's SVG, in sheet units, behind the ink. */
  under?: ComponentType<SheetLayerProps>;
  /** The same, in front of the ink. */
  over?: ComponentType<SheetLayerProps>;
  /**
   * Drawn in a strip `height` px tall under the line, as wide as the paper. The
   * strip of an aid that `needs` another stands above that one's.
   */
  below?: { height: number; component: ComponentType<SheetLayerProps> };
  /**
   * What the place pointed at says, `null` when nothing: the first aid that
   * answers, in order, is shown (`SheetReading.beside` hears the next). Pure,
   * and asked on every move of the pointer.
   * An element of a layer marked `data-takes-pointer` keeps the pointer to
   * itself: over it no aid is asked. A click there still seeks.
   */
  read?: (at: SheetPointer) => SheetReading | null;
  /** Needs room before the lines (`SheetLine.gutter`), on a narrow sheet too. */
  wideGutter?: true;
  /** The notes sounding take the colour of their track. */
  lightsNotes?: true;
  /** The sheet stays on the line being played. */
  follows?: true;
}

/** What the sheet music opens to other plugins. */
export const SonataSheet = {
  Aid: defineRenderSlot<SheetAidContribution>({
    docLabel: (a) => (typeof a.label === "string" ? a.label : a.label.scroll),
    layout: "items",
  }),
};
