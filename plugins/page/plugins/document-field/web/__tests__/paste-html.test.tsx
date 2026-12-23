/**
 * HTML pasted into the Rich face, through the field's own PASTE command (jsdom):
 * the document it becomes, where it lands around the caret, and one undo.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import {
  $createNodeSelection,
  $getSelection,
  $setSelection,
  PASTE_COMMAND,
  UNDO_COMMAND,
  type LexicalEditor,
} from "lexical";
import {
  DOCUMENT_BLOCK_TYPES,
  serializeDocument,
  type DocumentBlockType,
} from "../../core";
import {
  GOOGLE_DOCS_HTML,
  GOOGLE_DOCS_TEXT,
  WEB_PAGE_HTML,
  WEB_PAGE_TEXT,
  WORD_HTML,
  WORD_TEXT,
} from "../../core/clipboard-samples";
import { DocumentField } from "../components/document-field";
import { $leafBlocks, $rootForest } from "../internal/forest-lexical";
import { $isDocRuleNode } from "../internal/nodes";
import { $pointWithin, $selectPoints } from "../internal/lexical-offsets";

afterEach(cleanup);
beforeAll(() => {
  // jsdom has neither; Lexical's paste asks whether its event is one.
  vi.stubGlobal("ClipboardEvent", class ClipboardEvent extends Event {});
  vi.stubGlobal("DragEvent", class DragEvent extends Event {});
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function mount(
  initial: string,
  blocks: readonly DocumentBlockType[] = DOCUMENT_BLOCK_TYPES,
) {
  const dialect = {
    blocks,
    blankLines: "every-empty-block",
    emptyBlocks: "blank-line",
    softBreaks: "newline",
  } as const;
  const { container } = render(
    <DocumentField
      initial={initial}
      onChange={() => {}}
      mode="rich"
      dialect={dialect}
      ariaLabel="Message"
    />,
  );
  const editor = (
    container.querySelector("[contenteditable]") as unknown as {
      __lexicalEditor: LexicalEditor;
    }
  ).__lexicalEditor;
  const text = () =>
    editor
      .getEditorState()
      .read(() => serializeDocument($rootForest(), dialect));
  type At = [block: number, offset: number];
  const paste = async (
    data: string | Record<string, string>,
    from: At | "rule" = [0, 0],
    to: At | "rule" = from,
  ) => {
    const flavours = typeof data === "string" ? { "text/html": data } : data;
    await act(async () => {
      editor.update(
        () => {
          const at = ([block, offset]: At) => {
            const node = $leafBlocks()[block]!;
            if (!("getChildren" in node)) throw new Error("not a text block");
            return $pointWithin(node, offset);
          };
          if (from === "rule" || to === "rule") {
            const selection = $createNodeSelection();
            const rule = $leafBlocks().find($isDocRuleNode)!;
            selection.add(rule.getKey());
            $setSelection(selection);
          } else $selectPoints(at(from), at(to));
        },
        { discrete: true },
      );
      const event = new ClipboardEvent("paste", { cancelable: true });
      Object.defineProperty(event, "clipboardData", {
        value: {
          types: Object.keys(flavours),
          files: [],
          getData: (t: string) => (flavours as Record<string, string>)[t] ?? "",
        },
      });
      editor.dispatchCommand(PASTE_COMMAND, event);
      await flush();
    });
    return text();
  };
  /** Types at the caret: where it was left. */
  const type = async (chars: string) => {
    await act(async () => {
      editor.update(() => $getSelection()!.insertText(chars), {
        discrete: true,
      });
      await flush();
    });
    return text();
  };
  return { container, editor, text, paste, type };
}

describe("pasted HTML", () => {
  it.each([
    ["a web page", WEB_PAGE_HTML, WEB_PAGE_TEXT],
    ["Google Docs", GOOGLE_DOCS_HTML, GOOGLE_DOCS_TEXT],
    ["Word", WORD_HTML, WORD_TEXT],
  ])("%s, whole, and one undo takes it back", async (_, html, expected) => {
    const f = mount("hello");
    await act(flush);
    const pasted = await f.paste(html, [0, 0], [0, 5]);
    expect(pasted).toBe(expected);
    await act(async () => {
      f.editor.dispatchCommand(UNDO_COMMAND, undefined);
      await flush();
    });
    expect(f.text()).toBe("hello");
  });

  it("makes no DOM of what it is given: nothing runs, nothing loads", async () => {
    const parse = vi.spyOn(DOMParser.prototype, "parseFromString");
    const f = mount("");
    await f.paste(
      '<p onclick="x()">a<img src="https://track.example/p.gif" onerror="x()"></p><style>@import "https://track.example/s.css"</style><iframe src="https://track.example/"></iframe><p style="background:url(https://track.example/b)"><a href="javascript:x()">b</a> <a href="data:text/html,x">c</a></p><script>x()</script>',
    );
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
    expect(f.text()).toBe("a\n\nb c");
    expect(f.container.innerHTML).not.toMatch(
      /track\.example|javascript:|<img|<script|<iframe|onclick|onerror/,
    );
  });

  it("keeps only a colour of the style in Lexical's own flavour", async () => {
    const node = (text: string, style: string) => ({
      type: "text",
      version: 1,
      text,
      detail: 0,
      format: 0,
      mode: "normal",
      style,
    });
    const f = mount("");
    await f.paste({
      "application/x-lexical-editor": JSON.stringify({
        namespace: "document-field-rich",
        nodes: [
          node("a", "background:url(https://track.example/b)"),
          node("b", "color: var(--rt-color-red);"),
          {
            ...node("\t", "background:url(https://track.example/t)"),
            type: "tab",
            detail: 2,
          },
          node("c", ""),
        ],
      }),
    });
    expect(f.text()).toBe('a<color value="red">b</color>\tc');
    expect(f.container.innerHTML).not.toContain("track.example");
  });

  const LIST = "<ul><li>x</li><li>y</li></ul>";
  const TWO = '<p style="margin:0">x</p><p style="margin:0">y</p>';

  it.each<
    [string, string, string, [number, number], string, string | undefined]
  >([
    // where, text, html, caret, result, and with ! typed after
    ["words in a line", "a c", "<b>b</b>", [0, 2], "a **b**c", undefined],
    [
      "words with their space",
      "ac",
      '<span style="white-space:pre-wrap">b </span>',
      [0, 1],
      "ab c",
      "ab !c",
    ],
    ["a list in an empty line", "", LIST, [0, 0], "* x\n* y", "* x\n* y!"],
    [
      "a list at a line's end",
      "a",
      LIST,
      [0, 1],
      "a\n* x\n* y",
      "a\n* x\n* y!",
    ],
    [
      "a list in a line",
      "ab",
      LIST,
      [0, 1],
      "a\n* x\n* y\nb",
      "a\n* x\n* y!\nb",
    ],
    [
      "a list before a line",
      "# a",
      LIST,
      [0, 0],
      "* x\n* y\n# a",
      "* x\n* y!\n# a",
    ],
    [
      "a list after an item",
      "* a\n* b",
      LIST,
      [0, 1],
      "* a\n* x\n* y\n* b",
      undefined,
    ],
    [
      "a list in an empty nested item",
      "1. a\n  1. ",
      LIST,
      [1, 0],
      "1. a\n  * x\n  * y",
      undefined,
    ],
    ["lines in a line", "ab", TWO, [0, 1], "ax\nyb", "ax\ny!b"],
    ["lines before a line", "# a", TWO, [0, 0], "x\n# ya", "x\n# y!a"],
    ["lines in an item", "* ab", TWO, [0, 1], "* ax\n* yb", undefined],
    [
      "a rule at the end",
      "a",
      "<p style='margin:0'>b</p><hr>",
      [0, 1],
      "ab\n---\n",
      "ab\n---\n!",
    ],
    [
      "a quote in a quote's line",
      "<quote>\n  a\n</quote>",
      LIST,
      [0, 1],
      "<quote>\n  a\n  * x\n  * y\n</quote>",
      undefined,
    ],
    [
      "lines in code",
      "```\nab\n```",
      TWO,
      [0, 1],
      "```\nax\nyb\n```",
      "```\nax\ny!b\n```",
    ],
  ])("%s", async (_, initial, html, caret, expected, typed) => {
    const f = mount(initial);
    expect(await f.paste(html, caret)).toBe(expected);
    if (typed !== undefined) expect(await f.type("!")).toBe(typed);
  });

  it("over a selection of several lines, replaces them", async () => {
    const f = mount("one\ntwo\nthree");
    expect(await f.paste(LIST, [0, 1], [2, 2])).toBe("o\n* x\n* y\nree");
  });

  const line = (children: unknown[], more = {}) => ({
    type: "doc-line",
    version: 1,
    blockType: "text",
    indent: 0,
    format: "",
    direction: null,
    children,
    ...more,
  });
  const quoted = (depth: number) => {
    let node: object = line([]);
    for (let i = 0; i < depth; i++)
      node = line([node], { type: "doc-quote", blockType: "quote" });
    return node;
  };
  it.each([
    ["a root in it", line([], { type: "root", children: [line([])] })],
    ["a block in a line", line([line([])])],
    ["slots", line([], { $slots: { x: line([]) } })],
    ["thousands of quotes", quoted(3000)],
    [
      "a script link",
      line([{ type: "link", version: 1, url: "javascript:x()", children: [] }]),
    ],
  ])("Lexical's flavour with %s is not read", async (_, node) => {
    const f = mount("a");
    const nodes = [node];
    expect(
      await f.paste(
        {
          "application/x-lexical-editor": JSON.stringify({
            namespace: "document-field-rich",
            nodes,
          }),
          "text/html": "<i>b</i>",
        },
        [0, 1],
      ),
    ).toBe("a*b*");
  });

  it.each([
    ["words", { "text/html": "<b>i</b>" }, "a\n**i!**\nb"],
    ["a list", { "text/html": LIST }, "a\n* x\n* y!\nb"],
    ["plain text", { "text/plain": "i" }, "a\ni!\nb"],
  ])("%s over a selected rule takes its place", async (_, data, expected) => {
    const f = mount("a\n---\nb");
    await f.paste(data, "rule");
    expect(await f.type("!")).toBe(expected);
  });

  it.each([
    ["inside the code", 1],
    ["at its start", 0],
  ])("over code and what follows, from %s, is code", async (_, offset) => {
    const f = mount("a\n```\ncd\nef\n```\nz");
    const plain = { "text/html": LIST, "text/plain": "x\ny" };
    const text = await f.paste(plain, [1, offset], [2, 1]);
    expect(text).toBe(`a\n\`\`\`\n${"cd".slice(0, offset)}x\ny\n\`\`\``);
  });

  it("an image alone changes nothing; with a plain text, is that text", async () => {
    const f = mount("a");
    expect(await f.paste('<img src="https://x.example/i.png">', [0, 1])).toBe(
      "a",
    );
    const g = mount("a");
    expect(
      await g.paste(
        {
          "text/html": '<img src="https://x.example/i.png">',
          "text/plain": "b",
        },
        [0, 1],
      ),
    ).toBe("ab");
  });

  it("plain text stays plain, in a line and in code", async () => {
    const f = mount("a");
    expect(await f.paste({ "text/plain": "<b>b</b>\n* c" }, [0, 1])).toBe(
      "a\\<b>b\\</b>\n\\* c",
    );
    const code = mount("```\nab\n```");
    expect(await code.paste({ "text/plain": "x\n  y" }, [0, 1])).toBe(
      "```\nax\n  yb\n```",
    );
  });

  it("a block the field's format has not is its text", async () => {
    const f = mount("", ["text", "bulleted-list"]);
    expect(
      await f.paste(
        '<h1 style="margin:0">a</h1><blockquote style="margin:0"><ul><li>b</li></ul></blockquote><pre style="margin:0">c\nd</pre><hr><ol style="margin:0"><li>e</li></ol>',
      ),
    ).toBe("a\n* b\nc\nd\ne");
  });
});
