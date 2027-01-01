import { useEffect, useState } from "react";
import type { PrintedScore } from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { Sheet } from "../../core";
import {
  SheetEngraver,
  type EngraveAnswer,
  type SheetRequest,
} from "./sheet-engraver";

export type SheetState<R extends SheetRequest = SheetRequest> =
  /** No sheet of this score yet. */
  | { kind: "engraving" }
  | { kind: "failed"; error: Error; retry: () => void }
  /**
   * `request` is the one `sheet` was made for. `current` is false while a newer
   * one is being engraved: the sheet stays up meanwhile.
   */
  | { kind: "ready"; sheet: Sheet; request: R; current: boolean };

/**
 * `printed`, engraved as `request` says, in a web worker. `request` is compared
 * by identity; what else the caller puts in it comes back with its sheet. While
 * it is `null` nothing is asked for and no sheet is kept. A newer score or request replaces the one being
 * engraved, and a sheet is never shown for another score than its own.
 */
export function useSheet<R extends SheetRequest>(
  printed: PrintedScore,
  request: R | null,
): SheetState<R> {
  const [engraver] = useState(() => new SheetEngraver());
  const [last, setLast] = useState<{
    printed: PrintedScore;
    request: R;
    answer: EngraveAnswer;
  } | null>(null);

  const [attempt, setAttempt] = useState(0);

  useEffect(() => () => engraver.dispose(), [engraver]);
  useEffect(() => {
    if (request === null) return;
    let wanted = true;
    engraver.engrave(printed, request, (answer) => {
      if (wanted) setLast({ printed, request, answer });
    });
    return () => {
      wanted = false;
    };
  }, [engraver, printed, request, attempt]);
  // The next sheet may leave out what this one shows.
  if (request === null && last !== null) setLast(null);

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
    request: last.request,
    current: last.request === request,
  };
}
