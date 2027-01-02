import type { ReactNode } from "react";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";

// Local part `PhotoMasonry` (surface parts, kind "local-part").
//
// Why no shared part fits: photos at their own shapes flow down two columns
// (CSS multi-column). `Grid` cells share one height per row, and DataView's
// masonry view picks its columns, gap and corners from a zoom and draws rows
// only, where this wall is two columns at every width ending on a tile that
// is no record (task-1798846997-t1iuz6). A column flow has no row gap either,
// so each tile carries the space under it.

/**
 * Two columns of tiles at their own heights, a step in from the surface's
 * edge (placed in a `Part.Full`). `shown` false keeps it laid out but
 * invisible (its photos still loading); it fades in when it turns true.
 */
export function PhotoMasonry({
  shown,
  children,
}: {
  shown: boolean;
  children: ReactNode;
}): ReactNode {
  return (
    <div
      className={cn(
        "columns-2 gap-xs px-xs",
        shown ? "animate-in fade-in-0 duration-300" : "invisible",
      )}
    >
      {children}
    </div>
  );
}

/** One tile of the masonry: never split across the columns. */
export function MasonryTile({ children }: { children: ReactNode }): ReactNode {
  return <div className="break-inside-avoid pb-xs">{children}</div>;
}
