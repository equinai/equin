import { useMemo } from "react";
import type { SheetLine } from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { usePitchGeometry } from "@plugins/apps/plugins/sonata/plugins/pitch-layout/web";
import type { PitchPlane } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { useConfig } from "@plugins/config_v2/web";
import { sheetKeyboardConfig } from "../../shared/config";
import { allKeys, pieceRange } from "./keys";

/** Px kept free beside the keys: the lines' own margin. */
const MARGIN = 44;

/**
 * Where the keys under the sheet are, in the keyboard layout the player uses
 * (piano or Jankó), and how wide they are drawn.
 */
export function useSheetPlane({ sheet, paperWidth }: SheetLine): {
  plane: PitchPlane;
  width: number;
} {
  const { range } = useConfig(sheetKeyboardConfig);
  const { low, high } = useMemo(
    () =>
      range === "all"
        ? allKeys()
        : pieceRange(sheet.content.notes.map((n) => n.midi)),
    [range, sheet],
  );
  return { plane: usePitchGeometry(low, high), width: paperWidth - 2 * MARGIN };
}
