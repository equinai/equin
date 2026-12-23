import { describe, expect, it } from "bun:test";
import {
  DOCUMENT_BLOCK_TYPES,
  parseDocument,
  serializeDocument,
} from "./dialect";
import type { DocumentDialect } from "./dialect";
import { EMAIL_TEXT_COLORS, forestToEmailHtml } from "./email";
import {
  GOOGLE_DOCS_HTML,
  GOOGLE_DOCS_TEXT,
  WEB_PAGE_HTML,
  WEB_PAGE_TEXT,
  WORD_HTML,
  WORD_TEXT,
  WORD_WEB_HTML,
  WORD_WEB_TEXT,
} from "./clipboard-samples";
import { emailHtmlToForest, nearestColorToken } from "./email-html";

const MAIL: DocumentDialect = {
  blocks: DOCUMENT_BLOCK_TYPES,
  blankLines: "empty-block",
  emptyBlocks: "blank-line",
  softBreaks: "newline",
};

/** HTML read back as Mail's markdown. */
const read = (html: string) => serializeDocument(emailHtmlToForest(html), MAIL);

describe("emailHtmlToForest", () => {
  it("reads back what forestToEmailHtml writes", () => {
    const doc = [
      "Hi,",
      "",
      'a **b** _c_ <u>u</u> ~~s~~ `k` [l](https://x.example) <color value="red">r</color>',
      "# H1",
      "## H2",
      "### H3",
      "* one",
      "  * nested",
      "* two",
      "1. first",
      "1. second",
      "---",
      "```",
      "x < 1 && y",
      "  indented",
      "```",
      "<quote>",
      "  quoted **bold**",
      "",
      "  second",
      "</quote>",
      "Bye",
    ].join("\n");
    const forest = parseDocument(doc, MAIL);
    expect(read(forestToEmailHtml(forest))).toBe(
      serializeDocument(forest, MAIL),
    );
  });

  it("reads Gmail's own HTML: a div per line, a div with a br a blank line", () => {
    expect(
      read(
        '<div dir="ltr"><div>Hello <b>there</b>,</div><div><br></div><div>See <a href="https://x.example">this</a>.</div></div>',
      ),
    ).toBe("Hello **there**,\n\nSee [this](https://x.example).");
  });

  it("sets plain <p>s off by a blank line, and collapses whitespace", () => {
    expect(read("<p>One\n   two</p>\n<p>Three</p>")).toBe("One two\n\nThree");
  });

  it("reads styled spans as marks and colours", () => {
    expect(
      read(
        '<span style="font-weight:700">B</span> <span style="font-style:italic">I</span> <span style="color:#d00">R</span> <span style="color:#222">dark</span> <font color="#1a73e8">blue</font>',
      ),
    ).toBe(
      '**B** *I* <color value="red">R</color> dark <color value="blue">blue</color>',
    );
  });

  it("leaves out what a client does not draw, and links that are not web or mail", () => {
    expect(
      read(
        '<html><head><style>p{color:red}</style><title>T</title></head><body><div style="display:none">preheader</div><img src="x.png" alt="logo"><p>Text <a href="javascript:alert(1)">x</a></p><!-- c --></body></html>',
      ),
    ).toBe("Text x");
  });

  it("reads a table's cells as lines and Gmail's quote as a quote", () => {
    expect(
      read(
        '<table><tr><td>A</td><td>B</td></tr></table><div class="gmail_quote"><div>On Mon, X wrote:</div><blockquote class="gmail_quote" style="margin:0 0 0 .8ex">old <i>text</i></blockquote></div>',
      ),
    ).toBe("A\nB\nOn Mon, X wrote:\n<quote>\n  old *text*\n</quote>");
  });

  it("nests a list written straight inside its parent list (Gmail)", () => {
    expect(
      read("<ul><li>one</li><ul><li>two</li></ul><li>three</li></ul>"),
    ).toBe("* one\n  * two\n* three");
  });

  it("reads margins set by the message's own sheet (Outlook)", () => {
    expect(
      read(
        "<head><style>/* x */ p.MsoNormal, li.MsoNormal {margin:0cm; font-size:11pt}</style></head><p class=MsoNormal>Hi,</p><p class=MsoNormal>&nbsp;</p><p class=MsoNormal>Line one</p><p class=MsoNormal>Line two</p>",
      ),
    ).toBe("Hi,\n\nLine one\nLine two");
  });

  it("reads named colours, and inherit keeps the colour around it", () => {
    expect(
      read(
        '<font color="red">a</font> <span style="color:#d00">b<span style="color:inherit">c</span></span>',
      ),
    ).toBe('<color value="red">a</color> <color value="red">bc</color>');
  });

  it("reads thousands of unclosed tags as their text", () => {
    expect(read(`${"<div><span>".repeat(10_000)}deep`)).toBe("deep");
  });

  it("escapes literal markdown characters", () => {
    expect(read("<div>5 * 3 = **15**</div>")).toBe("5 \\* 3 = \\*\\*15\\*\\*");
  });
});

describe("another app's clipboard (samples written by hand)", () => {
  it.each([
    ["a web page", WEB_PAGE_HTML, WEB_PAGE_TEXT],
    ["Google Docs", GOOGLE_DOCS_HTML, GOOGLE_DOCS_TEXT],
    ["Word", WORD_HTML, WORD_TEXT],
    ["Word for the web", WORD_WEB_HTML, WORD_WEB_TEXT],
  ])("%s", (_, html, text) => {
    expect(read(html)).toBe(text);
  });

  it("keeps the spaces a pre-wrap text has, and its newlines", () => {
    expect(
      read('<p style="margin:0;white-space:pre-wrap">a  b\nc</p>\n<p>d</p>'),
    ).toBe("a  b\nc\n\nd");
  });

  it("reads items copied without their list as items", () => {
    expect(read("<li>a</li><li>b</li>")).toBe("* a\n* b");
  });

  it("sets a paragraph off only by a margin of half a line", () => {
    expect(
      read(
        '<p style="margin:0 0 16px">a</p><p style="margin:2px 0">b</p><p style="margin:0">c</p>',
      ),
    ).toBe("a\n\nb\nc");
  });

  it("keeps a pre-wrap text's newlines between two tags or entities", () => {
    expect(
      read(
        '<span style="white-space:pre-wrap">Hello </span><b>Ann</b><span style="white-space:pre-wrap">\n\n  </span><i>see</i>',
      ),
    ).toBe("Hello **Ann**\n\n\\  *see*");
    expect(
      read(
        '<div style="white-space:pre"><span>a\n</span><span>\n  </span><span>b\n</span></div>\n<div>c</div>',
      ),
    ).toBe("a\n\n\\  b\nc");
    expect(read('<div style="white-space:pre">a&amp;\n&amp;b</div>')).toBe(
      "a&\n&b",
    );
    expect(read('<div style="white-space:pre-line">a  b\nc</div>')).toBe(
      "a b\nc",
    );
  });

  it("takes newlines out of an address", () => {
    expect(read('<a href="https://x.example/\n---\nfoo">u</a>')).toBe(
      "[u](https://x.example/---foo)",
    );
  });

  it("loses nor reorders no text", () => {
    expect(
      read("<h1>a<ul><li>b<ul><li>c</li></ul></li></ul><pre>d</pre></h1>"),
    ).toBe("# a b c d");
    expect(
      read('<ul style="margin:0"><li>a</li></ul>text<li aria-level="2">b</li>'),
    ).toBe("* a\ntext\n* b");
  });

  it("leaves out a sheet's margins for print", () => {
    expect(
      read(
        "<style>p{margin:0}@media print{p{margin:20px}p{margin:30px}}</style><p>a</p><p>b</p>",
      ),
    ).toBe("a\nb");
  });

  it("bounds the levels items say they have", () => {
    const items = Array.from(
      { length: 10_000 },
      (_, i) =>
        `<li aria-level="${i + 1}">x</li><p style="mso-list:l0 level${i + 1}">x</p>`,
    );
    const text = read(items.join(""));
    expect(text.match(/x/g)).toHaveLength(20_000);
    expect(Math.max(...text.split("\n").map((l) => l.search(/\S/)))).toBe(16);
  });

  it("reads hostile sheets and styles in no time", () => {
    const n = 300_000;
    const started = performance.now();
    for (const css of ["a".repeat(n), "/*".repeat(n), "{".repeat(n)])
      expect(read(`<style>${css}</style><p>x</p>`)).toBe("x");
    expect(read(`<p style="margin:${"1".repeat(n)}">x</p>`)).toBe("x");
    // Quadratic, any of them takes minutes.
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe("nearestColorToken", () => {
  it("snaps to a token, keeps text colours default", () => {
    for (const [token, hex] of Object.entries(EMAIL_TEXT_COLORS))
      expect<string>(nearestColorToken(hex)).toBe(token);
    expect(nearestColorToken("rgb(0, 128, 0)")).toBe("green");
    expect(nearestColorToken("#d00")).toBe("red");
    expect(nearestColorToken("#1a73e8")).toBe("blue");
    expect(nearestColorToken("#888")).toBe("gray");
    expect(nearestColorToken("#000")).toBe("default");
    expect(nearestColorToken("#222")).toBe("default");
    // A site's tinted text colours: slate, on light and on dark.
    expect(nearestColorToken("#1f2937")).toBe("default");
    expect(nearestColorToken("#cbd5e1")).toBe("default");
    expect(nearestColorToken("#64748b")).toBe("gray");
    expect(nearestColorToken("currentColor")).toBe("default");
  });
});
