// The readers that run INSIDE a measured document (the mock's iframe, the
// app's): installed once per document as `window.__pmKit` by `installPageKit`
// (a serialized function — self-contained, no imports, no closures over this
// module), then called by the measuring and coverage passes. One copy of each
// rule — what counts as drawn, visible, an icon, a painted box — so a part's
// children and the mock's coverage can never disagree about what is there.

import type { ChildItem, ChildReading, IconReading } from "./children";
import type { RawColor } from "./values";

/** What the kit offers the passes that call it. */
export interface PageKit {
  color(css: string): RawColor;
  /**
   * Its ::before / ::after can draw: they lie outside its box, so an owner
   * with no box of its own (a 0×0 anchor holding a dot) keeps them while its
   * CSS lets it draw and no ancestor clips its place away.
   */
  pseudoShown(el: Element): boolean;
  /** Its CSS lets it draw (display, visibility, opacity): says nothing of where its box lands. */
  visible(el: Element): boolean;
  /**
   * Some pixel of it reaches the screen: `visible`, and some part of its box
   * is left by every ancestor that clips it (an `overflow: hidden` pane at
   * zero width, the document's own extent), and — where that part is in the
   * viewport — not covered whole by another element that paints (a few
   * points hit-tested, never every pixel). What scrolling reaches counts: a
   * scroller clips to its scrolled extent, and a part outside the viewport
   * is not hit-tested. Coverage's definition of drawn; `pointOf` aims at the
   * same clipped box.
   */
  onScreen(el: Element): boolean;
  /** It paints a box a person can see; given the element, a fill equal to the one under it does not count. */
  paintsBox(cs: CSSStyleDeclaration, el?: Element): boolean;
  /** The element drawing an element's words (its first non-icon text run's parent); null = none. */
  wordsOf(el: Element): Element | null;
  /** An element's drawn children; each one's element passed to `cover` when given. */
  readChildren(
    el: Element,
    cover: ((el: Element) => void) | null,
  ): ChildReading;
  /** What an element draws by itself (its own text runs, an icon, a painted box, …); empty = a wrapper. */
  drawsOf(el: Element): string[];
  /** An element's structural kind: its ancestry as `tag.class` steps (the key), and its last three (for a reader). */
  kindOf(el: Element): { key: string; display: string };
  describe(el: Element): string;
  /**
   * The px a `line-height: normal` comes to for the words `el` draws: the
   * height of one line of those words in that font (a hidden inline-block
   * probe holding them), so `normal` compares as the number the browser lays
   * out, never as a word.
   */
  normalLineHeight(el: Element): number;
  /**
   * Where a pointer reaches `el`: scrolled to the centre, the centre of its
   * part in the viewport — or why it cannot (another element on top, no
   * pointer events). Returned as data, never a stamp on `el`: a page that
   * remounts it (the Jukebox mock's sidebar, 4×/s) drops a stamp before the
   * click lands, and whatever it draws in its place is what a person's
   * pointer would reach.
   */
  pointOf(el: Element): { x: number; y: number } | { blocked: string };
  /**
   * The text runs an element draws itself (its own visible, inked text
   * nodes), each read as words or as one glyph: an icon font's ligature
   * (`icon` set), or a run of symbols with no letter or digit (`⌂`, `▶`,
   * `≡` — a mock's stand-in glyph; `icon` null, `symbol` true).
   */
  ownRuns(
    el: Element,
  ): { text: string; icon: IconReading | null; symbol: boolean }[];
  /** An svg icon as the app's `<Icon>` draws it (glyph, style, fill, weight, size). */
  svgIcon(svg: Element): IconReading;
}

export const MAX_CHILDREN_IN_PAGE = 24;

/** Runs IN the frame: define `window.__pmKit` (once per document). */
export function installPageKit(maxChildren: number): void {
  const w = window as unknown as { __pmKit?: PageKit };
  if (w.__pmKit) return;

  const round = (n: number): number => Math.round(n * 100) / 100;

  // Any computed colour (oklab, color-mix results, rgb) through relative
  // colour syntax into `color(srgb r g b / a)` floats — no canvas round-trip,
  // which loses precision at low alpha.
  const color = (css: string): RawColor => {
    const probe = document.createElement("span");
    probe.style.display = "none";
    document.documentElement.appendChild(probe);
    probe.style.color = `color(from ${css} srgb r g b / alpha)`;
    const out = getComputedStyle(probe).color;
    probe.remove();
    let m =
      /^color\(srgb ([\d.e+-]+) ([\d.e+-]+) ([\d.e+-]+)(?: \/ ([\d.e+-]+))?\)$/.exec(
        out,
      );
    if (m) {
      return {
        css,
        rgba: [
          Number(m[1]) * 255,
          Number(m[2]) * 255,
          Number(m[3]) * 255,
          m[4] === undefined ? 1 : Number(m[4]),
        ],
      };
    }
    m = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(
      css,
    );
    if (m) {
      return {
        css,
        rgba: [
          Number(m[1]),
          Number(m[2]),
          Number(m[3]),
          m[4] === undefined ? 1 : Number(m[4]),
        ],
      };
    }
    return { css, rgba: null };
  };
  // Memoized: a computed colour string always resolves the same, and the
  // on-screen hit test asks it of every element over a tested point.
  const clearMemo = new Map<string, boolean>();
  const clear = (css: string): boolean => {
    let c = clearMemo.get(css);
    if (c === undefined) {
      c = color(css).rgba?.[3] === 0;
      clearMemo.set(css, c);
    }
    return c;
  };

  const splitTop = (css: string): string[] => {
    const out: string[] = [];
    let depth = 0;
    let cur = "";
    for (const ch of css) {
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        out.push(cur);
        cur = "";
      } else cur += ch;
    }
    out.push(cur);
    return out.map((l) => l.trim()).filter((l) => l !== "");
  };
  const shadowVisible = (css: string): boolean =>
    css !== "none" &&
    splitTop(css).some((layer) => {
      const fn = /[a-z-]+\([^()]*\)/i.exec(layer);
      if (/\btransparent\b/.test(layer)) return false;
      return fn ? !clear(fn[0]) : true;
    });

  // A `display: contents` wrapper has no box, so checkVisibility calls it
  // hidden — but its children draw. It is as visible as the nearest boxed
  // ancestor (whose check sees every ancestor's opacity and visibility) and
  // its own `visibility`: a contents element inside an `opacity: 0` caption
  // draws nothing at rest.
  const visible = (el: Element): boolean => {
    if (getComputedStyle(el).display !== "contents")
      return el.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      });
    if (getComputedStyle(el).visibility !== "visible") return false;
    const parent = el.parentElement;
    return parent === null || visible(parent);
  };

  const SIDES = ["Top", "Right", "Bottom", "Left"] as const;
  // The fill under an element: its nearest ancestor's that is not clear.
  const backdropOf = (el: Element): RawColor | null => {
    for (let e = el.parentElement; e; e = e.parentElement) {
      const bg = getComputedStyle(e).backgroundColor;
      if (!clear(bg)) return color(bg);
    }
    return null;
  };
  // An opaque fill the same as the fill under it draws nothing a person can
  // see (an app's nested full-pane surfaces): not a painted box.
  const visibleFill = (bg: string, el: Element | undefined): boolean => {
    if (clear(bg)) return false;
    if (el === undefined) return true;
    const own = color(bg).rgba;
    const under = backdropOf(el)?.rgba;
    if (!own || !under || own[3] < 1 || under[3] < 1) return true;
    return own.some((v, i) => Math.abs(v - (under[i] ?? 0)) > 0.5);
  };
  const paintsBox = (cs: CSSStyleDeclaration, el?: Element): boolean =>
    visibleFill(cs.backgroundColor, el) ||
    cs.backgroundImage !== "none" ||
    SIDES.some(
      (s) =>
        parseFloat(cs.getPropertyValue(`border-${s.toLowerCase()}-width`)) >
          0 &&
        cs.getPropertyValue(`border-${s.toLowerCase()}-style`) !== "none" &&
        !clear(cs.getPropertyValue(`border-${s.toLowerCase()}-color`)),
    ) ||
    shadowVisible(cs.boxShadow);

  const ICON_FONT = /material|icon|symbol/i;
  /** A text run that is one glyph of an icon font: a ligature name drawn as one shape. */
  const isGlyph = (text: string, parent: Element, box: DOMRect): boolean => {
    if (/\s/.test(text) || text.length < 3) return false;
    const cs = getComputedStyle(parent);
    const em = parseFloat(cs.fontSize);
    return (
      (text.length >= 4 && box.width <= 1.5 * em) ||
      (ICON_FONT.test(cs.fontFamily) && box.width <= 1.5 * em)
    );
  };
  const textBox = (n: Text): DOMRect => {
    const range = document.createRange();
    range.selectNodeContents(n);
    return range.getBoundingClientRect();
  };
  // How far a font's baseline sits below the top of its text box: a text
  // range's box is the font's content area (ascent over descent), so its top
  // plus the font's ascent is where the words stand. Read off the font as
  // drawn (canvas metrics of the same computed font), never off a probe
  // element put in the page.
  const ascentCanvas = document.createElement("canvas").getContext("2d");
  const ascentOf = (cs: CSSStyleDeclaration): number => {
    if (!ascentCanvas)
      throw new Error("page-kit: no 2d canvas to read a font's ascent");
    // A font string the canvas cannot parse is ignored, keeping the font
    // before it: set a sentinel first, so a refused one is seen, not read
    // as the sentinel's ascent.
    ascentCanvas.font = "1px monospace";
    const sentinel = ascentCanvas.font;
    const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    ascentCanvas.font = font;
    if (ascentCanvas.font === sentinel) {
      throw new Error(`page-kit: the canvas refused the font "${font}"`);
    }
    return ascentCanvas.measureText("0").fontBoundingBoxAscent;
  };

  // The first run holding a letter or digit: a symbol run before it (the
  // mock's "♪" logo, a "⌂" nav glyph) is drawn in whatever fallback font has
  // that one glyph (Helvetica, Menlo, Hiragino), so reading type off it
  // measured the symbol, not the words. A part drawing only symbols reads its
  // first symbol run.
  const WORDY = /[\p{L}\p{N}]/u;
  const wordsOf = (el: Element): Element | null => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let firstSymbols: Element | null = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? "").trim();
      const parent = n.parentElement;
      if (text === "" || !parent || !visible(parent)) continue;
      const box = textBox(n as Text);
      if (box.width === 0 || box.height === 0) continue;
      if (isGlyph(text, parent, box)) continue;
      if (WORDY.test(text)) return parent;
      firstSymbols ??= parent;
    }
    return firstSymbols;
  };

  const describe = (el: Element): string =>
    `${el.tagName.toLowerCase()}${[...el.classList]
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join("")}`;

  // A probe, not canvas metrics: the normal line height is the used font's
  // ascent + descent + line gap (canvas reads no line gap), over every font
  // the words fall back to — which only laying the same words out says.
  const normalLineHeight = (el: Element): number => {
    const cs = getComputedStyle(el);
    const probe = document.createElement("span");
    // One line of the words: inner newlines of hand-written HTML collapsed.
    const text = (el.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 64);
    probe.textContent = text === "" ? "Hg" : text;
    const st = probe.style;
    st.position = "absolute";
    st.visibility = "hidden";
    st.display = "inline-block";
    st.whiteSpace = "nowrap";
    st.left = "-10000px";
    st.top = "0";
    st.padding = "0";
    st.border = "0";
    st.fontFamily = cs.fontFamily;
    st.fontSize = cs.fontSize;
    st.fontWeight = cs.fontWeight;
    st.fontStyle = cs.fontStyle;
    st.fontStretch = cs.fontStretch;
    st.fontVariationSettings = cs.fontVariationSettings;
    st.fontFeatureSettings = cs.fontFeatureSettings;
    st.lineHeight = "normal";
    // The element's language picks the fallback fonts (CJK) as its own.
    const lang = el.closest("[lang]")?.getAttribute("lang");
    if (lang) probe.lang = lang;
    document.documentElement.appendChild(probe);
    const h = probe.getBoundingClientRect().height;
    probe.remove();
    return round(h);
  };

  const glyphIcon = (text: string, parent: Element): IconReading => {
    const cs = getComputedStyle(parent);
    const first = (cs.fontFamily.split(",")[0] ?? "")
      .trim()
      .replace(/^["']|["']$/g, "")
      .toLowerCase();
    let style = "(unknown)";
    const sym = /^material symbols(?: (outlined|rounded|sharp))?/.exec(first);
    const ico = /^material icons(?: (outlined|round|sharp|two tone))?/.exec(
      first,
    );
    if (sym) {
      style = `material ${sym[1] === "rounded" ? "rounded" : sym[1] === "sharp" ? "sharp" : "default"}`;
    } else if (ico) {
      style = `material ${ico[1] === "round" ? "rounded" : ico[1] === "sharp" ? "sharp" : "default"}`;
    }
    const fvs = cs.fontVariationSettings;
    const fill = /"FILL"\s+([\d.]+)/.exec(fvs);
    const wght = /"wght"\s+([\d.]+)/.exec(fvs);
    return {
      glyph: text.replace(/_/g, "-"),
      style,
      fill:
        style === "(unknown)"
          ? "(unknown)"
          : // Classic Material Icons has no FILL axis: every family but Outlined draws filled.
            ico
            ? ico[1] === "outlined"
              ? "outline"
              : "filled"
            : fill && Number(fill[1]) >= 0.5
              ? "filled"
              : "outline",
      weight: wght ? Number(wght[1]) : Number(cs.fontWeight),
      size: round(parseFloat(cs.fontSize)),
    };
  };

  // An <Icon>: `<svg data-icon="<name>">` holding `<use href="#ms-<shape>-<fill>-<weight>-<name>">`
  // (a Material style), `#lucide-…` / `#lucide-active-…`, or a family glyph.
  const svgIcon = (svg: Element): IconReading => {
    const r = svg.getBoundingClientRect();
    const href =
      svg.querySelector("use")?.getAttribute("href") ??
      svg.querySelector("use")?.getAttribute("xlink:href") ??
      "";
    const ms =
      /^#msr?-(?:rs\d+-)?(default|rounded|sharp)-(outline|filled)-(\d+)-/.exec(
        href,
      );
    const lucide = /^#lucide(-active)?-/.exec(href);
    const fam = /^#fam(act)?-([a-z0-9]+)-/.exec(href);
    return {
      glyph: svg.getAttribute("data-icon") ?? "(svg)",
      style: ms
        ? `material ${ms[1]}`
        : lucide
          ? "lucide"
          : fam
            ? `family ${fam[2]}`
            : "(unknown)",
      // A line family's active form is its filled drawing.
      fill: ms
        ? (ms[2] ?? "(unknown)")
        : lucide
          ? lucide[1]
            ? "filled"
            : "outline"
          : fam
            ? fam[1]
              ? "filled"
              : "outline"
            : "(unknown)",
      weight: ms ? Number(ms[3]) : 0,
      size: round(Math.max(r.width, r.height)),
    };
  };

  const IMAGE_TAGS = new Set(["img", "picture", "video", "canvas", "iframe"]);
  const CONTROL_TAGS = new Set([
    "input",
    "textarea",
    "select",
    "progress",
    "meter",
  ]);

  const readChildren = (
    el: Element,
    onCover: ((el: Element) => void) | null,
  ): ChildReading => {
    const o = el.getBoundingClientRect();
    const items: ChildItem[] = [];
    let total = 0;
    const at = (r: DOMRect) => ({
      x: round(r.left - o.left),
      y: round(r.top - o.top),
      w: round(r.width),
      h: round(r.height),
    });
    // The ink a child is drawn in: its colour's alpha times every opacity
    // between it and the part (a mock dims its count with `opacity: .7`,
    // an app with a 70% colour — the same ink).
    const ink = (css: string, from: Element): RawColor => {
      const c = color(css);
      let alpha = 1;
      for (let e: Element | null = from; e && e !== el; e = e.parentElement) {
        alpha *= Number(getComputedStyle(e).opacity);
      }
      if (!c.rgba || alpha === 1) return c;
      const [r, g, b, a] = c.rgba;
      return {
        css: `${css} × opacity ${round(alpha)}`,
        rgba: [r, g, b, a * alpha],
      };
    };
    const push = (item: ChildItem, cover: Element): void => {
      total++;
      if (items.length >= maxChildren) return;
      items.push(item);
      if (onCover !== null) onCover(cover);
    };
    const icon = (svg: Element): void => {
      const r = svg.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const reading = svgIcon(svg);
      push(
        {
          kind: "icon",
          label: reading.glyph,
          ...at(r),
          color: ink(getComputedStyle(svg).color, svg),
          icon: reading,
        },
        svg,
      );
    };
    const clipWords = (t: string): string =>
      t.length > 14 ? `${t.slice(0, 13)}…` : t;
    /** The text run being read: the next text node beside it joins it. */
    let run: { item: ChildItem; node: Node; words: string } | null = null;
    const walk = (node: Node): void => {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = (child.textContent ?? "").trim();
          const parent = child.parentElement;
          if (text === "" || !parent || !visible(parent)) continue;
          const box = textBox(child as Text);
          if (box.width === 0 || box.height === 0) continue;
          const cs = getComputedStyle(parent);
          // Drawn in a transparent ink (an unticked box's hidden check): not drawn.
          if (ink(cs.color, parent).rgba?.[3] === 0) continue;
          if (isGlyph(text, parent, box)) {
            const reading = glyphIcon(text, parent);
            push(
              {
                kind: "icon",
                label: reading.glyph,
                ...at(box),
                color: ink(cs.color, parent),
                icon: reading,
              },
              parent,
            );
          } else if (run && run.node === child.previousSibling) {
            // `{n} model` renders as two text nodes: one run of words.
            const r = at(box);
            const it = run.item;
            const right = Math.max(it.x + it.w, r.x + r.w);
            const bottom = Math.max(it.y + it.h, r.y + r.h);
            it.x = Math.min(it.x, r.x);
            it.y = Math.min(it.y, r.y);
            it.w = round(right - it.x);
            it.h = round(bottom - it.y);
            run.words = `${run.words} ${text}`;
            it.label = clipWords(run.words);
            run.node = child;
          } else {
            const item: ChildItem = {
              kind: "text",
              label: clipWords(text),
              ...at(box),
              fontSize: parseFloat(cs.fontSize),
              fontWeight: Number(cs.fontWeight),
              color: ink(cs.color, parent),
              baseline: round(box.top - o.top + ascentOf(cs)),
            };
            push(item, parent);
            run = { item, node: child, words: text };
          }
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        const e = child as Element;
        if (!visible(e)) continue;
        const tag = e.tagName.toLowerCase();
        if (tag === "svg") {
          icon(e);
          continue;
        }
        if (e instanceof SVGElement) continue;
        const r = e.getBoundingClientRect();
        if (IMAGE_TAGS.has(tag)) {
          if (r.width > 0 && r.height > 0) {
            push({ kind: "image", label: tag, ...at(r) }, e);
          }
          continue;
        }
        if (CONTROL_TAGS.has(tag)) {
          if (r.width > 0 && r.height > 0) {
            const type = e.getAttribute("type");
            push(
              {
                kind: "control",
                label: type ? `${tag}[${type}]` : tag,
                ...at(r),
              },
              e,
            );
          }
          continue;
        }
        const cs = getComputedStyle(e);
        if (r.width > 0 && r.height > 0 && paintsBox(cs, e)) {
          push(
            {
              kind: "box",
              label: describe(e),
              ...at(r),
              background: ink(cs.backgroundColor, e),
            },
            e,
          );
          continue;
        }
        walk(e);
      }
    };
    if (el.tagName.toLowerCase() === "svg") icon(el);
    else walk(el);
    return { w: round(o.width), h: round(o.height), items, total };
  };

  const drawsOf = (el: Element): string[] => {
    const tag = el.tagName.toLowerCase();
    const r = el.getBoundingClientRect();
    const sized = r.width > 0 && r.height > 0;
    // The same zero-size rule as readChildren: what it cannot read draws nothing.
    if (tag === "svg") return sized ? ["icon"] : [];
    if (el instanceof SVGElement) return [];
    if (IMAGE_TAGS.has(tag)) return sized ? ["image"] : [];
    if (CONTROL_TAGS.has(tag)) return sized ? ["control"] : [];
    const out: string[] = [];
    if (sized && paintsBox(getComputedStyle(el), el)) {
      out.push("box");
    }
    // Words or a glyph in a transparent ink (an unticked box's hidden check) draw nothing.
    const inked = !clear(getComputedStyle(el).color);
    for (const n of el.childNodes) {
      if (!inked || n.nodeType !== Node.TEXT_NODE) continue;
      const text = (n.textContent ?? "").trim();
      if (text === "") continue;
      const box = textBox(n as Text);
      if (box.width === 0 || box.height === 0) continue;
      const k = isGlyph(text, el, box) ? "icon" : "text";
      if (!out.includes(k)) out.push(k);
    }
    return out;
  };

  const step = (el: Element): string =>
    `${el.tagName.toLowerCase()}${[...el.classList].map((c) => `.${c}`).join("")}`;
  // For a reader: the tag, two classes, and the hook an app element carries
  // (its part, slot or accessible name) — what a mapping entry would name.
  const shortStep = (el: Element): string => {
    const hook =
      el.getAttribute("data-part") ??
      el.getAttribute("data-slot") ??
      el.getAttribute("aria-label");
    return `${describe(el)}${hook === null ? "" : `[${hook.slice(0, 24)}]`}`;
  };
  const kindOf = (el: Element): { key: string; display: string } => {
    const steps: Element[] = [];
    for (
      let e: Element | null = el;
      e && e !== document.body && e !== document.documentElement;
      e = e.parentElement
    ) {
      steps.unshift(e);
    }
    return {
      key: steps.map(step).join(" > "),
      display: steps.slice(-3).map(shortStep).join(" > "),
    };
  };

  // --- on screen -----------------------------------------------------------

  type Box = { left: number; top: number; right: number; bottom: number };
  const empty = (b: Box): boolean => b.right <= b.left || b.bottom <= b.top;
  const meet = (a: Box, b: Box): Box => ({
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  });
  const viewport = (): Box => ({
    left: 0,
    top: 0,
    right: innerWidth,
    bottom: innerHeight,
  });
  // A display:contents element has no box of its own: its contents' is the
  // one it draws in.
  const boxOf = (el: Element): Box => {
    if (getComputedStyle(el).display !== "contents") {
      return el.getBoundingClientRect();
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect();
  };
  // It is the containing block of fixed / absolute descendants whatever its
  // own position (a transform in any spelling, a filter, perspective,
  // containment, or the promise of one through will-change).
  const holdsFixed = (cs: CSSStyleDeclaration): boolean =>
    cs.transform !== "none" ||
    cs.translate !== "none" ||
    cs.rotate !== "none" ||
    cs.scale !== "none" ||
    cs.filter !== "none" ||
    cs.backdropFilter !== "none" ||
    cs.perspective !== "none" ||
    cs.transformStyle === "preserve-3d" ||
    /\b(transform|translate|rotate|scale|filter|perspective)\b/.test(
      cs.willChange,
    ) ||
    /\b(paint|layout|strict|content)\b/.test(cs.contain) ||
    /size/.test(cs.containerType);
  // Overflow clips only a box that holds block content: an inline box (or a
  // table row / group) ignores it, and an svg's own viewport clipping is
  // not a box this reads (its clientWidth is 0).
  const clipsChildren = (a: Element, cs: CSSStyleDeclaration): boolean =>
    !(a instanceof SVGElement) &&
    cs.display !== "inline" &&
    !/^table-(row|row-group|header-group|footer-group|column|column-group)$/.test(
      cs.display,
    ) &&
    (cs.overflowX !== "visible" || cs.overflowY !== "visible");
  // One axis of a clipping ancestor, in viewport px (`scale`: its drawn
  // size over its layout size, for a transformed clipper): its padding box
  // on that axis, and whether it scrolls there (`auto` / `scroll` with room
  // to show something) — `hidden` / `clip`, or a zero-size scroller, only
  // cut.
  const clipAxis = (
    overflow: string,
    from: number,
    size: number,
    scale: number,
  ): { range: [number, number]; scrolls: boolean } | null => {
    if (overflow === "visible") return null;
    return {
      range: [from, from + size * scale],
      scrolls: (overflow === "auto" || overflow === "scroll") && size > 0,
    };
  };
  /**
   * Where `el` lands, against every ancestor that clips it on its
   * containing-block chain (an absolute descendant escapes a static
   * `overflow: hidden` parent; a fixed one escapes everything up to a
   * transform), in viewport coordinates:
   * - `now`: the part of its box shown at the current scroll positions;
   * - `reach`: empty when no scrolling shows any of it. A scroller stands in
   *   for what it scrolls — the content it holds is reachable (either way:
   *   a reversed flow scrolls up or left), so from there up the chain the
   *   scroller's own box is what the clips above judge. The document is the
   *   last scroller (the viewport, for a fixed element nothing holds).
   */
  const shownBox = (el: Element): { now: Box; reach: Box } => {
    let now = boxOf(el);
    let reach = now;
    let position = getComputedStyle(el).position;
    for (
      let a = el.parentElement;
      // A zero-size box (a 0×0 anchor) is walked on: only a box an ancestor
      // cut past nothing ends the walk.
      a &&
      a !== document.documentElement &&
      reach.right >= reach.left &&
      reach.bottom >= reach.top;
      a = a.parentElement
    ) {
      const cs = getComputedStyle(a);
      if (cs.display === "contents") continue;
      const holds =
        position === "fixed"
          ? holdsFixed(cs)
          : position === "absolute"
            ? cs.position !== "static" || holdsFixed(cs)
            : true;
      if (!holds) continue;
      position = cs.position;
      if (!clipsChildren(a, cs)) continue;
      const r = a.getBoundingClientRect();
      const he = a as HTMLElement;
      const sx = he.offsetWidth > 0 ? r.width / he.offsetWidth : 1;
      const sy = he.offsetHeight > 0 ? r.height / he.offsetHeight : 1;
      const x = clipAxis(
        cs.overflowX,
        r.left + a.clientLeft * sx,
        a.clientWidth,
        sx,
      );
      const y = clipAxis(
        cs.overflowY,
        r.top + a.clientTop * sy,
        a.clientHeight,
        sy,
      );
      const [left, right] = x?.range ?? [-Infinity, Infinity];
      const [top, bottom] = y?.range ?? [-Infinity, Infinity];
      now = meet(now, { left, top, right, bottom });
      reach = {
        left: x?.scrolls ? left : Math.max(reach.left, left),
        right: x?.scrolls ? right : Math.min(reach.right, right),
        top: y?.scrolls ? top : Math.max(reach.top, top),
        bottom: y?.scrolls ? bottom : Math.min(reach.bottom, bottom),
      };
    }
    if (position === "fixed") {
      return { now: meet(now, viewport()), reach: meet(reach, viewport()) };
    }
    const root = document.documentElement;
    const page = {
      left: -scrollX,
      top: -scrollY,
      right: -scrollX + Math.max(root.scrollWidth, innerWidth),
      bottom: -scrollY + Math.max(root.scrollHeight, innerHeight),
    };
    return { now: meet(now, page), reach: meet(reach, page) };
  };
  const alphaMemo = new Map<string, number>();
  const alphaOf = (css: string): number => {
    let a = alphaMemo.get(css);
    if (a === undefined) {
      const rgba = color(css).rgba;
      if (!rgba) throw new Error(`page-kit: cannot read the colour "${css}"`);
      a = rgba[3];
      alphaMemo.set(css, a);
    }
    return a;
  };
  // An element hides what is under it where it paints an opaque fill with
  // nothing see-through above it on the way to `stop`: a dimming backdrop,
  // a fading layer, a transparent picture (an svg, a png avatar, a canvas)
  // hide nothing.
  const hides = (
    e: Element,
    cs: CSSStyleDeclaration,
    stop: Element,
  ): boolean => {
    const tag = e.tagName.toLowerCase();
    if (
      tag !== "video" &&
      tag !== "iframe" &&
      alphaOf(cs.backgroundColor) < 1
    ) {
      return false;
    }
    for (let o: Element | null = e; o && o !== stop; o = o.parentElement) {
      if (Number(getComputedStyle(o).opacity) < 1) return false;
    }
    return true;
  };
  /**
   * At (x, y), something is drawn over `el`'s own paint: an element on the
   * path from the hit up to the ancestor it shares with `el` hides what is
   * under it (`hides`). A hit on `el` or an ancestor (what shows through it)
   * covers nothing, nor does a transparent layer (a stretched click target).
   * Inside `el`, only a child filling all of `el`'s shown box covers it (a
   * frame its body fills shows nothing of itself): children leaving gaps (a
   * grid drawing its lines with a gap over its background) leave it seen.
   * null: no answer at that point (the hit test found nothing: Chromium
   * rounds a point half a pixel from the viewport's edge out of it).
   */
  const coveredAt = (
    el: Element,
    shown: Box,
    inScroller: boolean,
    x: number,
    y: number,
  ): boolean | null => {
    const hit = document.elementFromPoint(x, y);
    if (hit === null) return null;
    const inside = el.contains(hit);
    // Scrolling moves it from under what is drawn over it now (a sticky
    // header, a fixed bar): only a child that fills it hides it for good.
    if (!inside && inScroller) return false;
    const stop = inside ? el : null;
    for (
      let e: Element | null = hit;
      e && !e.contains(el);
      e = e.parentElement
    ) {
      const cs = getComputedStyle(e);
      if (!hides(e, cs, stop ?? commonAncestor(e, el))) continue;
      if (!inside) return true;
      const r = e.getBoundingClientRect();
      if (
        r.left <= shown.left + 0.5 &&
        r.top <= shown.top + 0.5 &&
        r.right >= shown.right - 0.5 &&
        r.bottom >= shown.bottom - 0.5
      ) {
        return true;
      }
    }
    return false;
  };
  // It sits in a container that scrolls (the document included): one with
  // content beyond its room on an axis it lets scroll.
  const scrolls = (el: Element): boolean => {
    for (let a = el.parentElement; a; a = a.parentElement) {
      const cs = getComputedStyle(a);
      const root = a === document.documentElement || a === document.body;
      const sx =
        cs.overflowX === "auto" ||
        cs.overflowX === "scroll" ||
        (root && cs.overflowX === "visible");
      const sy =
        cs.overflowY === "auto" ||
        cs.overflowY === "scroll" ||
        (root && cs.overflowY === "visible");
      if (sx && a.scrollWidth > a.clientWidth + 1) return true;
      if (sy && a.scrollHeight > a.clientHeight + 1) return true;
    }
    return false;
  };
  const commonAncestor = (a: Element, b: Element): Element => {
    let c: Element | null = a;
    while (c && !c.contains(b)) c = c.parentElement;
    return c ?? document.documentElement;
  };
  // It paints at its edge (a border, an outline, a shadow): a child filling
  // its padding box never hides that.
  const paintsEdge = (cs: CSSStyleDeclaration): boolean =>
    SIDES.some(
      (s) =>
        parseFloat(cs.getPropertyValue(`border-${s.toLowerCase()}-width`)) >
          0 &&
        cs.getPropertyValue(`border-${s.toLowerCase()}-style`) !== "none" &&
        !clear(cs.getPropertyValue(`border-${s.toLowerCase()}-color`)),
    ) ||
    (cs.outlineStyle !== "none" &&
      parseFloat(cs.outlineWidth) > 0 &&
      !clear(cs.outlineColor)) ||
    shadowVisible(cs.boxShadow);
  const onScreen = (el: Element): boolean => {
    if (!visible(el)) return false;
    const { now: box, reach } = shownBox(el);
    if (empty(reach)) return false;
    // Hit-tested where it is shown in the viewport now (a part reached only
    // by scrolling is not). An element taking no pointer events is passed
    // through by the hit test, which then finds what is under it: no answer
    // about what is over it.
    const seen = meet(box, viewport());
    const cs = getComputedStyle(el);
    if (empty(seen) || cs.pointerEvents === "none") return true;
    const edge = paintsEdge(cs);
    const inScroller = scrolls(el);
    // Nine points: the corners and the edges' middles a pixel in, and the
    // centre. Covered at every point that answers: off screen; no point
    // answering: on. Its edge paint (border, outline, shadow) is covered
    // only by something outside it.
    const inset = (from: number, to: number): number[] =>
      to - from > 2 ? [from + 1, (from + to) / 2, to - 1] : [(from + to) / 2];
    let answered = false;
    for (const y of inset(seen.top, seen.bottom)) {
      for (const x of inset(seen.left, seen.right)) {
        const covered = coveredAt(el, box, inScroller, x, y);
        if (covered === false) return true;
        if (covered === null) continue;
        if (edge && el.contains(document.elementFromPoint(x, y))) return true;
        answered = true;
      }
    }
    return !answered;
  };

  const pseudoShown = (el: Element): boolean => {
    if (onScreen(el)) return true;
    const own = boxOf(el);
    if ((own.right - own.left) * (own.bottom - own.top) !== 0) return false;
    if (!visible(el)) return false;
    const { reach } = shownBox(el);
    return reach.right >= reach.left && reach.bottom >= reach.top;
  };

  const pointOf = (
    el: Element,
  ): { x: number; y: number } | { blocked: string } => {
    el.scrollIntoView({ block: "center", inline: "center" });
    // The centre of its shown part in the viewport: an element taller than
    // the viewport (a panel) is reached where it shows, one half clipped
    // away by a scroller where the other half is.
    const shown = meet(shownBox(el).now, viewport());
    if (empty(shown)) {
      return {
        blocked: "no part of it is on screen (clipped, or off the viewport)",
      };
    }
    const x = (shown.left + shown.right) / 2;
    const y = (shown.top + shown.bottom) / 2;
    const hit = document.elementFromPoint(x, y);
    if (hit === null) return { blocked: "its centre is outside the viewport" };
    if (hit !== el && !el.contains(hit)) {
      return {
        blocked:
          getComputedStyle(el).pointerEvents === "none"
            ? "it takes no pointer events (pointer-events: none)"
            : `${describe(hit)} is drawn over its centre`,
      };
    }
    return { x, y };
  };

  const ownRuns = (
    el: Element,
  ): { text: string; icon: IconReading | null; symbol: boolean }[] => {
    const out: { text: string; icon: IconReading | null; symbol: boolean }[] =
      [];
    if (clear(getComputedStyle(el).color)) return out;
    for (const n of el.childNodes) {
      if (n.nodeType !== Node.TEXT_NODE) continue;
      const text = (n.textContent ?? "").trim().replace(/\s+/g, " ");
      if (text === "") continue;
      const box = textBox(n as Text);
      if (box.width === 0 || box.height === 0) continue;
      if (isGlyph(text, el, box)) {
        out.push({ text, icon: glyphIcon(text, el), symbol: false });
        continue;
      }
      // A leading symbol before the words ("⤨ Shuffle", "≡ Queue") is a
      // glyph drawn in the words' place: read apart, as the icon it stands for.
      const lead = /^([^\p{L}\p{N}\s]+)\s+(.*[\p{L}\p{N}].*)$/u.exec(text);
      if (lead) {
        out.push({ text: lead[1]!, icon: null, symbol: true });
        out.push({ text: lead[2]!, icon: null, symbol: false });
      } else {
        out.push({ text, icon: null, symbol: !WORDY.test(text) });
      }
    }
    return out;
  };

  w.__pmKit = {
    ownRuns,
    svgIcon,
    color,
    visible,
    onScreen,
    pseudoShown,
    paintsBox,
    wordsOf,
    readChildren,
    drawsOf,
    kindOf,
    describe,
    normalLineHeight,
    pointOf,
  };
}

// --- coverage --------------------------------------------------------------

/** One kind of visible element a side draws: every instance shares its ancestry. */
export interface CoverageKind {
  key: string;
  display: string;
  /** How many visible instances. */
  count: number;
  /** What it draws: text, icon, box, control, image. */
  draws: string[];
  /** Every visible instance was measured: judged in a pair (or drawn like one that was), or read by a mapping entry. */
  covered: boolean;
  /** Not measured, but only ever missing or extra: a difference of its own, not a hole. */
  reported: boolean;
  /** A sample of what it shows, for a reader. */
  sample: string;
}

/**
 * One unmeasured PART of the view: the largest box around unmeasured elements
 * that holds no measured one (at most a third of the view, so a column with
 * nothing mapped in it names its cards, not itself), its instances counted
 * together by kind.
 */
export interface UnmappedPart {
  key: string;
  display: string;
  /** How many instances (six station cards are one part ×6). */
  count: number;
  /** The instances' summed box area, px². */
  area: number;
  /** That area against the view's (the frame's viewport, or the inline counterpart's box), in %. */
  share: number;
  /** The first instance's box, frame-relative. */
  box: { x: number; y: number; w: number; h: number };
  /** How many unmeasured element kinds it holds. */
  kinds: number;
  /** A sample of its words. */
  sample: string;
  /**
   * A container: an unmeasured element that itself holds measured parts, or
   * is larger than a third of the view (a page wrapper with a fill). Only its
   * own paint is unmeasured — listed after the parts, its area not counted.
   */
  container: boolean;
}

export interface CoverageInPage {
  kinds: CoverageKind[];
  /** The unmeasured parts, largest first. */
  unmappedParts: UnmappedPart[];
  /** The mapping's open items on this side (drawn here only, not decided yet), and how many elements with something on screen each took out with their subtrees. */
  openSideOnly: { selector: string; count: number }[];
  /** The mapping's sample-content selectors, and how many elements with something on screen each took out. */
  sampleContent: { selector: string; count: number }[];
  /** The mapping's decided differences on this side (drawn here only: a `mock` / `app` decision), and how many elements with something on screen each took out with their subtrees. */
  sideOnly: { selector: string; count: number }[];
  /** ::before / ::after drawing something: no selector reaches them, so nothing measures them. */
  pseudo: { display: string; count: number }[];
  /** Kinds a `:hover` rule restyles, and whether a hover entry measured one hovered. */
  hover: { key: string; display: string; covered: boolean }[];
  /** Stylesheets whose rules could not be read (cross-origin): their :hover rules are unknown. */
  unreadableSheets: string[];
}

/**
 * Runs IN a side's frame (after installPageKit and the measuring passes):
 * every visible element that draws something by itself, grouped into kinds by
 * ancestry — covered when its key is in `covered` (the kinds the measuring
 * pass read: each entry's element, its words element and its drawn
 * children). Elements a `sampleContent` selector matches are left out —
 * those elements only, never their descendants, so a badge on a sample
 * picture still counts. A `sideOnly` / `openSideOnly` selector (the mapping's
 * decisions on what this side draws alone) leaves out its whole subtree.
 */
export function coverageInPage(arg: {
  /** The counterpart drawn inline in the page (an exhibit): its frame screen; null = the whole document. */
  root: string | null;
  /** Kind keys (kindOf) measured at rest: by the matcher's pairs and the mapping's entries. */
  covered: string[];
  /** Kind keys the matcher only found missing or extra. */
  reported: string[];
  /** Kind keys a hover entry read hovered. */
  hoverCovered: string[];
  sampleContent: string[];
  /** Whole subtrees left out: what this side draws and the other does not (declared, a difference). */
  sideOnly: string[];
  /** Whole subtrees left out: what this side draws and the other does not, written open (not decided). */
  openSideOnly: string[];
  /** Read the document's :hover rules (the mock's: its CSS is the design). */
  hoverRules: boolean;
}): CoverageInPage {
  const kit = (window as unknown as { __pmKit: PageKit }).__pmKit;
  const scope =
    arg.root === null ? document.body : document.querySelector(arg.root);
  if (!scope) throw new Error(`coverage: root ${arg.root} not found`);
  const covered = new Set(arg.covered);
  const reported = new Set(arg.reported);
  const hoverCovered = new Set(arg.hoverCovered);
  // Once per element per call: the :hover pass asks again for every rule
  // matching it, and each answer hit-tests up to nine points.
  const shownMemo = new Map<Element, boolean>();
  const onScreen = (el: Element): boolean => {
    let v = shownMemo.get(el);
    if (v === undefined) {
      v = kit.onScreen(el);
      shownMemo.set(el, v);
    }
    return v;
  };
  // A selector's match is left out whenever its CSS lets it draw, but is
  // COUNTED only when something of it is on screen: a decision whose target
  // shows nothing (a closed pane clipped to zero width) matches nothing, so
  // it goes stale as orphaned instead of declaring away what is not there.
  const subtreeOnScreen = (el: Element): boolean => {
    if (onScreen(el)) return true;
    for (const d of el.querySelectorAll("*")) {
      if (d instanceof SVGElement && d.tagName.toLowerCase() !== "svg")
        continue;
      if (onScreen(d)) return true;
    }
    return false;
  };
  const excluded = new Set<Element>();
  const sampleContent = arg.sampleContent.map((selector) => {
    let count = 0;
    for (const el of scope.querySelectorAll(selector)) {
      if (!kit.visible(el)) continue;
      excluded.add(el);
      if (onScreen(el)) count++;
    }
    return { selector, count };
  });
  const sideOnly = arg.sideOnly.map((selector) => {
    let count = 0;
    for (const el of scope.querySelectorAll(selector)) {
      if (!kit.visible(el)) continue;
      excluded.add(el);
      for (const d of el.querySelectorAll("*")) excluded.add(d);
      if (subtreeOnScreen(el)) count++;
    }
    return { selector, count };
  });
  const openSideOnly = arg.openSideOnly.map((selector) => {
    let count = 0;
    for (const el of scope.querySelectorAll(selector)) {
      if (!kit.visible(el)) continue;
      excluded.add(el);
      for (const d of el.querySelectorAll("*")) excluded.add(d);
      if (subtreeOnScreen(el)) count++;
    }
    return { selector, count };
  });
  const kinds = new Map<string, CoverageKind>();
  /** Every element counted, and whether its kind was measured. */
  const drawn: { el: Element; key: string; covered: boolean }[] = [];
  const pseudo = new Map<string, { display: string; count: number }>();
  const SKIP = new Set([
    "script",
    "style",
    "link",
    "meta",
    "template",
    "noscript",
  ]);
  for (const el of scope.querySelectorAll("*")) {
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag)) continue;
    // Inside an svg: the svg is the icon.
    if (el instanceof SVGElement && tag !== "svg") continue;
    if (excluded.has(el)) continue;
    // Some pixel of it on screen: an element clipped away by an ancestor (a
    // closed pane's content) or covered whole (a frame under the body it
    // holds) draws nothing a mapping could be asked to measure. Its
    // ::before / ::after draw outside its box (kit.pseudoShown).
    const shown = onScreen(el);
    if (!shown && !kit.pseudoShown(el)) continue;
    for (const ps of ["::before", "::after"] as const) {
      const pcs = getComputedStyle(el, ps);
      const content = pcs.content;
      if (content === "none" || content === "normal") continue;
      if (pcs.display === "none") continue;
      if (content === '""' && !kit.paintsBox(pcs)) continue;
      const k = kit.kindOf(el);
      const p = pseudo.get(k.key + ps) ?? { display: k.display + ps, count: 0 };
      p.count++;
      pseudo.set(k.key + ps, p);
    }
    if (!shown) continue;
    const draws = kit.drawsOf(el);
    if (draws.length === 0) continue;
    const k = kit.kindOf(el);
    let kind = kinds.get(k.key);
    if (!kind) {
      const text = (el.textContent ?? "").trim().replace(/\s+/g, " ");
      kind = {
        key: k.key,
        display: k.display,
        count: 0,
        draws: [],
        covered: false,
        reported: false,
        sample: text.length > 24 ? `${text.slice(0, 23)}…` : text,
      };
      kinds.set(k.key, kind);
    }
    kind.count++;
    for (const d of draws) if (!kind.draws.includes(d)) kind.draws.push(d);
    if (covered.has(k.key)) kind.covered = true;
    else if (reported.has(k.key)) {
      // Missing or extra: gated as that, never listed as unmeasured too.
      kind.reported = true;
      continue;
    }
    drawn.push({ el, key: k.key, covered: covered.has(k.key) });
  }

  // The unmeasured parts. A part is the largest box around unmeasured
  // elements that holds no measured one, capped at a third of the view: the
  // things a reader would name (a card, a row, a header), never the page.
  const top = arg.root === null ? document.documentElement : (scope as Element);
  const viewBox =
    arg.root === null
      ? { left: 0, top: 0, width: innerWidth, height: innerHeight }
      : top.getBoundingClientRect();
  const viewArea = Math.max(1, viewBox.width * viewBox.height);
  const holdsMeasured = new Set<Element>();
  for (const d of drawn) {
    if (!d.covered) continue;
    for (let e: Element | null = d.el; e && e !== top; e = e.parentElement) {
      if (holdsMeasured.has(e)) break;
      holdsMeasured.add(e);
    }
  }
  const rootOf = new Map<Element, Set<string>>();
  const containers = new Set<Element>();
  const tooBig = (e: Element): boolean => {
    const r = e.getBoundingClientRect();
    return r.width * r.height > viewArea / 3;
  };
  for (const d of drawn) {
    if (d.covered) continue;
    let root = d.el;
    if (holdsMeasured.has(d.el) || tooBig(d.el)) {
      // Its own fill or border is what is unmeasured; the parts in it are
      // their own (measured, or roots below it, capped).
      containers.add(d.el);
      rootOf.set(d.el, new Set([d.key]));
      continue;
    }
    for (
      let p = d.el.parentElement;
      p && p !== top && p !== document.body;
      p = p.parentElement
    ) {
      if (holdsMeasured.has(p) || excluded.has(p) || tooBig(p)) break;
      root = p;
    }
    const held = rootOf.get(root) ?? new Set<string>();
    held.add(d.key);
    rootOf.set(root, held);
  }
  const parts = new Map<string, UnmappedPart>();
  for (const [root, held] of rootOf) {
    const k = kit.kindOf(root);
    const r = root.getBoundingClientRect();
    const container = containers.has(root);
    const partKey = `${container ? "container " : ""}${k.key}`;
    let part = parts.get(partKey);
    if (!part) {
      const text = (root.textContent ?? "").trim().replace(/\s+/g, " ");
      part = {
        key: k.key,
        display: k.display,
        count: 0,
        area: 0,
        share: 0,
        box: {
          x: Math.round(r.left - viewBox.left),
          y: Math.round(r.top - viewBox.top),
          w: Math.round(r.width),
          h: Math.round(r.height),
        },
        kinds: 0,
        sample: text.length > 32 ? `${text.slice(0, 31)}…` : text,
        container,
      };
      parts.set(partKey, part);
    }
    part.count++;
    if (!container) part.area += r.width * r.height;
    part.kinds = Math.max(part.kinds, held.size);
  }
  const unmappedParts = [...parts.values()]
    .map((p) => ({
      ...p,
      area: Math.round(p.area),
      share: Math.round((p.area / viewArea) * 1000) / 10,
    }))
    // The parts by area, then the containers (their own paint only).
    .sort(
      (a, b) => Number(a.container) - Number(b.container) || b.area - a.area,
    );

  const hover = new Map<
    string,
    { key: string; display: string; covered: boolean }
  >();
  const unreadableSheets: string[] = [];
  const visit = (rules: CSSRuleList): void => {
    for (const rule of rules) {
      if (
        rule instanceof CSSStyleRule &&
        rule.selectorText.includes(":hover")
      ) {
        for (const sel of rule.selectorText.split(",")) {
          if (!sel.includes(":hover")) continue;
          const base = sel.replace(/:hover/g, "").trim();
          let els: NodeListOf<Element>;
          try {
            els = document.querySelectorAll(base);
          } catch (err) {
            // `:not(:hover)` and the like leave no selector to match: not a hover state.
            if (err instanceof DOMException && err.name === "SyntaxError")
              continue;
            throw err;
          }
          for (const el of els) {
            if (excluded.has(el) || !onScreen(el)) continue;
            const k = kit.kindOf(el);
            const h = hover.get(k.key) ?? {
              key: k.key,
              display: k.display,
              covered: false,
            };
            if (hoverCovered.has(k.key)) h.covered = true;
            hover.set(k.key, h);
          }
        }
      }
      if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList) {
        visit(rule.cssRules);
      }
    }
  };
  for (const sheet of arg.hoverRules ? document.styleSheets : []) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch (err) {
      // A cross-origin sheet (a web font's CSS) refuses its rules: named, not guessed.
      if (!(err instanceof DOMException && err.name === "SecurityError")) {
        throw err;
      }
      unreadableSheets.push(sheet.href ?? "(inline)");
      continue;
    }
    visit(rules);
  }
  return {
    kinds: [...kinds.values()],
    unmappedParts,
    openSideOnly,
    sampleContent,
    sideOnly,
    pseudo: [...pseudo.values()],
    hover: [...hover.values()],
    unreadableSheets,
  };
}
