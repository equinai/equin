import { describe, it, expect } from "bun:test";
import { $getSelection, $isRangeSelection, createEditor } from "lexical";
import { tokenExtension } from "@plugins/primitives/plugins/text-editor/plugins/token-extension/core";
import { defineInlineTokenNode } from "@plugins/primitives/plugins/text-editor/plugins/token-extension/plugins/node/core";
import {
  $insertMarkdownSnippet,
  $replaceWithMarkdown,
  $selectMarkdownRange,
  $serializeRootToMarkdown,
} from "./markdown";

const idNode = defineInlineTokenNode<{ raw: string }>({
  type: "insert-quote-test-id",
  fields: ["raw"],
  token: ({ raw }) => raw,
  fieldsOf: (m) => ({ raw: m[0] }),
  textContent: "token",
});
const EXTS = [
  tokenExtension({ id: "id", pattern: /\bid-\d+\b/, node: idNode }),
];

/**
 * The draft after inserting `snippet` into `draft`, whose `|` is the caret (two
 * of them: a selection; none: the editor was never focused). The result marks
 * the caret with `|` too.
 */
function insert(draft: string, snippet: string): string {
  const editor = createEditor({
    nodes: [idNode.Node],
    onError: (e) => {
      throw e;
    },
  });
  const [before, ...rest] = draft.split("|");
  let out = "";
  editor.update(
    () => {
      if (rest.length > 0) {
        $replaceWithMarkdown(draft.replaceAll("|", ""), EXTS);
        const start = before!.length;
        const end = rest.length === 2 ? start + rest[0]!.length : start;
        $selectMarkdownRange(start, end, EXTS);
      } else {
        $replaceWithMarkdown(draft, EXTS);
      }
      $insertMarkdownSnippet(snippet, EXTS);
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) throw new Error("no caret");
      selection.insertText("|");
      out = $serializeRootToMarkdown(EXTS);
    },
    { discrete: true },
  );
  return out;
}

const QUOTE = "> one\n> two\n\n";

describe("inserting a quote", () => {
  it("starts it on its own line after text", () => {
    expect(insert("Fix this:|", QUOTE)).toBe("Fix this:\n> one\n> two\n\n|");
  });

  it("starts it on its own line after a chip", () => {
    expect(insert("see id-42|", QUOTE)).toBe("see id-42\n> one\n> two\n\n|");
  });

  it("adds no line when the caret's line is empty", () => {
    expect(insert("|", QUOTE)).toBe("> one\n> two\n\n|");
    expect(insert("Fix this:\n|", QUOTE)).toBe("Fix this:\n> one\n> two\n\n|");
    expect(insert("Fix this:\n\n|", QUOTE)).toBe(
      "Fix this:\n\n> one\n> two\n\n|",
    );
  });

  it("adds no line at the start of a line of text", () => {
    expect(insert("a\n|b", QUOTE)).toBe("a\n> one\n> two\n\n|b");
  });

  it("leaves the text after the caret out of the quote", () => {
    expect(insert("Fix |this", QUOTE)).toBe("Fix \n> one\n> two\n\n|this");
    // A quote runs on through the lines under it until a blank one.
    expect(insert("Fix |this", "> one")).toBe("Fix \n> one\n\n|this");
    expect(insert("Fix |this", "> one\n")).toBe("Fix \n> one\n\n|this");
    expect(insert("Fix|\nthis", "> one")).toBe("Fix\n> one\n|\nthis");
    expect(insert("Fix|\n\nthis", "> one")).toBe("Fix\n> one|\n\nthis");
  });

  it("replaces a selection, on its own line", () => {
    expect(insert("Fix |this| now", QUOTE)).toBe("Fix \n> one\n> two\n\n| now");
  });

  it("keeps the answer that follows a quote", () => {
    expect(insert("Fix this:|", "> one\n\nGo")).toBe("Fix this:\n> one\n\nGo|");
  });
});

describe("inserting anything else", () => {
  it("lands at the caret, in the line", () => {
    expect(insert("a |c", "b ")).toBe("a b |c");
    expect(insert("a |", "1 > b")).toBe("a 1 > b|");
  });
});
