import {
  $getEditor,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $setSelection,
  configExtension,
  type BaseSelection,
  type PointType,
  type RangeSelection,
} from "lexical";
import {
  $insertGeneratedNodes,
  ClipboardImportExtension,
  type ImportMimeTypeFunction,
} from "@lexical/clipboard";
import {
  runsOf,
  type SerializedBlock,
} from "@plugins/page/plugins/editor/core";
import { isValidLinkUrl } from "@plugins/page/plugins/editor/web";
import {
  emailHtmlToForest,
  forestToEmailText,
  isDocumentBlockType,
  plainTextForest,
  type DocumentDialect,
} from "../../core";
import { $appendForest } from "./forest-lexical";
import { $offsetWithin } from "./lexical-offsets";
import {
  $createDocLineNode,
  $createDocQuoteNode,
  $isDocBlockNode,
  $isDocCodeNode,
  $isDocLineNode,
  type DocBlockNode,
  type DocLineNode,
} from "./nodes";
import { $blockOf } from "./rich-plugins";

/** `forest` in the blocks `dialect` holds: any other kind of block is its text. */
function fitForest(
  forest: SerializedBlock[],
  dialect: DocumentDialect,
): SerializedBlock[] {
  return forest.flatMap((block) => {
    const children = fitForest(block.children, dialect);
    if (isDocumentBlockType(block.type) && dialect.blocks.includes(block.type))
      return [{ ...block, children }];
    const { text, code } = block.data as { text?: unknown; code?: unknown };
    if (typeof code === "string") return plainTextForest(code);
    // A quote is its blocks, a rule nothing.
    if (text === undefined) return children;
    return [{ ...block, type: "text", data: { text: runsOf(text) }, children }];
  });
}

/** `forest` as block nodes in no document yet, `depth` deep. */
function $detachedNodes(
  forest: SerializedBlock[],
  depth: number,
): DocBlockNode[] {
  const holder = $createDocQuoteNode();
  $appendForest(holder, forest, depth);
  return holder.getChildren().filter($isDocBlockNode);
}

const $isParagraph = (node: DocBlockNode | undefined): node is DocLineNode =>
  $isDocLineNode(node) && node.getBlockType() === "text";

/** The line the caret is in — a new one when it is between blocks. */
function $lineAt(selection: RangeSelection): DocLineNode {
  const at = selection.anchor.getNode();
  const block = $blockOf(at);
  if ($isDocLineNode(block)) return block;
  if (!$isElementNode(at))
    throw new Error(`document-field: a paste into a "${at.getType()}" node`);
  const line = $createDocLineNode();
  at.splice(selection.anchor.offset, 0, [line]);
  line.select(0, 0);
  return line;
}

/**
 * Inserts blocks at the caret, as Pages splices a paste into a page: the text
 * before the caret keeps its line and takes in a leading paragraph, the text
 * after it follows a trailing one; every other block stays a whole line of its
 * own, as deep as the caret's.
 */
function $insertBlocks(
  forest: SerializedBlock[],
  selection: RangeSelection,
): void {
  const line = $lineAt(selection);
  const caret = $offsetWithin(line, selection.anchor);
  const size = line.getTextContentSize();
  const nodes = $detachedNodes(forest, line.getIndent());

  // The line's text after the caret: the line itself when that is all of it.
  let tail: DocLineNode | null = null;
  if (size > 0 && caret === 0) tail = line;
  else if (caret < size) {
    const split = selection.insertParagraph();
    if (!$isDocLineNode(split))
      throw new Error("document-field: a line did not split into two lines");
    tail = split;
  }

  const [head] = nodes;
  if (tail !== line && $isParagraph(head)) {
    line.append(...head.getChildren());
    nodes.shift();
  }
  let before: DocBlockNode | null = line;
  if (tail === line) for (const node of nodes) line.insertBefore(node);
  else
    for (const node of nodes) {
      before.insertAfter(node);
      before = node;
    }
  const last = nodes.at(-1);

  if (tail !== null && $isParagraph(last)) {
    tail.setIndent(last.getIndent());
    const first = tail.getFirstChildOrThrow();
    for (const child of last.getChildren()) first.insertBefore(child);
    last.remove();
    const joined = first.getPreviousSibling();
    if (joined === null) tail.selectStart();
    else joined.selectEnd();
  } else if (last === undefined) line.selectEnd();
  else if ($isElementNode(last)) last.selectEnd();
  else if (tail !== null) tail.selectStart();
  else {
    // No caret goes in a rule: it goes on a line after it.
    const after = $createDocLineNode();
    after.setIndent(last.getIndent());
    last.insertAfter(after);
    after.select(0, 0);
  }
  // An empty line gives its place to the blocks.
  if (tail !== line && line.isEmpty() && last !== undefined) line.remove();
}

/** The caret `selection` leaves once its content is out: on a line of its own, where that was whole blocks (a rule). */
function $caretOf(selection: BaseSelection): RangeSelection {
  if (selection !== $getSelection()) $setSelection(selection);
  if ($isRangeSelection(selection)) {
    if (!selection.isCollapsed()) selection.removeText();
  } else {
    const blocks = selection.getNodes().filter($isDocBlockNode);
    if (blocks[0]) {
      const line = $createDocLineNode();
      line.setIndent(blocks[0].getIndent());
      blocks[0].insertBefore(line);
      for (const block of blocks) block.remove();
      line.select(0, 0);
    }
  }
  const caret = $getSelection();
  if (!$isRangeSelection(caret))
    throw new Error("document-field: no caret left to paste at");
  return caret;
}

const $inCode = (point: PointType) => $isDocCodeNode($blockOf(point.getNode()));

/** One paragraph and nothing else: a paste inside a line, with no line of its own. */
const isInline = (forest: SerializedBlock[]) =>
  forest.length === 1 &&
  forest[0]!.type === "text" &&
  forest[0]!.children.length === 0;

/**
 * Pasted HTML (and HTML dropped from another app), read by the reader of
 * received mail (`emailHtmlToForest`): the string is never made into DOM, and
 * only the blocks, marks, colour tokens and web or mail links of a document
 * come out of it, so nothing in it runs or loads.
 */
const $pasteHtml =
  (dialect: DocumentDialect): ImportMimeTypeFunction =>
  (html, selection, _next, dataTransfer) => {
    const forest = fitForest(emailHtmlToForest(html), dialect);
    // Nothing a document holds (an image alone): the plain text, if any.
    if (forest.length === 0) return false;
    // Asked of the caret left, not of the selection: one that starts in a code
    // box and ends out of it leaves it in the box.
    const caret = $caretOf(selection);
    if ($inCode(caret.anchor)) {
      caret.insertRawText(
        dataTransfer.getData("text/plain") || forestToEmailText(forest),
      );
      return true;
    }
    if (isInline(forest))
      $insertGeneratedNodes(
        $getEditor(),
        $detachedNodes(forest, 0).flatMap((node) =>
          $isElementNode(node) ? node.getChildren() : [],
        ),
        caret,
      );
    else $insertBlocks(forest, caret);
    return true;
  };

/** What each node of a copy of this field may hold: blocks, or a line's content. */
const HOLDS: Record<string, "blocks" | "inline" | "nothing"> = {
  "doc-quote": "blocks",
  "doc-line": "inline",
  "doc-code": "inline",
  "doc-rule": "nothing",
  link: "inline",
  text: "nothing",
  tab: "nothing",
  linebreak: "nothing",
};
const MAX_COPY_DEPTH = 64;

/** Whether `nodes` is what a copy of this field writes, `depth` deep. */
function isFieldCopy(nodes: unknown, depth = 0): boolean {
  if (!Array.isArray(nodes) || depth > MAX_COPY_DEPTH) return false;
  return nodes.every((node: unknown) => {
    if (typeof node !== "object" || node === null || "$slots" in node)
      return false;
    const { type, children, url } = node as Record<string, unknown>;
    if (typeof type !== "string" || !Object.hasOwn(HOLDS, type)) return false;
    if (type === "link" && !(typeof url === "string" && isValidLinkUrl(url)))
      return false;
    if (children === undefined) return true;
    if (HOLDS[type] === "nothing" || !isFieldCopy(children, depth + 1))
      return false;
    return (
      HOLDS[type] === "blocks" ||
      (children as { type: string }[]).every((c) => !c.type.startsWith("doc-"))
    );
  });
}

/**
 * Lexical's own flavour, only as this field writes it: any page can put it on
 * the clipboard, and Lexical makes whatever nodes it names (a root in a line
 * hangs the editor). Anything else is read from the other flavours.
 */
const $pasteCopy: ImportMimeTypeFunction = (json, _selection, $next) => {
  let payload: unknown;
  try {
    payload = JSON.parse(json);
  } catch (err) {
    if (err instanceof SyntaxError) return false;
    throw err;
  }
  const nodes =
    typeof payload === "object" && payload !== null && "nodes" in payload
      ? payload.nodes
      : null;
  return isFieldCopy(nodes) && $next();
};

/** Plain text into a code box is its lines of code; elsewhere Lexical's own paste. */
const $pasteText: ImportMimeTypeFunction = (text, selection, $next) => {
  const caret = $caretOf(selection);
  if (!$inCode(caret.anchor)) return $next(text, caret);
  caret.insertRawText(text);
  return true;
};

/**
 * How a paste (or a drop) is read into the Rich face: Lexical's own flavour
 * first (a copy of this field), then HTML through {@link $pasteHtml}, then
 * plain text.
 */
export const documentPasteExtension = (dialect: DocumentDialect) =>
  configExtension(ClipboardImportExtension, {
    $importMimeType: {
      "application/x-lexical-editor": [$pasteCopy],
      "text/html": [$pasteHtml(dialect)],
      "text/plain": [$pasteText],
    },
  });
