import type { PrintedScore } from "@plugins/apps/plugins/sonata/plugins/score/core";

/** Px the head takes: fixed, so that the pages are known before it is drawn. */
const HEIGHT = 60;
/** A paper narrower than this writes the composer under the title. */
const NARROW = 560;

/** How tall the head of `printed` is: nothing when it has no name to write. */
export function headHeight(
  printed: Pick<PrintedScore, "title" | "composer">,
): number {
  return printed.title === null && printed.composer === null ? 0 : HEIGHT;
}

/** The title and the composer, over the first line. */
export function SheetHead({
  printed,
  width,
}: {
  printed: PrintedScore;
  width: number;
}) {
  const height = headHeight(printed);
  if (height === 0) return null;
  return (
    <div
      className="sonata-sheet-head"
      data-narrow={width < NARROW ? "" : undefined}
      style={{ height }}
    >
      {printed.title !== null && (
        <div className="sonata-sheet-title">{printed.title}</div>
      )}
      {printed.composer !== null && (
        <div className="sonata-sheet-composer">{printed.composer}</div>
      )}
    </div>
  );
}
