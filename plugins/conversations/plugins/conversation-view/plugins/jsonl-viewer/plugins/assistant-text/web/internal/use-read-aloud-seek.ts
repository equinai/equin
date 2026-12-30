import type { MouseEvent, RefObject } from "react";
import {
  caretAtPoint,
  clickSelectedText,
} from "@plugins/primitives/plugins/dom/plugins/dom-selection/web";
import { sentenceAtCaret } from "./paint-read-aloud";
import type { ReadAloudMark } from "./read-aloud";

/** Where a click keeps its own meaning: a link, a control, a chip, code. */
const OWN_CLICK =
  "a, button, input, textarea, select, summary, label, [role='button'], [role='link'], [contenteditable='true'], pre, table, [data-read-aloud-cut]";

/** The attribute a block being read wears while a click in it moves the voice. */
export const READ_ALOUD_SEEK_ATTR = "data-read-aloud-seek";

/**
 * A reply being read aloud (a mark with `seek`): a plain click on its words
 * moves the voice to the sentence clicked, earlier or later. A click keeps
 * its own meaning on a link, a control, a chip or code; a drag that selects
 * text, and a click with a modifier, move nothing.
 */
export function useReadAloudSeek(
  mark: ReadAloudMark | null,
  ref: RefObject<HTMLElement | null>,
): {
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  title?: string;
  [READ_ALOUD_SEEK_ATTR]?: "";
} {
  const seek = mark?.state === "reading" ? mark.seek : undefined;
  if (!seek) return {};
  return {
    [READ_ALOUD_SEEK_ATTR]: "",
    title: "Click a sentence to read from there",
    onClick: (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      if (!(e.target instanceof Element) || e.target.closest(OWN_CLICK)) return;
      // A drag that selected text is a selection, not a jump.
      if (clickSelectedText(e)) return;
      const el = ref.current;
      const caret = caretAtPoint(e.clientX, e.clientY);
      if (!el || !caret || !el.contains(caret.node)) return;
      const sentence = sentenceAtCaret(el, caret, seek.sentences);
      if (sentence === null) return;
      seek.to(sentence);
    },
  };
}
