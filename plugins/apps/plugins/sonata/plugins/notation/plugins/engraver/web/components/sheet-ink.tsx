import type { ReactNode } from "react";
import type { Sheet, SheetSystem } from "../../core";
import { declareScoreFonts } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";
import "./sheet-ink.css";

/**
 * The shapes every system of a sheet draws its music signs with. Mount it once
 * beside the systems, for as long as one of them is shown.
 */
export function SheetGlyphs({ sheet }: { sheet: Sheet }) {
  return (
    <svg width={0} height={0} aria-hidden>
      <defs dangerouslySetInnerHTML={{ __html: sheet.glyphs }} />
    </svg>
  );
}

/**
 * One line of music, in the text colour, `scale` px to a sheet unit, with
 * `gutter` units of room before it (its x runs from -gutter). `under`
 * and `over` draw in the same sheet units, behind and in front of the ink.
 */
export function SheetInk({
  system,
  scale,
  gutter = 0,
  under,
  over,
}: {
  system: SheetSystem;
  scale: number;
  gutter?: number;
  under?: ReactNode;
  over?: ReactNode;
}) {
  declareScoreFonts();
  return (
    <svg
      className="sonata-sheet-ink"
      width={(gutter + system.width) * scale}
      height={system.height * scale}
      viewBox={`${-gutter} ${system.top} ${gutter + system.width} ${system.height}`}
    >
      {under}
      <g
        className="engraved"
        dangerouslySetInnerHTML={{ __html: system.markup }}
      />
      {over}
    </svg>
  );
}
