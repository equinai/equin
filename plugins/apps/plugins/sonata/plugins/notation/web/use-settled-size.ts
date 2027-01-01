import { useEffect, useState } from "react";

interface Size {
  width: number;
  height: number;
}

/** A stage resized this recently is still being resized. */
const SETTLE_MS = 120;

/**
 * `size` once it has stopped moving, so that dragging a window edge engraves
 * one sheet and not one per frame. The first one is taken at once; `null`
 * until the stage has a size.
 */
export function useSettledSize(size: Size): Size | null {
  const { width, height } = size;
  const [settled, setSettled] = useState<Size | null>(null);
  const known = width > 0 && height > 0;
  if (settled === null && known) setSettled({ width, height });
  useEffect(() => {
    if (!known) return;
    const timer = setTimeout(
      () =>
        setSettled((was) =>
          was?.width === width && was.height === height
            ? was
            : { width, height },
        ),
      SETTLE_MS,
    );
    return () => clearTimeout(timer);
  }, [known, width, height]);
  return settled;
}
