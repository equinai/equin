import { useEffect, useState } from "react";
import type { PrintedScore } from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { Sheet } from "../../core";
import { SheetEngraver, type EngraveAnswer } from "./sheet-engraver";

export type SheetState =
  /** No sheet of this score yet. */
  | { kind: "engraving" }
  | { kind: "failed"; error: Error; retry: () => void }
  /**
   * `current` is false while the score is broken anew to another width: the
   * sheet stays up meanwhile, `sheet.width` saying which it was made for.
   */
  | { kind: "ready"; sheet: Sheet; current: boolean };

/**
 * `printed`, engraved in lines `width` sheet units wide, in a web worker.
 * `width` is `null` until it is known. A newer score or width replaces the one
 * being engraved, and a sheet is never shown for another score than its own.
 */
export function useSheet(
  printed: PrintedScore,
  width: number | null,
): SheetState {
  const [engraver] = useState(() => new SheetEngraver());
  const [last, setLast] = useState<{
    printed: PrintedScore;
    width: number;
    answer: EngraveAnswer;
  } | null>(null);

  const [attempt, setAttempt] = useState(0);

  useEffect(() => () => engraver.dispose(), [engraver]);
  useEffect(() => {
    if (width === null) return;
    engraver.engrave(printed, width, (answer) =>
      setLast({ printed, width, answer }),
    );
  }, [engraver, printed, width, attempt]);

  if (last === null || last.printed !== printed) return { kind: "engraving" };
  if (!last.answer.ok) {
    return {
      kind: "failed",
      error: last.answer.error,
      retry: () => {
        setLast(null);
        setAttempt((n) => n + 1);
      },
    };
  }
  return {
    kind: "ready",
    sheet: last.answer.sheet,
    current: last.width === width,
  };
}
