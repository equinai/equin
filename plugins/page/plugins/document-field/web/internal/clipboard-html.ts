import {
  $getRoot,
  $isElementNode,
  $isRangeSelection,
  configExtension,
  type BaseSelection,
  type LexicalNode,
  type PointType,
} from "lexical";
import { GetClipboardDataExtension } from "@lexical/clipboard";
import {
  runsOf,
  splitRuns,
  type RichText,
  type SerializedBlock,
} from "@plugins/page/plugins/editor/core";
import {
  documentBlockHandle,
  forestToEmailHtml,
  runsToEmailHtml,
} from "../../core";
import {
  $blockOfNode,
  $forestOf,
  $ordinals,
  type BlockReader,
} from "./forest-lexical";
import { $offsetWithin } from "./lexical-offsets";
import {
  $codeText,
  $isDocCodeNode,
  $isDocLineNode,
  $isDocQuoteNode,
  type DocBlockNode,
} from "./nodes";
import { $blockOf } from "./rich-plugins";

/** The part of a block's text a selection covers. */
interface Span {
  from: number;
  to: number;
}

const sliceRuns = (runs: RichText, { from, to }: Span): RichText =>
  splitRuns(splitRuns(runs, to)[0], from)[1];

/** The block a point is in, and where in its text. */
function $placeOf(point: PointType) {
  const block = $blockOf(point.getNode());
  return block === null
    ? null
    : {
        block,
        offset: $isElementNode(block) ? $offsetWithin(block, point) : 0,
      };
}

/** The deepest quote holding all of `selection`, or the root. */
function $holderOf(selection: BaseSelection) {
  if (!$isRangeSelection(selection)) return $getRoot();
  const focus = selection.focus.getNode();
  let cur: LexicalNode | null = selection.anchor.getNode();
  for (; cur !== null; cur = cur.getParent())
    if ($isDocQuoteNode(cur) && (cur.is(focus) || cur.isParentOf(focus)))
      return cur;
  return $getRoot();
}

/**
 * The selected content as HTML another app reads: the document's own email
 * HTML (`forestToEmailHtml`), so a list is a real `<ol>` / `<ul>`, nested where
 * its lines are, and starts at the number its first copied item has here.
 *
 * - Part of one line is its text alone, no block around it.
 * - A line the selection only touches the edge of (its end, before the first
 *   selected character; its start, after the last) is not in it.
 *
 * `null` when nothing is left to write (a selected line end).
 */
export function $selectionHtml(selection: BaseSelection): string | null {
  const range = $isRangeSelection(selection)
    ? selection.isBackward()
      ? { start: selection.focus, end: selection.anchor }
      : { start: selection.anchor, end: selection.focus }
    : null;
  const start = range && $placeOf(range.start);
  const end = range && $placeOf(range.end);

  /** What is selected of a text block, or null for none of it. */
  const $spanOf = (block: DocBlockNode, size: number): Span | null => {
    const from = start?.block.is(block) ? start.offset : 0;
    const to = end?.block.is(block) ? end.offset : size;
    // An empty line is selected with the line end after it, so not as the last.
    const lastUntouched = to === 0 && !start?.block.is(block);
    return (size > 0 && from >= to) || (end?.block.is(block) && lastUntouched)
      ? null
      : { from, to };
  };

  if (
    start &&
    end &&
    start.block.is(end.block) &&
    $isElementNode(start.block)
  ) {
    const { block } = start;
    const span = { from: start.offset, to: end.offset };
    const runs = $isDocCodeNode(block)
      ? [{ text: $codeText(block).slice(span.from, span.to) }]
      : sliceRuns(runsOfBlock($blockOfNode(block)), span);
    // Several lines of code stay a code box: their indent is their meaning.
    if (!$isDocCodeNode(block) || !runs[0]!.text.includes("\n"))
      return runs.some((r) => r.text !== "")
        ? `<span style="white-space:pre-wrap">${runsToEmailHtml(runs)}</span>`
        : null;
  }

  const selected = new Set<string>();
  for (const node of selection.getNodes()) {
    const block = $blockOf(node);
    if (block) selected.add(block.getKey());
  }
  const ordinals = $ordinals();
  const numbers = new Map<SerializedBlock, number>();
  const $read: BlockReader = (node) => {
    if ($isDocQuoteNode(node)) {
      const quote = $blockOfNode(node, $read);
      return quote.children.length > 0 ? quote : null;
    }
    if (!selected.has(node.getKey())) return null;
    const block = $blockOfNode(node);
    if ($isDocLineNode(node)) {
      const span = $spanOf(node, node.getTextContentSize());
      if (span === null) return null;
      block.data = {
        ...(block.data as object),
        text: sliceRuns(runsOfBlock(block), span),
      };
    } else if ($isDocCodeNode(node)) {
      const code = $codeText(node);
      const span = $spanOf(node, code.length);
      if (span === null) return null;
      block.data = {
        ...(block.data as object),
        code: code.slice(span.from, span.to),
      };
    }
    if (documentBlockHandle(node.getBlockType()).ordinalMarker)
      numbers.set(block, ordinals.get(node.getKey())!);
    return block;
  };
  const forest = $forestOf($holderOf(selection).getChildren(), $read);
  return forest.length === 0 ? null : forestToEmailHtml(forest, numbers);
}

const runsOfBlock = (block: SerializedBlock): RichText =>
  runsOf((block.data as { text?: unknown }).text);

/** Writes {@link $selectionHtml} as the `text/html` of every copy, cut and drag out of the editor. */
export const DocumentClipboardExtension = configExtension(
  GetClipboardDataExtension,
  {
    $exportMimeType: {
      "text/html": [(selection) => selection && $selectionHtml(selection)],
    },
  },
);
