import { Parser } from "htmlparser2";
import {
  coalesce,
  MARK_ORDER,
  type ColorToken,
  type Mark,
  type RichText,
  type SerializedBlock,
  type TextRun,
} from "@plugins/page/plugins/editor/core";
import { EMAIL_TEXT_COLORS } from "./email";

// An email's HTML as a document — the inverse of `forestToEmailHtml`, read
// from ANY sender's HTML (a newsletter, Gmail's own mail, ours), so a reply
// can quote what the recipient saw and a forward can carry it — and from the
// HTML another app puts on the clipboard (a web page, Google Docs, Word), which
// is what a paste into the Rich face reads. It is parsed as text, never as a
// DOM: nothing in it runs or loads.
//
// What a document can hold is kept: paragraphs (a `<div>` / `<p>` / `<br>`
// line each, Gmail's and ours alike), headings, lists, quotes, code, rules;
// bold, italic, underline, strike, code, links (web and mail addresses only)
// and a colour, snapped to the nearest text-colour token. Everything else —
// tables (each cell a paragraph), images, fonts, sizes, backgrounds — is drawn
// as its text, and what a client hides (`display:none`, `<style>`, `<head>`)
// is left out.
//
// Spacing: a `<p>` (or a heading, a list, a quote) is set off by a blank line
// where its margin is at least half a line, the way a client draws it: the
// browser's default margins are; `margin:0`, as ours and Gmail's, is not.

// ── the tree ────────────────────────────────────────────────────────────

interface El {
  kind: "el";
  name: string;
  attrs: Record<string, string>;
  children: Node[];
}
type Node = El | { kind: "text"; text: string };

/**
 * How deep the tree is built: an element opened deeper is not nested further
 * (its content joins the element at the limit), so a message of thousands of
 * unclosed tags reads as its text instead of overflowing the walk's stack.
 */
const MAX_DEPTH = 256;

function parseTree(html: string): { root: El; sheet: Sheet } {
  const root: El = { kind: "el", name: "#root", attrs: {}, children: [] };
  const stack: El[] = [root];
  /** Elements opened past the limit, not on `stack`: their close is skipped. */
  let flattened = 0;
  const styles: string[] = [];
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (stack.length > MAX_DEPTH) {
          flattened++;
          return;
        }
        const el: El = { kind: "el", name, attrs, children: [] };
        stack.at(-1)!.children.push(el);
        stack.push(el);
      },
      ontext(text) {
        const top = stack.at(-1)!;
        if (top.name === "style") styles.push(text);
        top.children.push({ kind: "text", text });
      },
      onclosetag(name) {
        if (flattened > 0) {
          flattened--;
          return;
        }
        const at = stack.findLastIndex((el) => el.name === name);
        if (at > 0) stack.length = at;
      },
    },
    {
      decodeEntities: true,
      lowerCaseTags: true,
      lowerCaseAttributeNames: true,
    },
  );
  parser.end(html);
  return { root, sheet: sheetOf(styles.join("")) };
}

// ── what an element is ──────────────────────────────────────────────────

/** Left out with everything in them: not drawn, or not content. */
const SKIPPED = new Set([
  "head",
  "title",
  "style",
  "script",
  "noscript",
  "template",
  "img",
  "svg",
  "video",
  "audio",
  "iframe",
  "object",
  "button",
  "input",
  "select",
  "textarea",
]);

/** Elements that end the line before them and after them. */
const BLOCKS = new Set([
  "div",
  "p",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "nav",
  "aside",
  "center",
  "address",
  "figure",
  "figcaption",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "caption",
  "dl",
  "dt",
  "dd",
  "form",
  "fieldset",
  "body",
  "html",
]);

/** Blocks a browser sets off with a margin unless their style sets one. */
const SPACED = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "blockquote",
  "pre",
  "dl",
  "figure",
]);

const MARK_TAGS: Record<string, Mark> = {
  b: "bold",
  strong: "bold",
  i: "italic",
  em: "italic",
  cite: "italic",
  u: "underline",
  ins: "underline",
  s: "strikethrough",
  strike: "strikethrough",
  del: "strikethrough",
  code: "code",
  tt: "code",
  kbd: "code",
  samp: "code",
};

const HEADINGS: Record<string, SerializedBlock["type"]> = {
  h1: "heading-1",
  h2: "heading-2",
  h3: "heading-3",
  h4: "heading-3",
  h5: "heading-3",
  h6: "heading-3",
};

/** The declarations of an inline `style` or a rule's body, lower-cased names and values. */
function declarationsOf(css: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const decl of css.split(";")) {
    const colon = decl.indexOf(":");
    if (colon < 0) continue;
    out.set(
      decl.slice(0, colon).trim().toLowerCase(),
      decl
        .slice(colon + 1)
        .replace(/!important/i, "")
        .trim()
        .toLowerCase(),
    );
  }
  return out;
}

const styleOf = (el: El) => declarationsOf(el.attrs.style ?? "");

const hidden = (style: Map<string, string>) =>
  style.get("display") === "none" ||
  style.get("visibility") === "hidden" ||
  /^0(px)?$/.test(style.get("max-height") ?? "") ||
  style.get("mso-hide") === "all";

/** Which sides of an element a margin sets off by a blank line; unset, the side is not written. */
interface Gaps {
  before?: boolean;
  after?: boolean;
}

/** CSS units in px, at a 16px text. */
const PX: Record<string, number> = {
  px: 1,
  pt: 4 / 3,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  em: 16,
  rem: 16,
  ex: 8,
};

/** Half a line: the margin from which a gap reads as a blank line. */
const GAP_PX = 8;

function isGap(margin: string): boolean {
  const m = /^([\d.]+)([a-z]+)$/.exec(margin);
  return m !== null && Number(m[1]) * (PX[m[2]!] ?? 0) >= GAP_PX;
}

function gapsIn(decls: ReadonlyMap<string, string>): Gaps {
  const gaps: Gaps = {};
  for (const [name, value] of decls) {
    if (name === "margin" || name === "margin-block") {
      const sides = value.split(/\s+/);
      const bottom = name === "margin" ? sides[2] : sides[1];
      gaps.before = isGap(sides[0]!);
      gaps.after = isGap(bottom ?? sides[0]!);
    } else if (name === "margin-top" || name === "margin-block-start")
      gaps.before = isGap(value);
    else if (name === "margin-bottom" || name === "margin-block-end")
      gaps.after = isGap(value);
  }
  return gaps;
}

/**
 * The margins the message's own `<style>` sheet sets, by selector, in the
 * simple forms mail writes (`p`, `.x`, `p.x`): Outlook zeroes its paragraphs'
 * margins there (`p.MsoNormal{margin:0}`), not inline.
 */
type Sheet = ReadonlyMap<string, Gaps>;

/** `css` with its comments out. Scanned, not matched: a regex is quadratic on unclosed ones. */
function withoutComments(css: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = css.indexOf("/*", at);
    if (open < 0) return out + css.slice(at);
    out += css.slice(at, open);
    const close = css.indexOf("*/", open + 2);
    if (close < 0) return out;
    at = close + 2;
  }
}

function sheetOf(css: string): Sheet {
  const sheet = new Map<string, Gaps>();
  // Word wraps its sheet in an HTML comment.
  const text = withoutComments(css.replace(/<!--|-->/g, ""));
  let depth = 0;
  for (const rule of text.split("}")) {
    depth = Math.max(0, depth + rule.split("{").length - 2);
    const open = rule.lastIndexOf("{");
    // A rule inside another (`@media print {…}`) is for some screens only.
    if (open < 0 || depth > 0) continue;
    const gaps = gapsIn(declarationsOf(rule.slice(open + 1)));
    if (gaps.before === undefined && gaps.after === undefined) continue;
    for (const raw of rule.slice(0, open).split(",")) {
      const selector = raw.trim().toLowerCase();
      if (/^([a-z][a-z0-9]*)?(\.[\w-]+)?$/.test(selector) && selector !== "")
        sheet.set(selector, { ...sheet.get(selector), ...gaps });
    }
  }
  return sheet;
}

/** Where an element is set off by a blank line: its tag's default, then the message's sheet, then its own style. */
function gapsOf(el: El, style: Map<string, string>, sheet: Sheet): Gaps {
  if (!SPACED.has(el.name)) return {};
  const classes = (el.attrs.class ?? "").toLowerCase().split(/\s+/);
  return Object.assign(
    { before: true, after: true },
    sheet.get(el.name),
    ...classes.map((c) => sheet.get(`.${c}`)),
    ...classes.map((c) => sheet.get(`${el.name}.${c}`)),
    gapsIn(style),
  ) as Gaps;
}

// ── colours ─────────────────────────────────────────────────────────────

/** The CSS colour names mail uses, as hex (`<font color="red">`). */
const NAMED_COLORS: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  red: "#ff0000",
  darkred: "#8b0000",
  maroon: "#800000",
  orange: "#ffa500",
  darkorange: "#ff8c00",
  yellow: "#ffff00",
  gold: "#ffd700",
  green: "#008000",
  darkgreen: "#006400",
  lime: "#00ff00",
  olive: "#808000",
  teal: "#008080",
  blue: "#0000ff",
  navy: "#000080",
  darkblue: "#00008b",
  purple: "#800080",
  violet: "#ee82ee",
  magenta: "#ff00ff",
  fuchsia: "#ff00ff",
  pink: "#ffc0cb",
  hotpink: "#ff69b4",
  deeppink: "#ff1493",
  brown: "#a52a2a",
  chocolate: "#d2691e",
};

function rgbOf(value: string): [number, number, number] | null {
  const lower = value.trim().toLowerCase();
  const v = NAMED_COLORS[lower] ?? lower;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v)?.[1];
  if (hex !== undefined) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [
      number,
      number,
      number,
    ];
  }
  const fn = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(v);
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3])];
  return null;
}

type Hsl = [hue: number, saturation: number, lightness: number];

function hslOf([r, g, b]: [number, number, number]): Hsl {
  const [rr, gg, bb] = [r / 255, g / 255, b / 255];
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h =
    max === rr
      ? ((gg - bb) / d + 6) % 6
      : max === gg
        ? (bb - rr) / d + 2
        : (rr - gg) / d + 4;
  return [h * 60, s, l];
}

/** The chromatic tokens (gray is read from saturation alone). */
const TOKEN_HSL = Object.entries(EMAIL_TEXT_COLORS)
  .filter(([token]) => token !== "gray")
  .map(
    ([token, hex]) =>
      [token as Exclude<ColorToken, "default">, hslOf(rgbOf(hex)!)] as const,
  );

/**
 * A colour as the nearest text-colour token, by hue first (a sender's pure
 * #d00 is red, though far from our muted red in RGB), or `default` for what
 * reads as plain text: near black, a very light colour, an unparsed value.
 * What has next to no colour is a grey — a site's text is often a tinted one
 * (`#1f2937`) — and a grey is `gray` at middle lightness, else plain text.
 */
export function nearestColorToken(value: string): ColorToken {
  const rgb = rgbOf(value);
  if (rgb === null) return "default";
  const [h, s, l] = hslOf(rgb);
  if (l < 0.15 || l > 0.9) return "default";
  const chroma = (Math.max(...rgb) - Math.min(...rgb)) / 255;
  if (chroma < 0.155) return l < 0.35 || l > 0.75 ? "default" : "gray";
  let best: ColorToken = "default";
  let bestDistance = Infinity;
  for (const [token, [th, ts, tl]] of TOKEN_HSL) {
    const dh = Math.min(Math.abs(h - th), 360 - Math.abs(h - th));
    const d = dh / 60 + Math.abs(s - ts) * 0.5 + Math.abs(l - tl) * 1.5;
    if (d < bestDistance) {
      best = token;
      bestDistance = d;
    }
  }
  return best;
}

// ── the walk ────────────────────────────────────────────────────────────

/** What an element passes down: its formatting, and the message's sheet. */
interface Inline {
  sheet: Sheet;
  marks: ReadonlySet<Mark>;
  link?: string;
  color?: ColorToken;
  /** What is drawn as written (`white-space`): nothing, the newlines, or the spaces too. */
  kept: "nothing" | "newlines" | "all";
  /** How many lists it is in. */
  listDepth: number;
  /** In a Word list paragraph, whose drawn marker is not its text. */
  inWordItem: boolean;
}

/** A link a recipient may follow: web and mail addresses only. */
function safeHref(href: string | undefined): string | undefined {
  // As a browser reads an address: no newline or tab in it counts.
  const h = href?.replace(/[\t\r\n]/g, "").trim();
  return h !== undefined && /^(https?:|mailto:)/i.test(h) ? h : undefined;
}

function inlineOf(el: El, style: Map<string, string>, outer: Inline): Inline {
  const marks = new Set(outer.marks);
  let { link, color, kept } = outer;
  const space = style.get("white-space-collapse") ?? style.get("white-space");
  if (space !== undefined && !/^(inherit|unset|revert)/.test(space))
    kept = /^(pre-line|preserve-breaks)/.test(space)
      ? "newlines"
      : /^(pre|break-spaces)/.test(space)
        ? "all"
        : "nothing";
  const tagMark = MARK_TAGS[el.name];
  if (tagMark) marks.add(tagMark);
  const weight = style.get("font-weight");
  if (weight !== undefined) {
    if (/^(bold|bolder|[6-9]00)$/.test(weight)) marks.add("bold");
    else if (/^(normal|lighter|[1-4]00)$/.test(weight)) marks.delete("bold");
  }
  const fontStyle = style.get("font-style");
  if (fontStyle === "italic" || fontStyle === "oblique") marks.add("italic");
  else if (fontStyle === "normal") marks.delete("italic");
  const decoration =
    style.get("text-decoration") ?? style.get("text-decoration-line");
  const underlined = decoration?.includes("underline") ?? false;
  if (decoration?.includes("line-through")) marks.add("strikethrough");
  if (el.name === "a") {
    link = safeHref(el.attrs.href);
    // A link's own colour and underline are the sender's link style, not
    // formatting written.
    return { ...outer, marks, link, kept };
  }
  // Google Docs writes that link style on a span inside the link.
  if (outer.link !== undefined && underlined && style.has("color"))
    return { ...outer, marks, kept };
  if (underlined) marks.add("underline");
  const written =
    style.get("color") ?? (el.name === "font" ? el.attrs.color : undefined);
  // `inherit` and its kin keep the colour around it.
  if (
    written !== undefined &&
    !/^(inherit|currentcolor|initial|unset|revert)$/i.test(written.trim())
  )
    color = nearestColorToken(written);
  return { ...outer, marks, link, color, kept };
}

function runOf(text: string, inline: Inline): TextRun {
  const run: TextRun = { text };
  const marks = MARK_ORDER.filter((m) => inline.marks.has(m));
  if (marks.length > 0) run.marks = marks;
  if (inline.color !== undefined && inline.color !== "default")
    run.color = inline.color;
  if (inline.link !== undefined) run.link = inline.link;
  return run;
}

const textBlock = (runs: RichText): SerializedBlock => ({
  type: "text",
  data: { text: runs },
  expanded: true,
  children: [],
});

const isListItem = (b: SerializedBlock | undefined): b is SerializedBlock =>
  b?.type === "bulleted-list" || b?.type === "numbered-list";

const isEmptyText = (b: SerializedBlock | undefined) =>
  b !== undefined &&
  b.type === "text" &&
  ((b.data as { text?: RichText }).text ?? []).length === 0;

/**
 * Where the walk writes: the blocks of one container (the document, a quote,
 * a list item's children) and the line being gathered. A list item's first
 * line is its own text (`head`), the lines after it its children.
 */
class Frame {
  line: TextRun[] | null = null;
  /** A blank line is owed before the next block (a spaced block ended or starts). */
  gap = false;
  /** The last thing drawn is a kept newline: another one is a blank line, not the source's. */
  private broken = false;
  constructor(
    readonly blocks: SerializedBlock[],
    readonly spaced: boolean,
    private head: SerializedBlock | null = null,
  ) {}

  /** Appends a block, after the blank line owed if any. */
  push(block: SerializedBlock): void {
    if (this.gap && this.spaced) {
      if (
        this.blocks.length > 0 &&
        !isEmptyText(this.blocks.at(-1)) &&
        !isEmptyText(block)
      )
        this.blocks.push(textBlock([]));
    }
    this.gap = false;
    this.blocks.push(block);
  }

  text(text: string, inline: Inline): void {
    // Between two blocks, newlines are the source's own.
    const betweenBlocks =
      this.line === null &&
      !this.broken &&
      text.includes("\n") &&
      text.trim() === "";
    if (inline.kept === "nothing" || betweenBlocks) {
      this.collapsed(text, inline);
      return;
    }
    text.split(/\r\n?|\n/).forEach((part, i) => {
      if (i > 0) {
        this.lineBreak();
        this.broken = true;
      }
      if (inline.kept === "newlines") this.collapsed(part, inline);
      // A kept space is a non-breaking one until `flush`, so none collapses.
      else if (part !== "")
        (this.line ??= []).push(
          runOf(
            part.replace(/\t/g, "    ").replace(/[ \f]/g, "\u00a0"),
            inline,
          ),
        );
    });
  }

  private collapsed(text: string, inline: Inline): void {
    let t = text.replace(/[ \t\n\r\f]+/g, " ");
    const prev = this.line?.at(-1)?.text;
    if (this.line === null || prev === undefined || prev.endsWith(" "))
      t = t.replace(/^ /, "");
    if (t === "") return;
    (this.line ??= []).push(runOf(t, inline));
  }

  /**
   * Ends the line being gathered. A line of collapsible whitespace is no
   * line; one of non-breaking spaces only is a blank line (`<p>&nbsp;</p>`,
   * how Outlook writes one). A non-breaking space is a space in the text.
   */
  flush(): void {
    this.broken = false;
    const line = this.line;
    this.line = null;
    if (line === null) return;
    const last = line.at(-1)!;
    last.text = last.text.replace(/ +$/, "");
    if (line.every((r) => /^[ \u00a0]*$/.test(r.text))) {
      if (line.some((r) => r.text.includes("\u00a0"))) this.lineBreak();
      return;
    }
    for (const r of line) r.text = r.text.replace(/\u00a0/g, " ");
    const runs = coalesce(line);
    if (this.head !== null) {
      (this.head.data as { text: RichText }).text = runs;
      this.head = null;
      return;
    }
    this.push(textBlock(runs));
  }

  /** A `<br>`: ends the line, or — with none gathered — is a blank line itself. */
  lineBreak(): void {
    if (this.line !== null) this.flush();
    else if (this.head !== null) this.head = null;
    else this.push(textBlock([]));
  }

  /** Starts a block of its own: the line before it ends, the list item's head is given up. */
  block(block: SerializedBlock): void {
    this.flush();
    this.head = null;
    this.push(block);
  }

  /**
   * Starts a list item said to be `level` deep (1 is a list of this container)
   * by what is not its nesting: Word's `mso-list`, an `aria-level`. It joins
   * the items before it as deep as they go.
   */
  item(item: SerializedBlock, level: number): void {
    this.flush();
    let into = this.blocks;
    for (let l = 1; l < level && isListItem(into.at(-1)); l++)
      into = into.at(-1)!.children;
    if (into === this.blocks) {
      this.block(item);
      return;
    }
    this.head = null;
    this.gap = false;
    into.push(item);
  }
}

/** The text of a `<pre>`, as written (a `<br>` a newline). */
function preText(nodes: readonly Node[]): string {
  return nodes
    .map((n) =>
      n.kind === "text"
        ? n.text
        : n.name === "br"
          ? "\n"
          : SKIPPED.has(n.name)
            ? ""
            : preText(n.children),
    )
    .join("");
}

/** A Word list paragraph's marker as drawn (`·`, `1.`, `a)`), or null without one. */
function wordMarker(nodes: readonly Node[]): string | null {
  for (const n of nodes) {
    if (n.kind === "text") continue;
    const marker = isWordMarker(styleOf(n))
      ? markerText(n)
      : wordMarker(n.children);
    if (marker !== null) return marker;
  }
  return null;
}

const isWordMarker = (style: Map<string, string>) =>
  style.get("mso-list") === "ignore";
const markerText = (el: El) => preText(el.children).trim();

/** Whether a drawn marker counts (`1.`, `a)`, `(iv)`, `1.2`): Word says it no other way in the item itself. */
const isOrdinal = (marker: string) =>
  /^\(?[a-z\d]+(\.[a-z\d]+)*[.)]$|^\d+(\.\d+)*$/i.test(marker);

/** One list item, its first line its text and the rest its children. */
function walkItem(
  type: SerializedBlock["type"],
  level: number,
  nodes: readonly Node[],
  frame: Frame,
  inline: Inline,
): void {
  const item: SerializedBlock = {
    type,
    data: { text: [] },
    expanded: true,
    children: [],
  };
  frame.item(item, level);
  const sub = new Frame(item.children, false, item);
  walk(nodes, sub, inline);
  sub.flush();
  trimEnd(item.children);
}

/** The deepest level an item can say it is: Word's own limit. Nesting is walked by recursion, so it is bounded. */
const MAX_LEVEL = 9;

/** How much deeper than its `<li>` an item says it is, from 1: Word for the web writes each item as a list of its own. */
const levelOf = (li: El, depth: number) =>
  Math.max(
    1,
    Math.min(
      MAX_LEVEL,
      Number(li.attrs["aria-level"] ?? li.attrs["data-aria-level"] ?? depth),
    ) -
      depth +
      1 || 1,
  );

/** The text of blocks, theirs and their children's, in order. */
function textsOf(blocks: readonly SerializedBlock[]): RichText[] {
  return blocks.flatMap((b) => {
    const { text, code } = b.data as { text?: RichText; code?: string };
    const own = text ?? (code ? [{ text: code.replace(/\s+/g, " ") }] : []);
    return [...(own.length > 0 ? [own] : []), ...textsOf(b.children)];
  });
}

/** Trailing blank lines out of a container. */
function trimEnd(blocks: SerializedBlock[]): SerializedBlock[] {
  while (isEmptyText(blocks.at(-1))) blocks.pop();
  return blocks;
}

function walk(nodes: readonly Node[], frame: Frame, inline: Inline): void {
  for (const node of nodes) {
    if (node.kind === "text") {
      frame.text(node.text, inline);
      continue;
    }
    const el = node;
    if (SKIPPED.has(el.name)) continue;
    const style = styleOf(el);
    if (hidden(style)) continue;
    const gaps = gapsOf(el, style, inline.sheet);
    const inner = inlineOf(el, style, inline);
    if (isWordMarker(style)) {
      // Not a list item's (a numbered heading's): the number is only here.
      if (!inline.inWordItem) frame.text(`${markerText(el)} `, inline);
      continue;
    }
    const wordLevel =
      el.name === "p" || el.name === "div"
        ? /\blevel(\d+)/.exec(style.get("mso-list") ?? "")?.[1]
        : undefined;
    // In a real list, its item is the list's.
    if (wordLevel !== undefined && inline.listDepth === 0) {
      frame.flush();
      // Items of one list follow each other, whatever their margins.
      frame.gap =
        !isListItem(frame.blocks.at(-1)) && (frame.gap || !!gaps.before);
      walkItem(
        isOrdinal(wordMarker(el.children) ?? "")
          ? "numbered-list"
          : "bulleted-list",
        Math.min(MAX_LEVEL, Number(wordLevel)),
        el.children,
        frame,
        { ...inner, listDepth: 1, inWordItem: true },
      );
      if (gaps.after) frame.gap = true;
      continue;
    }
    if (el.name === "br") {
      frame.lineBreak();
      continue;
    }
    if (el.name === "hr") {
      frame.block({ type: "divider", data: {}, expanded: true, children: [] });
      continue;
    }
    if (el.name === "pre") {
      frame.flush();
      if (gaps.before) frame.gap = true;
      frame.block({
        type: "code-block",
        data: {
          code: preText(el.children).replace(/^\n/, "").replace(/\n$/, ""),
        },
        expanded: true,
        children: [],
      });
      if (gaps.after) frame.gap = true;
      continue;
    }
    const heading = HEADINGS[el.name];
    if (heading !== undefined) {
      frame.flush();
      if (gaps.before) frame.gap = true;
      const runs: SerializedBlock[] = [];
      const sub = new Frame(runs, false);
      walk(el.children, sub, {
        ...inner,
        marks: new Set([...inner.marks].filter((m) => m !== "bold")),
      });
      sub.flush();
      const text = textsOf(runs);
      if (text.length > 0)
        frame.block({
          type: heading,
          data: {
            text: coalesce(
              text.flatMap((t, i) => (i === 0 ? t : [{ text: " " }, ...t])),
            ),
          },
          expanded: true,
          children: [],
        });
      if (gaps.after) frame.gap = true;
      continue;
    }
    if (el.name === "ul" || el.name === "ol") {
      frame.flush();
      if (gaps.before) frame.gap = true;
      const type = el.name === "ul" ? "bulleted-list" : "numbered-list";
      const depth = inline.listDepth + 1;
      const inList: Inline = { ...inner, listDepth: depth };
      for (const child of el.children) {
        if (child.kind === "text") {
          if (child.text.trim() !== "")
            frame.block({
              type,
              data: {
                text: [{ text: child.text.trim().replace(/\s+/g, " ") }],
              },
              expanded: true,
              children: [],
            });
          continue;
        }
        if (SKIPPED.has(child.name) || hidden(styleOf(child))) continue;
        // A list written straight inside its parent list (Gmail's editor:
        // `<ul><li>a</li><ul>…</ul></ul>`) nests under the item before it.
        const previous = frame.blocks.at(-1);
        if (
          (child.name === "ul" || child.name === "ol") &&
          previous?.type === type
        ) {
          const sub = new Frame(previous.children, false);
          walk([child], sub, inList);
          sub.flush();
          trimEnd(previous.children);
          continue;
        }
        walkItem(
          type,
          child.name === "li" ? levelOf(child, depth) : 1,
          child.name === "li" ? child.children : [child],
          frame,
          inlineOf(child, styleOf(child), inList),
        );
      }
      if (gaps.after) frame.gap = true;
      continue;
    }
    // An item copied without its list.
    if (el.name === "li") {
      walkItem("bulleted-list", levelOf(el, 1), el.children, frame, {
        ...inner,
        listDepth: 1,
      });
      continue;
    }
    if (el.name === "blockquote") {
      frame.flush();
      if (gaps.before) frame.gap = true;
      const children: SerializedBlock[] = [];
      const sub = new Frame(children, true);
      walk(el.children, sub, inner);
      sub.flush();
      trimEnd(children);
      while (isEmptyText(children[0])) children.shift();
      if (children.length > 0)
        frame.block({ type: "quote", data: {}, expanded: true, children });
      if (gaps.after) frame.gap = true;
      continue;
    }
    if (BLOCKS.has(el.name)) {
      frame.flush();
      if (gaps.before) frame.gap = true;
      walk(el.children, frame, inner);
      frame.flush();
      if (gaps.after) frame.gap = true;
      continue;
    }
    walk(el.children, frame, inner);
  }
}

/**
 * An email's HTML as a document forest (`parseDocument`'s shape, document
 * blocks only): what `forestToEmailHtml` writes reads back as the forest it
 * was written from, and any other sender's HTML as the closest document —
 * see the header of this file for what is kept.
 */
export function emailHtmlToForest(html: string): SerializedBlock[] {
  const blocks: SerializedBlock[] = [];
  const frame = new Frame(blocks, true);
  const { root, sheet } = parseTree(html);
  walk(root.children, frame, {
    sheet,
    marks: new Set(),
    kept: "nothing",
    listDepth: 0,
    inWordItem: false,
  });
  frame.flush();
  trimEnd(blocks);
  while (isEmptyText(blocks[0])) blocks.shift();
  return blocks;
}
