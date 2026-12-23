// The winning declarations of many elements at once, decided by the page's
// own cascade.
//
// CDP's `CSS.getMatchedStylesForNode` answers for one element and matches
// every ancestor again on each call (some 8 ms a level, 40 to 50 levels deep):
// a view asking for a hundred elements spent minutes in it. So the page is
// asked once, for all of them. Every rule that may declare a property asked
// for also gets, for the time of one read, a marker property holding the
// rule's number; the marker computed on an element is then the number of the
// rule that wins there. Layers, specificity, scopes, media and container
// queries, `:hover`: Chromium decides each, nothing here re-implements them.
// The selectors are only matched here to skip rules that cannot apply; one
// this cannot tell is kept.
//
// `e2e/cascade-check.ts` compares the answers with CDP's on a real page.

import { INHERITED, type Cascade, type Winner } from "./value-source";

/** One element asked about: found by a mark on it, with the name lists looked up on it (value-source's `lookupsOf`). */
export interface CascadeAsk {
  key: string;
  attr: string;
  mark: string;
  lookups: readonly (readonly string[])[];
}

interface PageDeclaration {
  name: string;
  value: string;
  where: string;
  reset: boolean;
}

export interface PageCascade {
  /** Per ask: its node, -1 when no element carries the mark. */
  asked: number[];
  /** Name lists, joined; a node's winners are keyed by index into this. */
  lookups: string[];
  declarations: PageDeclaration[];
  nodes: {
    parent: number;
    /** lookup → declaration. */
    winners: Record<number, number>;
    /** Lookups a presentational attribute answers when no rule does. */
    attributes: Record<number, number>;
    /** The inherited properties the browser's own stylesheet declares on it. */
    userAgent: string[];
  }[];
}

/**
 * Runs IN the paused frame. Leaves the page as it found it: every marker is
 * removed again, whatever throws. Self-contained: it is sent as source.
 */
export function cascadeInPage(arg: {
  asks: CascadeAsk[];
  inherited: string[];
}): PageCascade {
  const MARKER = "--pm-winner-";

  // The elements read: the ones asked about and all their ancestors.
  const byMark = new Map<string, Element>();
  for (const attr of new Set(arg.asks.map((a) => a.attr)))
    for (const el of document.querySelectorAll(`[${attr}]`))
      for (const mark of (el.getAttribute(attr) ?? "").split(" "))
        byMark.set(`${attr} ${mark}`, el);
  const elements: Element[] = [];
  const parents: number[] = [];
  const index = new Map<Element, number>();
  const indexOf = (el: Element): number => {
    const known = index.get(el);
    if (known !== undefined) return known;
    const i = elements.length;
    index.set(el, i);
    elements.push(el);
    parents.push(-1);
    const root = el.getRootNode();
    const up =
      el.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    if (up !== null) parents[i] = indexOf(up);
    return i;
  };
  const asked = arg.asks.map((a) => {
    const el = byMark.get(`${a.attr} ${a.mark}`);
    return el === undefined ? -1 : indexOf(el);
  });

  /** A block's declarations as written (shorthands kept whole). */
  interface Decl {
    name: string;
    value: string;
    important: boolean;
  }
  const parse = (cssText: string): Decl[] => {
    const parts: string[] = [];
    let depth = 0;
    let quote = "";
    let cur = "";
    for (let i = 0; i < cssText.length; i++) {
      const ch = cssText[i]!;
      if (ch === "\\") {
        cur += ch + (cssText[++i] ?? "");
        continue;
      }
      if (quote !== "") {
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "(" || ch === "{" || ch === "[") depth++;
      else if (ch === ")" || ch === "}" || ch === "]") depth--;
      if (ch === ";" && depth === 0 && quote === "") {
        parts.push(cur);
        cur = "";
      } else cur += ch;
    }
    parts.push(cur);
    return parts.flatMap((p) => {
      const colon = p.indexOf(":");
      if (colon < 0) return [];
      const raw = p.slice(colon + 1).trim();
      const value = raw.replace(/\s*!important$/, "");
      return [
        { name: p.slice(0, colon).trim(), value, important: value !== raw },
      ];
    });
  };
  const refsIn = (value: string): string[] =>
    [...value.matchAll(/(?:var|style)\(\s*(--[\w-]+)/g)].map((m) => m[1]!);

  // --- the rules that may apply to one of those elements ---
  interface Rule {
    style: CSSStyleDeclaration;
    where: string;
    reset: boolean;
    on: number[];
    decls: Decl[];
  }
  const rules: Rule[] = [];
  const everywhere = (): number[] => elements.map((_, i) => i);
  const matchedBy = new Map<string, number[]>();
  /** The elements a selector may match; every one when it cannot be told here. */
  const candidates = (selector: string | null): number[] => {
    // `:scope` is the document's root to querySelectorAll, not the rule's.
    if (selector === null || selector.includes(":scope")) return everywhere();
    let hit = matchedBy.get(selector);
    if (hit === undefined) {
      try {
        hit = [];
        for (const el of document.querySelectorAll(selector)) {
          const i = index.get(el);
          if (i !== undefined) hit.push(i);
        }
        // querySelectorAll does not enter shadow trees.
        for (const [i, el] of elements.entries())
          if (el.getRootNode() !== document) hit.push(i);
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "SyntaxError"))
          throw err;
        hit = everywhere();
      }
      matchedBy.set(selector, hit);
    }
    return hit;
  };
  const visit = (
    list: CSSRuleList,
    layer: string[],
    parent: { selector: string | null; where: string } | null,
  ): void => {
    for (const rule of list) {
      let within = layer;
      let holder = parent;
      if (rule instanceof CSSLayerBlockRule) within = [...layer, rule.name];
      if (rule instanceof CSSStyleRule) {
        const text = rule.selectorText;
        const selector =
          parent === null
            ? text
            : parent.selector === null || !text.includes("&")
              ? null
              : text.replaceAll("&", `:is(${parent.selector})`);
        holder = { selector, where: text };
      }
      const nested =
        "CSSNestedDeclarations" in window &&
        rule instanceof CSSNestedDeclarations;
      if ((rule instanceof CSSStyleRule || nested) && holder !== null) {
        const style = rule.style;
        const on = style.length === 0 ? [] : candidates(holder.selector);
        if (on.length > 0)
          rules.push({
            style,
            where: holder.where,
            reset:
              /(^|\.)(base|preflight|reset)$/.test(within.join(".")) ||
              /^\s*\*/.test(holder.where),
            on,
            decls: parse(style.cssText),
          });
      }
      if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList)
        visit(rule.cssRules, within, holder);
      if (rule instanceof CSSImportRule && rule.styleSheet !== null)
        visitSheet(
          rule.styleSheet,
          typeof rule.layerName === "string"
            ? [...layer, rule.layerName]
            : layer,
        );
    }
  };
  const visitSheet = (sheet: CSSStyleSheet, layer: string[]): void => {
    if (sheet.disabled) return;
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch (err) {
      // A cross-origin sheet's rules cannot be read by the page.
      if (err instanceof DOMException && err.name === "SecurityError") return;
      throw err;
    }
    visit(list, layer, null);
  };
  for (const s of [...document.styleSheets, ...document.adoptedStyleSheets])
    visitSheet(s, []);

  const inline = elements.map((el) => {
    const style = (el as Partial<ElementCSSInlineStyle>).style;
    return style === undefined || style.length === 0
      ? []
      : parse(style.cssText);
  });

  // --- what to look up: the lists asked for, and every custom property they reach ---
  const refsOf = new Map<string, Set<string>>();
  for (const d of [...rules.flatMap((r) => r.decls), ...inline.flat()]) {
    const refs = refsIn(d.value);
    if (refs.length === 0) continue;
    let s = refsOf.get(d.name);
    if (!s) refsOf.set(d.name, (s = new Set()));
    for (const r of refs) s.add(r);
  }
  const lookups: string[][] = [];
  const known = new Set<string>();
  const add = (names: readonly string[]): void => {
    const key = names.join(" ");
    if (known.has(key)) return;
    known.add(key);
    lookups.push([...names]);
  };
  for (const a of arg.asks) for (const l of a.lookups) add(l);
  for (let i = 0; i < lookups.length; i++)
    for (const name of lookups[i]!)
      for (const ref of refsOf.get(name) ?? []) add([ref]);
  const lookupsOf = new Map<string, number[]>();
  for (const [i, names] of lookups.entries())
    for (const n of names) lookupsOf.set(n, [...(lookupsOf.get(n) ?? []), i]);

  const declarations: PageDeclaration[] = [];
  const nodes: PageCascade["nodes"] = elements.map((_, i) => ({
    parent: parents[i]!,
    winners: {},
    attributes: {},
    userAgent: [],
  }));
  /** The declaration of a block that sets each lookup: its last one, an important one first. */
  const pick = (decls: readonly Decl[]): Map<number, Decl> => {
    const out = new Map<number, Decl>();
    for (const d of decls)
      for (const l of lookupsOf.get(d.name) ?? [])
        if (d.important || !out.get(l)?.important) out.set(l, d);
    return out;
  };

  // --- mark, read, unmark ---
  const picked = rules.map((r) => pick(r.decls));
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    lookups
      .map((_, i) => `@property ${MARKER}${i}{syntax:"*";inherits:false}`)
      .join(""),
  );
  const adopted = [...document.adoptedStyleSheets];
  const ruleWins: Map<number, number>[] = elements.map(() => new Map());
  try {
    document.adoptedStyleSheets = [...adopted, sheet];
    const maybe: Set<number>[] = elements.map(() => new Set());
    for (const [ri, r] of rules.entries())
      for (const [l, d] of picked[ri]!) {
        r.style.setProperty(
          `${MARKER}${l}`,
          String(ri),
          d.important ? "important" : "",
        );
        for (const e of r.on) maybe[e]!.add(l);
      }
    for (const [i, el] of elements.entries()) {
      const cs = getComputedStyle(el);
      for (const l of maybe[i]!) {
        const v = cs.getPropertyValue(`${MARKER}${l}`).trim();
        if (v !== "") ruleWins[i]!.set(l, Number(v));
      }
    }
  } finally {
    document.adoptedStyleSheets = adopted;
    for (const [ri, r] of rules.entries())
      for (const l of picked[ri]!.keys())
        r.style.removeProperty(`${MARKER}${l}`);
  }

  const ruleDecl = new Map<string, number>();
  for (const [i, wins] of ruleWins.entries()) {
    const own = nodes[i]!;
    for (const [l, ri] of wins) {
      const key = `${ri} ${l}`;
      let at = ruleDecl.get(key);
      if (at === undefined) {
        const { name, value } = picked[ri]!.get(l)!;
        const { where, reset } = rules[ri]!;
        at = declarations.push({ name, value, where, reset }) - 1;
        ruleDecl.set(key, at);
      }
      own.winners[l] = at;
    }
    // The style attribute beats every rule but an important one.
    for (const [l, d] of pick(inline[i]!)) {
      const ri = wins.get(l);
      if (!d.important && ri !== undefined && picked[ri]!.get(l)!.important)
        continue;
      const { name, value } = d;
      own.winners[l] =
        declarations.push({
          name,
          value,
          where: "style attribute",
          reset: false,
        }) - 1;
    }
    const el = elements[i]!;
    const sized = /^(svg|img|canvas|video|iframe)$/i.test(el.localName);
    for (const name of el.getAttributeNames()) {
      const sizes = name === "width" || name === "height";
      if (sizes ? !sized : !(el instanceof SVGElement)) continue;
      if (!sizes && !arg.inherited.includes(name) && name !== "opacity")
        continue;
      const raw = el.getAttribute(name)!;
      for (const l of lookupsOf.get(name) ?? [])
        own.attributes[l] =
          declarations.push({
            name,
            value: sizes && /^[\d.]+$/.test(raw) ? `${raw}px` : raw,
            where: "attributes",
            reset: false,
          }) - 1;
    }
  }

  // --- the browser's own stylesheet: what it declares shows in a document
  // with no author CSS, against a parent whose inherited values are its own ---
  const frame = document.createElement("iframe");
  frame.style.display = "block";
  document.documentElement.appendChild(frame);
  try {
    const blank = frame.contentDocument!;
    const parent = blank.createElement("div");
    parent.style.cssText =
      "font-size:77px;font-weight:350;line-height:91px;font-family:pm-none;letter-spacing:3px;text-transform:capitalize;color:rgb(1,2,3)";
    blank.body.appendChild(parent);
    const view = blank.defaultView!;
    const want = view.getComputedStyle(parent);
    const cache = new Map<string, string[]>();
    for (const [i, el] of elements.entries()) {
      if (el === document.documentElement || el === document.body) continue;
      const key = `${el.namespaceURI} ${el.localName} ${el.getAttribute("type") ?? ""} ${el.hasAttribute("href")}`;
      let ua = cache.get(key);
      if (ua === undefined) {
        const twin = blank.createElementNS(el.namespaceURI, el.localName);
        for (const a of ["type", "href"])
          if (el.hasAttribute(a)) twin.setAttribute(a, el.getAttribute(a)!);
        parent.appendChild(twin);
        const got = view.getComputedStyle(twin);
        ua = arg.inherited.filter(
          (p) => got.getPropertyValue(p) !== want.getPropertyValue(p),
        );
        twin.remove();
        cache.set(key, ua);
      }
      nodes[i]!.userAgent = ua;
    }
  } finally {
    frame.remove();
  }

  return {
    asked,
    lookups: lookups.map((l) => l.join(" ")),
    declarations,
    nodes,
  };
}

/** What {@link cascadeInPage} is sent for `asks`. */
export const cascadeArg = (asks: readonly CascadeAsk[]) => ({
  asks: [...asks],
  inherited: [...INHERITED],
});

/** Each ask's cascade, out of what the page answered. An ask whose mark no element carries throws. */
export function cascadesOf(
  asks: readonly CascadeAsk[],
  page: PageCascade,
): Map<string, Cascade> {
  const lookups = new Map(page.lookups.map((l, i) => [l, i]));
  return new Map(
    asks.map((ask, i): [string, Cascade] => {
      const chain: PageCascade["nodes"] = [];
      for (let at = page.asked[i]!; at >= 0; at = page.nodes[at]!.parent)
        chain.push(page.nodes[at]!);
      if (chain.length === 0)
        throw new Error(
          `cascade: no element is marked ${ask.mark} (${ask.attr}), though the frame is paused since it was marked`,
        );
      return [
        ask.key,
        {
          depth: chain.length,
          winner(level, names): Winner | null {
            const l = lookups.get(names.join(" "));
            const node = chain[level]!;
            // A custom property nothing the lookups reach declares.
            if (l === undefined) {
              if (names.every((n) => n.startsWith("--"))) return null;
              throw new Error(
                `cascade: ${names.join(", ")} was never asked for`,
              );
            }
            const at =
              node.winners[l] ?? (level === 0 ? node.attributes[l] : undefined);
            if (at !== undefined) {
              const d = page.declarations[at]!;
              return {
                ...d,
                where: level === 0 ? d.where : `${d.where} (inherited)`,
                userAgent: false,
              };
            }
            return names.some((n) => node.userAgent.includes(n))
              ? {
                  name: names[0]!,
                  value: "",
                  where: "user agent",
                  reset: false,
                  userAgent: true,
                }
              : null;
          },
        },
      ];
    }),
  );
}
