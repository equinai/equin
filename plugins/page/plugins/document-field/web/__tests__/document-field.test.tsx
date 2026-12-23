/**
 * The document field against real Lexical editors (jsdom): its two faces read
 * and write one text, the format toolbar's source acts on each face in its own
 * spelling, and typing autoformats in Rich.
 *
 * Typing is driven through the model (`insertText` one character per update) —
 * jsdom has no `beforeinput` — which is the same per-keystroke update the
 * autoformat and block-shortcut listeners see from a real key.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  $getClipboardDataFromSelection,
  $insertDataTransferForRichText,
} from "@lexical/clipboard";
import { act, cleanup, render } from "@testing-library/react";
import { Activity, useState } from "react";
import {
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  INSERT_LINE_BREAK_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  KEY_DOWN_COMMAND,
  type LexicalEditor,
} from "lexical";
import {
  DOCUMENT_BLOCK_TYPES,
  serializeDocument,
  type DocumentDialect,
} from "../../core";
import {
  DocumentField,
  type DocumentFieldMode,
} from "../components/document-field";
import { $rootForest } from "../internal/forest-lexical";
import {
  $selectSource,
  $sourceText,
  markdownFormatSource,
} from "../internal/markdown-mode";
import { $leafBlocks } from "../internal/forest-lexical";
import { $pointWithin, $selectPoints } from "../internal/lexical-offsets";

afterEach(cleanup);

// jsdom has no layout: the format toolbar's placement reads range rects.
beforeAll(() => {
  const empty = () => [] as unknown as DOMRectList;
  Range.prototype.getClientRects ??= empty;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

/** ⌘B, as the keyboard sends it — through the field's own shortcut plugin. */
function pressModB(editor: LexicalEditor) {
  editor.dispatchCommand(
    KEY_DOWN_COMMAND,
    new KeyboardEvent("keydown", { key: "b", metaKey: true }),
  );
}

const MAIL: DocumentDialect = {
  blocks: DOCUMENT_BLOCK_TYPES,
  blankLines: "empty-block",
  emptyBlocks: "blank-line",
  softBreaks: "newline",
};

const BODY = [
  "Hi Maya,",
  "",
  "Agreed on **Q2**, could you:",
  "* name an owner for [signing](https://docs.example.com/s)",
  "* say *plainly* what slips, and <u>why</u>",
  "  * nested ~~one~~",
  "1. first `code`",
  "2. second",
  "## A heading",
  "---",
  "```ts",
  "const x = 1;",
  "```",
  "<quote>",
  '  Before the <color value="red">freeze</color>?',
  "</quote>",
].join("\n");

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function editorsIn(container: HTMLElement): {
  rich: LexicalEditor;
  markdown: LexicalEditor;
} {
  const roots = [
    ...container.querySelectorAll<HTMLElement>("[contenteditable]"),
  ];
  const editorOf = (el: HTMLElement) =>
    (el as unknown as { __lexicalEditor: LexicalEditor }).__lexicalEditor;
  return { rich: editorOf(roots[0]!), markdown: editorOf(roots[1]!) };
}

function mount(initial = BODY) {
  const changes: string[] = [];
  let setMode: (m: DocumentFieldMode) => void = () => {};
  function Host() {
    const [mode, set] = useState<DocumentFieldMode>("rich");
    setMode = set;
    return (
      <DocumentField
        initial={initial}
        onChange={(v) => changes.push(v)}
        mode={mode}
        onModeChange={set}
        dialect={MAIL}
        ariaLabel="Message"
      />
    );
  }
  const { container } = render(<Host />);
  return {
    container,
    changes,
    switchTo: (m: DocumentFieldMode) => act(() => setMode(m)),
    ...editorsIn(container),
  };
}

function typeInto(editor: LexicalEditor, text: string) {
  for (const ch of text) {
    editor.update(
      () => {
        const s = $getSelection();
        if (!$isRangeSelection(s)) throw new Error("no caret to type at");
        s.insertText(ch);
      },
      { discrete: true },
    );
  }
}

describe("one text, two faces", () => {
  it("the rich face reads the text back exactly", () => {
    const { rich, markdown } = mount();
    expect(
      rich.getEditorState().read(() => serializeDocument($rootForest(), MAIL)),
    ).toBe(BODY);
    expect(markdown.getEditorState().read($sourceText)).toBe(BODY);
  });

  it("an edit in Markdown reaches Rich, and back, through the text", async () => {
    const { markdown, rich, changes, switchTo } = mount();
    switchTo("markdown");
    act(() => {
      markdown.update(() => $selectSource(BODY.length, BODY.length), {
        discrete: true,
      });
      typeInto(markdown, "\n**late**");
    });
    await act(flush);
    expect(changes.at(-1)).toBe(BODY + "\n**late**");
    switchTo("rich");
    const text = rich
      .getEditorState()
      .read(() => $leafBlocks().at(-1)!.getTextContent());
    expect(text).toBe("late");
    // An untouched switch back holds the text it had: nothing is rewritten.
    switchTo("markdown");
    expect(markdown.getEditorState().read($sourceText)).toBe(
      BODY + "\n**late**",
    );
  });

  it("Markdown draws marks on their own text and keeps the text whole", () => {
    const { markdown } = mount("say **bold** now");
    const nodes = markdown.getEditorState().read(() =>
      $getRoot()
        .getAllTextNodes()
        .map((n) => [
          n.getTextContent(),
          n.hasFormat("bold"),
          n.getStyle() !== "",
        ]),
    );
    expect(nodes).toEqual([
      ["say ", false, false],
      ["**", false, true],
      ["bold", true, false],
      ["**", false, true],
      [" now", false, false],
    ]);
  });
});

describe("the toolbar's format source", () => {
  it("in Rich, ⌘B makes the selected text bold (a format bit)", async () => {
    const { rich } = mount("say plainly");
    await act(async () => {
      rich.update(
        () => {
          const line = $leafBlocks()[0]!;
          if (!("getChildren" in line)) throw new Error("not a line");
          $selectPoints($pointWithin(line, 4), $pointWithin(line, 11));
        },
        { discrete: true },
      );
      pressModB(rich);
      await flush();
    });
    const forest = rich.getEditorState().read($rootForest);
    expect((forest[0]!.data as { text: unknown }).text).toEqual([
      { text: "say " },
      { text: "plainly", marks: ["bold"] },
    ]);
  });

  it("in Markdown, bold, underline and colour are written in the dialect", async () => {
    const { markdown, changes } = mount("say plainly");
    const source = markdownFormatSource(MAIL);
    // ⌘B through the shortcut plugin: the same source the toolbar uses.
    await act(async () => {
      markdown.update(() => $selectSource(4, 11), { discrete: true });
      pressModB(markdown);
      await flush();
    });
    expect(changes.at(-1)).toBe("say **plainly**");
    // The selection stayed on the words, so the snapshot reads bold.
    expect(
      markdown.getEditorState().read(() => source.$read().active.bold),
    ).toBe(true);
    act(() => {
      markdown.update(
        () => {
          $selectSource(0, 3);
          source.$toggleMark("underline");
        },
        { discrete: true },
      );
    });
    expect(markdown.getEditorState().read($sourceText)).toBe(
      "<u>say</u> **plainly**",
    );
    act(() => {
      markdown.update(
        () => {
          const t = $sourceText();
          $selectSource(t.indexOf("say"), t.indexOf("say") + 3);
          source.$setColor("red");
        },
        { discrete: true },
      );
    });
    expect(markdown.getEditorState().read($sourceText)).toMatch(
      /^<color value="red"><u>say<\/u><\/color> |^<u><color value="red">say<\/color><\/u> /,
    );
  });
});

describe("typing in Rich", () => {
  it("closing `**x**` bolds x", async () => {
    const { rich, changes } = mount("");
    const caretAtEnd = () =>
      rich.update(() => $getRoot().selectEnd(), { discrete: true });
    await act(async () => {
      caretAtEnd();
      typeInto(rich, "a **b**");
      await flush();
    });
    expect(changes.at(-1)).toBe("a **b**");
    const marks = rich.getEditorState().read(() =>
      $getRoot()
        .getAllTextNodes()
        .filter($isTextNode)
        .map((n) => [n.getTextContent(), n.hasFormat("bold")]),
    );
    expect(marks).toEqual([
      ["a ", false],
      ["b", true],
    ]);
  });

  it.each([
    ["- ", "item", "* item"],
    ["1. ", "first", "1. first"],
    ["## ", "Title", "## Title"],
    ["| ", "quoted", "<quote>\n  quoted\n</quote>"],
  ])(
    "typing `%s` at a line's start makes that block",
    async (prefix, words, text) => {
      const { rich, changes } = mount("");
      await act(async () => {
        rich.update(() => $getRoot().selectEnd(), { discrete: true });
        typeInto(rich, prefix);
        await flush();
        typeInto(rich, words);
        await flush();
      });
      expect(changes.at(-1)).toBe(text);
    },
  );
});

describe("review fixes", () => {
  it("Markdown re-cuts a line as it is typed", () => {
    const { markdown, switchTo } = mount("say ");
    switchTo("markdown");
    act(() => {
      markdown.update(() => $selectSource(4, 4), { discrete: true });
      typeInto(markdown, "**x**");
    });
    const bold = markdown.getEditorState().read(() =>
      $getRoot()
        .getAllTextNodes()
        .filter((n) => n.hasFormat("bold"))
        .map((n) => n.getTextContent()),
    );
    expect(bold).toEqual(["x"]);
  });

  it("Shift+Enter in Rich starts a new block when the dialect spells breaks as newlines", async () => {
    const { rich, changes } = mount("* a");
    await act(async () => {
      rich.update(() => $getRoot().selectEnd(), { discrete: true });
      rich.dispatchCommand(INSERT_LINE_BREAK_COMMAND, false);
      await flush();
      typeInto(rich, "b");
      await flush();
    });
    expect(changes.at(-1)).toBe("* a\n* b");
  });
});

describe("numbered lists", () => {
  // The numbers are written outside Lexical, whose MutationObserver must leave
  // them alone: it once took them out and they were written again, forever, in
  // microtasks alone — the tab froze. Such a loop never lets a timer fire, so
  // each test waits for one with the editor mounted and a selection set, and
  // the observer is stopped (and the test failed) rather than hang the run.
  const LOOP_CALLS = 1000;
  const Native = globalThis.MutationObserver;
  let looped = false;
  beforeEach(() => {
    looped = false;
    globalThis.MutationObserver = class extends Native {
      constructor(callback: MutationCallback) {
        let calls = 0;
        super((records, observer) => {
          if (calls++ === 0) setTimeout(() => (calls = 0), 0);
          if (calls > LOOP_CALLS) {
            looped = true;
            observer.disconnect();
            return;
          }
          callback(records, observer);
        });
      }
    };
  });
  afterEach(() => {
    globalThis.MutationObserver = Native;
  });

  const numbers = (container: HTMLElement) =>
    [
      ...container.querySelectorAll(
        '[data-block-type="numbered-list"] > [aria-hidden]',
      ),
    ].map((m) => m.textContent);

  it("number a text's items on open, and with a caret in it", async () => {
    const { container, rich } = mount("1. a\n2. b\n  1. c\n  2. d\n3. e");
    await act(flush);
    const all = ["1.", "2.", "1.", "2.", "3."];
    expect(numbers(container)).toEqual(all);
    await act(async () => {
      rich.update(() => $getRoot().selectEnd(), { discrete: true });
      await flush();
    });
    expect(looped).toBe(false);
    expect(numbers(container)).toEqual(all);
  });

  it("number the next item as Enter makes it", async () => {
    const { container, rich } = mount("");
    await act(async () => {
      rich.update(() => $getRoot().selectEnd(), { discrete: true });
      typeInto(rich, "1. ");
      await flush();
      typeInto(rich, "one");
      rich.dispatchCommand(INSERT_PARAGRAPH_COMMAND, undefined);
      await flush();
    });
    expect(looped).toBe(false);
    expect(numbers(container)).toEqual(["1.", "2."]);
  });
});

describe("copying out of Rich", () => {
  /** What a copy, a cut or a drag of `from`..`to` (leaf block, text offset) puts on the clipboard. */
  function copy(
    rich: LexicalEditor,
    from: [block: number, offset: number],
    to: [block: number, offset: number],
  ) {
    let data: ReturnType<typeof $getClipboardDataFromSelection> | null = null;
    rich.update(
      () => {
        const at = ([block, offset]: [number, number]) => {
          const node = $leafBlocks()[block]!;
          if (!("getChildren" in node)) throw new Error("not a text block");
          return $pointWithin(node, offset);
        };
        $selectPoints(at(from), at(to));
        data = $getClipboardDataFromSelection();
      },
      { discrete: true },
    );
    return data!;
  }

  it("a numbered list is an <ol>, no number written as text", () => {
    const { rich } = mount("1. a\n2. b\n3. c");
    expect(copy(rich, [0, 0], [2, 1])["text/html"]).toBe(
      '<ol style="margin:0"><li>a</li><li>b</li><li>c</li></ol>',
    );
  });

  const html = (...args: Parameters<typeof copy>) => copy(...args)["text/html"];

  it("nested items are a list in their item, bullets a <ul>", () => {
    const { rich } = mount("1. a\n  * x\n  * y\n2. b\n  1. c\n  2. d\n* e");
    expect(html(rich, [0, 0], [6, 1])).toBe(
      '<ol style="margin:0"><li>a<ul style="margin:0"><li>x</li><li>y</li></ul></li>' +
        '<li>b<ol style="margin:0"><li>c</li><li>d</li></ol></li></ol>' +
        '<ul style="margin:0"><li>e</li></ul>',
    );
  });

  it("a copy that starts mid-list keeps its number, whichever way it was selected", () => {
    const { rich } = mount("1. a\n2. bcd\n3. e");
    const part = '<ol start="2" style="margin:0"><li>cd</li><li>e</li></ol>';
    expect(html(rich, [1, 1], [2, 1])).toBe(part);
    expect(html(rich, [2, 1], [1, 1])).toBe(part);
  });

  it("a copy that starts in a nested list keeps both lists' numbers", () => {
    const { rich } = mount("1. a\n  1. b\n  2. c\n  3. d\n2. e\n3. f");
    expect(html(rich, [3, 0], [5, 1])).toBe(
      '<ol start="3" style="margin:0"><li>d</li></ol>' +
        '<ol start="2" style="margin:0"><li>e</li><li>f</li></ol>',
    );
  });

  it("a line whose edge alone is selected is left out", () => {
    const { rich } = mount("1. a\n2. b\n3. c");
    // From the end of `a` to the start of `c` (a triple click ends so).
    expect(html(rich, [0, 1], [2, 0])).toBe(
      '<ol start="2" style="margin:0"><li>b</li></ol>',
    );
    expect(html(rich, [0, 1], [1, 0])).toBeUndefined();
  });

  it("bullets have no number: one list, no start", () => {
    const { rich } = mount("* a\n  * x\n  * y\n* b");
    expect(html(rich, [2, 0], [3, 1])).toBe(
      '<ul style="margin:0"><li>y</li><li>b</li></ul>',
    );
  });

  it("an empty last line only touched is left out, one passed over is kept", () => {
    const { rich } = mount("a\n\nb");
    const p = (inner: string) =>
      `<p style="margin:0;white-space:pre-wrap">${inner}</p>`;
    expect(html(rich, [0, 0], [1, 0])).toBe(p("a"));
    expect(html(rich, [0, 0], [2, 1])).toBe(p("a") + p("<br>") + p("b"));
  });

  it("a selection of a quote's own lines has no quote around it", () => {
    const { rich } = mount("<quote>\n  1. a\n  2. b\n</quote>\nc");
    let out: string | undefined;
    rich.update(
      () => {
        const quote = $getRoot().getFirstChild();
        if (!$isElementNode(quote)) throw new Error("not a quote");
        quote.select(0, 2);
        out = $getClipboardDataFromSelection()["text/html"];
      },
      { discrete: true },
    );
    expect(out).toBe('<ol style="margin:0"><li>a</li><li>b</li></ol>');
  });

  it("part of one line is its text, with its marks", () => {
    const { rich } = mount("1. say **it** now");
    expect(html(rich, [0, 2], [0, 6])).toBe(
      '<span style="white-space:pre-wrap">y <b>it</b></span>',
    );
  });

  it("every other block is written as in a mail, a quote only when left", () => {
    const { rich } = mount(BODY);
    const all = $all(rich);
    for (const tag of [
      "<h2",
      "<hr>",
      "<pre",
      "<blockquote",
      "<ul",
      "<ol",
      "<a ",
    ])
      expect(all).toContain(tag);
    const { rich: quoted } = mount("<quote>\n  1. a\n  2. b\n</quote>\nc");
    const list = '<ol style="margin:0"><li>a</li><li>b</li></ol>';
    expect(html(quoted, [0, 0], [1, 1])).toBe(list);
    expect(html(quoted, [0, 0], [2, 1])).toMatch(
      /^<blockquote.*<\/blockquote><p/,
    );
  });

  function $all(rich: LexicalEditor) {
    let out: string | undefined;
    rich.update(
      () => {
        $getRoot().select(0, $getRoot().getChildrenSize());
        out = $getClipboardDataFromSelection()["text/html"];
      },
      { discrete: true },
    );
    return out;
  }

  /** Pastes at the end of `rich`, from the flavours named. */
  function paste(
    rich: LexicalEditor,
    data: Record<string, string | undefined>,
  ) {
    rich.update(
      () => {
        const at = $getRoot().selectEnd();
        $insertDataTransferForRichText(
          { getData: (t: string) => data[t] ?? "" } as DataTransfer,
          at,
        );
      },
      { discrete: true },
    );
  }

  it.each([
    ["into an empty field", "", "1. a\n  * x\n2. b"],
    ["in the item Enter just made", "1. z", "1. z\n2. a\n  * x\n3. b"],
  ])("pastes back whole %s", async (_, into, text) => {
    const { rich } = mount("1. a\n  * x\n2. b");
    const data = copy(rich, [0, 0], [2, 1]);
    const { rich: target, changes } = mount(into);
    await act(async () => {
      if (into !== "") {
        target.update(() => $getRoot().selectEnd(), { discrete: true });
        target.dispatchCommand(INSERT_PARAGRAPH_COMMAND, undefined);
        await flush();
      }
      paste(target, data);
      await flush();
    });
    expect(changes.at(-1)).toBe(text);
  });

  it("its HTML alone pastes its text, no number in it", async () => {
    const { rich } = mount("1. a\n  * x\n2. b");
    const data = copy(rich, [0, 0], [2, 1]);
    const { rich: target, changes } = mount("");
    await act(async () => {
      paste(target, { "text/html": data["text/html"] });
      await flush();
    });
    expect(changes.at(-1)).toBe("a\nx\nb");
  });

  it("still does after its app was hidden and shown again", async () => {
    let show: (mode: "visible" | "hidden") => void = () => {};
    const changes: string[] = [];
    function Host() {
      const [mode, set] = useState<"visible" | "hidden">("visible");
      show = set;
      return (
        <Activity mode={mode}>
          <DocumentField
            initial={"1. a\n2. b"}
            onChange={(v) => changes.push(v)}
            mode="rich"
            dialect={MAIL}
            ariaLabel="Message"
          />
        </Activity>
      );
    }
    const { container } = render(<Host />);
    await act(async () => show("hidden"));
    await act(flush);
    await act(async () => show("visible"));
    await act(flush);
    const { rich } = editorsIn(container);
    expect(rich.getRootElement()).not.toBeNull();
    expect(html(rich, [0, 0], [1, 1])).toBe(
      '<ol style="margin:0"><li>a</li><li>b</li></ol>',
    );
    await act(async () => {
      rich.update(() => $getRoot().selectEnd(), { discrete: true });
      typeInto(rich, "c");
      await flush();
    });
    expect(changes.at(-1)).toBe("1. a\n2. bc");
  });
});
