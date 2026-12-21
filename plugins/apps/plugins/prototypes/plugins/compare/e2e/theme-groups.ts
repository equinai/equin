// Which token groups the compared view reads, and which of them the app's
// theme leaves at their schema defaults.
//
// A value no mapping entry measured is never off, so a group the view draws
// with and the theme never set passed silently: a Jukebox run missed the
// chart colour entirely — the chart was drawn in the schema's default
// `--chart-1`, and no failing row pointed at it. The run now reads, in the
// app's document, every token var the visible elements of the app's theme
// scope read (their matched rules, style attributes and svg paint
// attributes; the scope told by its token, since an app's shell and its pane
// each carry `app:<id>` — counting one element once dropped the whole pane,
// so a Jukebox run listed no `data-view`, `chart` or `heatmap` and printed
// that every group read was set), follows each through the custom properties
// between it and a token (`groupsRead` — a DataView's type pick reads
// `--role-pick`, which its scope declares as `var(--list-title-role, …)`),
// groups them by the token group declaring each var (`defineTokenGroup`,
// read statically — value-source's owners),
// and asks the theme painter which tokens the
// scope's theme names: theme-engine stamps each group's `<style>` with the
// theme's id and the group's tokens it sets (`THEME_ID_ATTR`,
// `THEME_SET_TOKENS_ATTR`). A group read here that the theme sets nothing
// of paints its schema defaults: each is listed, and gated under
// --fail-on-metrics until the theme sets it or the mapping declares the
// defaults right (`themeDefaults`, with why).

import type { Frame } from "playwright";
import {
  THEME_ID_ATTR,
  THEME_SET_TOKENS_ATTR,
  THEME_STYLE_ID_PREFIXES,
  themeStyleId,
} from "@plugins/ui/plugins/theme-engine/core";
import { tokenVarName } from "@plugins/ui/plugins/theme-engine/plugins/token-var-name/core";
import type { TokenOwner } from "./value-source";

/** One token group as the view reads it. */
export interface GroupReading {
  group: string;
  /** The declaring file, repo-relative. */
  file: string;
  /** Visible elements of the app's scope reading one of its vars. */
  readBy: number;
  /** A few of them, for a reader. */
  samples: string[];
  /** The group's vars read here. */
  varsRead: string[];
  /** The vars read here that the theme does not set (all of them when it sets none). */
  unsetRead: string[];
  /** How many of the group's tokens the theme names. */
  setCount: number;
}

export interface ThemeGroups {
  /** The app's theme scope token (`app:jukebox`); null = no app boundary found. */
  scope: string | null;
  /** The theme painting it; null = unknown (no stamped block). */
  themeId: string | null;
  /** The app paints no theme of its own: it wears the desktop's. */
  desktopTheme: boolean;
  /** Visible elements inside the app's boundary read for its theme. */
  read: number;
  /** Visible elements inside it under another theme (an embedded app, a fixed region), by that scope: not read, and said so. */
  otherThemes: { scope: string; elements: number }[];
  groups: GroupReading[];
}

/**
 * What the page says about token reads, before any var is followed: every
 * element the resolution may consult (the counted ones and their ancestors),
 * the vars each counted element reads for a paint, and the custom properties
 * each element declares with the vars their values name. Plain data, so the
 * resolution (`groupsRead`) is a pure function a test can feed a dumped page.
 */
export interface ThemeFacts {
  /** `parent` is an index into this list, -1 above the document's root. */
  elements: { parent: number; desc: string; counted: boolean }[];
  /** [element, the vars it reads for a paint] — counted elements only. */
  reads: [number, string[]][];
  /** [element, a custom property it declares, the vars its value names] — the union of every declaration of that property matching it. */
  decls: [number, string, string[]][];
}

export type GroupRead = {
  group: string;
  readBy: number;
  samples: string[];
  varsRead: string[];
};

/**
 * The token groups the counted elements read, every `var()` followed through
 * the custom properties between the reading element and the token: a
 * DataView's type pick is read as `--role-pick`, which its scope declares as
 * `var(--list-title-role, label)` — the `data-view` group, though no paint
 * names it. A var is resolved where it is declared: on the nearest of the
 * element and its ancestors that declares it (custom properties inherit),
 * every var its value names then resolved from THAT element. A token var
 * counts as read, and is followed on too (an app's own rule may point it at
 * another token); the theme's own blocks are not in the facts, so a token's
 * value as the theme sets it is not followed.
 *
 * Every declaration of a property matching one element is taken, not only
 * the cascade's winner: a group a losing rule names is listed though it does
 * not paint here — over-reporting a group, never missing one.
 */
export function groupsRead(
  facts: ThemeFacts,
  owners: Readonly<Record<string, string>>,
): GroupRead[] {
  const declsAt = new Map<number, Map<string, string[]>>();
  for (const [el, name, refs] of facts.decls) {
    let m = declsAt.get(el);
    if (!m) declsAt.set(el, (m = new Map()));
    m.set(name, [...new Set([...(m.get(name) ?? []), ...refs])]);
  }
  // The tokens a var reaches when read at an element, memoized per
  // (declaring element, var): a page reads the same few vars thousands of
  // times through the same ancestors.
  // A result cut short by a cycle is not memoized: read from another entry
  // point the same var reaches more.
  const memo = new Map<string, Set<string>>();
  const reach = (
    el: number,
    v: string,
    path: Set<string>,
  ): { tokens: Set<string>; cut: boolean } => {
    let at = el;
    while (at >= 0 && !declsAt.get(at)?.has(v))
      at = facts.elements[at]?.parent ?? -1;
    const key = `${at} ${v}`;
    const hit = memo.get(key);
    if (hit) return { tokens: hit, cut: false };
    const tokens = new Set<string>();
    if (owners[v] !== undefined) tokens.add(v);
    if (at < 0) return { tokens, cut: false };
    if (path.has(key)) return { tokens, cut: true };
    path.add(key);
    let cut = false;
    for (const r of declsAt.get(at)?.get(v) ?? []) {
      const sub = reach(at, r, path);
      for (const t of sub.tokens) tokens.add(t);
      cut ||= sub.cut;
    }
    path.delete(key);
    if (!cut) memo.set(key, tokens);
    return { tokens, cut };
  };
  const byGroup = new Map<
    string,
    { els: Set<number>; samples: string[]; vars: Set<string> }
  >();
  for (const [el, vars] of facts.reads) {
    const tokens = new Set<string>();
    for (const v of vars)
      for (const t of reach(el, v, new Set()).tokens) tokens.add(t);
    for (const t of tokens) {
      const g = owners[t] as string;
      let e = byGroup.get(g);
      if (!e)
        byGroup.set(g, (e = { els: new Set(), samples: [], vars: new Set() }));
      e.vars.add(t);
      if (!e.els.has(el)) {
        e.els.add(el);
        const d = facts.elements[el]?.desc ?? "?";
        if (e.samples.length < 3 && !e.samples.includes(d)) e.samples.push(d);
      }
    }
  }
  return [...byGroup].map(([group, e]) => ({
    group,
    readBy: e.els.size,
    samples: e.samples,
    varsRead: [...e.vars].sort(),
  }));
}

/**
 * Runs IN the app's frame: the app scope's boundary, the theme stamps of each
 * group's painted block, and the facts of the visible in-scope elements'
 * reads (`ThemeFacts`). Self-contained: Playwright serializes it.
 */
function themeFactsInPage(arg: {
  root: string | null;
  groupIds: string[];
  themeIdAttr: string;
  setAttr: string;
  /** Style ids of the painted theme blocks start with these: their rules declare tokens, never read them for a paint. */
  stylePrefixes: string[];
  /** themeStyleId's spellings with `{group}` / `{scope}` placeholders: a group's block on the app scope, and on `:root`. */
  scopeStyleId: string;
  rootStyleId: string;
}): {
  scope: string | null;
  stamps: Record<
    string,
    {
      found: boolean;
      themeId: string | null;
      tokens: string | null;
      onScope: boolean;
    }
  >;
  facts: ThemeFacts | null;
  otherThemes: { scope: string; elements: number }[];
} {
  const rootEl = arg.root === null ? null : document.querySelector(arg.root);
  const within: ParentNode = rootEl ?? document;
  const visible = (el: Element): boolean =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  // The app's boundary: the counterpart's own, or the largest app scope in
  // the frame (its tab container).
  const candidates = [
    ...(rootEl?.closest('[data-theme-scope^="app:"]')
      ? [rootEl.closest('[data-theme-scope^="app:"]') as Element]
      : []),
    ...within.querySelectorAll('[data-theme-scope^="app:"]'),
  ].filter(visible);
  const area = (e: Element): number => {
    const r = e.getBoundingClientRect();
    return r.width * r.height;
  };
  const scopeEl = candidates.sort((a, b) => area(b) - area(a))[0] ?? null;
  const scope = scopeEl?.getAttribute("data-theme-scope") ?? null;

  const stamps: Record<
    string,
    {
      found: boolean;
      themeId: string | null;
      tokens: string | null;
      onScope: boolean;
    }
  > = {};
  for (const g of arg.groupIds) {
    const own =
      scope === null
        ? null
        : document.getElementById(
            arg.scopeStyleId.replace("{scope}", scope).replace("{group}", g),
          );
    const el =
      own ?? document.getElementById(arg.rootStyleId.replace("{group}", g));
    stamps[g] = {
      found: el !== null,
      themeId: el?.getAttribute(arg.themeIdAttr) ?? null,
      tokens: el?.getAttribute(arg.setAttr) ?? null,
      onScope: own !== null,
    };
  }
  if (scopeEl === null) return { scope, stamps, facts: null, otherThemes: [] };

  // An element counts for the app's theme when its nearest theme scope is
  // the app's own, or a sub-theme inside it (a sub-theme sets a few tokens
  // over the app's); a fixed theme's region (the chrome) is another theme.
  // The app's own is told by its TOKEN, not by the element: an app's shell
  // and its content pane each carry `app:<id>` (Jukebox: the 1400×900 shell
  // holding the 1144×766 pane), and counting the largest element alone left
  // out every element of the pane — the DataView rows, the heatmap, the
  // charts — so a run listed only the sidebar's groups.
  const counts = (el: Element): boolean => {
    // The nearest scope that is not a sub-theme decides whose theme it is.
    let owner = el.closest("[data-theme-scope]");
    while (
      owner !== null &&
      (owner.getAttribute("data-theme-scope") ?? "").startsWith("sub:")
    ) {
      owner = owner.parentElement?.closest("[data-theme-scope]") ?? null;
    }
    return (
      owner !== null &&
      scopeEl.contains(owner) &&
      owner.getAttribute("data-theme-scope") === scope &&
      (rootEl === null || rootEl.contains(el)) &&
      visible(el)
    );
  };
  const describe = (el: Element): string =>
    `${el.tagName.toLowerCase()}${[...el.classList]
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join("")}`;
  // Every element the resolution may consult: the counted ones and their
  // ancestors (where an inherited custom property is declared).
  const elements: ThemeFacts["elements"] = [];
  const index = new Map<Element, number>();
  const indexOf = (el: Element, counted: boolean): number => {
    const known = index.get(el);
    if (known !== undefined) {
      if (counted) (elements[known] as { counted: boolean }).counted = true;
      return known;
    }
    const i = elements.length;
    index.set(el, i);
    elements.push({ parent: -1, desc: describe(el), counted });
    const up = el.parentElement;
    (elements[i] as { parent: number }).parent =
      up === null ? -1 : indexOf(up, false);
    return i;
  };
  const others = new Map<string, number>();
  for (const el of [scopeEl, ...scopeEl.querySelectorAll("*")]) {
    if (counts(el)) indexOf(el, true);
    else if ((rootEl === null || rootEl.contains(el)) && visible(el)) {
      const s =
        el.closest("[data-theme-scope]")?.getAttribute("data-theme-scope") ??
        "(none)";
      others.set(s, (others.get(s) ?? 0) + 1);
    }
  }

  /**
   * A declaration block split into what it READS for a paint (the vars of
   * every ordinary property, and every `style(--x …)` an `if()` dispatches
   * on) and the custom properties it DECLARES, each with the vars its value
   * names — a declaration reads nothing by itself: what reads it is the
   * element whose paint names it, maybe several custom properties away.
   */
  const split = (
    cssText: string,
  ): { reads: string[]; decls: [string, string[]][] } => {
    const reads: string[] = [];
    const decls: [string, string[]][] = [];
    let depth = 0;
    let cur = "";
    const parts: string[] = [];
    for (const ch of cssText) {
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      if (ch === ";" && depth === 0) {
        parts.push(cur);
        cur = "";
      } else cur += ch;
    }
    parts.push(cur);
    for (const d of parts) {
      const colon = d.indexOf(":");
      if (colon < 0) continue;
      const name = d.slice(0, colon).trim();
      const value = d.slice(colon + 1);
      const names = [
        ...[...value.matchAll(/var\(\s*(--[\w-]+)/g)].map(
          (m) => m[1] as string,
        ),
        ...[...value.matchAll(/style\(\s*(--[\w-]+)/g)].map(
          (m) => m[1] as string,
        ),
      ];
      if (name.startsWith("--")) decls.push([name, names]);
      else reads.push(...names);
    }
    return { reads, decls };
  };
  const readsOf = new Map<number, Set<string>>();
  const declsOf: ThemeFacts["decls"] = [];
  const addReads = (i: number, vars: readonly string[]): void => {
    if (vars.length === 0) return;
    let s = readsOf.get(i);
    if (!s) readsOf.set(i, (s = new Set()));
    for (const v of vars) s.add(v);
  };
  /** `@container style(--x: …)`: the rules inside read `--x` (resolved on the element itself — the query asks its container, which it inherits from). */
  const queried = (rule: CSSRule): string[] =>
    "conditionText" in rule && typeof rule.conditionText === "string"
      ? [...rule.conditionText.matchAll(/style\(\s*(--[\w-]+)/g)].map(
          (m) => m[1] as string,
        )
      : [];
  const visit = (rules: CSSRuleList, inherited: string[]): void => {
    for (const rule of rules) {
      const conditions = [...inherited, ...queried(rule)];
      if (rule instanceof CSSStyleRule) {
        const { reads, decls } = split(rule.style.cssText);
        // A condition is read wherever the rule applies, whatever it does
        // (a custom property it declares is read further down).
        const ruleReads =
          reads.length > 0 || decls.length > 0 ? [...reads, ...conditions] : [];
        if (ruleReads.length > 0 || decls.length > 0) {
          let matched: NodeListOf<Element> | null = null;
          try {
            matched = document.querySelectorAll(rule.selectorText);
          } catch (err) {
            // A selector querySelectorAll cannot take (a pseudo-element's)
            // matches no element of the page.
            if (!(err instanceof DOMException && err.name === "SyntaxError"))
              throw err;
          }
          for (const el of matched ?? []) {
            const i = index.get(el);
            if (i === undefined) continue;
            if ((elements[i] as { counted: boolean }).counted)
              addReads(i, ruleReads);
            for (const [name, refs] of decls) declsOf.push([i, name, refs]);
          }
        }
      }
      if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList) {
        visit(rule.cssRules, conditions);
      }
      // An `@import`ed sheet's rules are its own sheet's, not the rule's.
      if (rule instanceof CSSImportRule && rule.styleSheet !== null) {
        let imported: CSSRuleList | null = null;
        try {
          imported = rule.styleSheet.cssRules;
        } catch (err) {
          if (!(err instanceof DOMException && err.name === "SecurityError"))
            throw err;
        }
        if (imported !== null) visit(imported, conditions);
      }
    }
  };
  const sheets = [...document.styleSheets, ...document.adoptedStyleSheets];
  for (const sheet of sheets) {
    const id =
      sheet.ownerNode instanceof Element ? (sheet.ownerNode.id ?? "") : "";
    if (arg.stylePrefixes.some((p) => id.startsWith(p))) continue;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch (err) {
      // A cross-origin sheet (a web font's CSS) refuses its rules; it sets
      // no app token reads.
      if (!(err instanceof DOMException && err.name === "SecurityError"))
        throw err;
      continue;
    }
    visit(rules, []);
  }
  // Style attributes (a pick scope's `--role-pick: var(--list-title-role)`,
  // a heat cell's `background: color-mix(… var(--chart-1) …)`) and svg paint
  // attributes (a chart's `fill="var(--chart-1)"`).
  for (const [el, i] of index) {
    const style = el.getAttribute("style") ?? "";
    const paint = ["fill", "stroke", "stop-color"]
      .map((a) => [a, el.getAttribute(a) ?? ""] as const)
      .filter(([, v]) => v.includes("var("))
      .map(([a, v]) => `${a}: ${v}`);
    if (!style.includes("--") && paint.length === 0) continue;
    const { reads, decls } = split([style, ...paint].join(";"));
    if ((elements[i] as { counted: boolean }).counted) addReads(i, reads);
    for (const [name, refs] of decls) declsOf.push([i, name, refs]);
  }
  return {
    scope,
    stamps,
    otherThemes: [...others].map(([s, n]) => ({ scope: s, elements: n })),
    facts: {
      elements,
      reads: [...readsOf].map(([i, s]) => [i, [...s]]),
      decls: declsOf,
    },
  };
}

/**
 * The token groups the app's visible elements read, in its theme scope, and
 * which of their vars the scope's theme sets. Throws when the painter stamped
 * no block (a theme-engine older than the stamps, or none painted): a report
 * that guessed would pass the very groups it is for.
 */
export async function readThemeGroups(
  frame: Frame,
  root: string | null,
  owners: ReadonlyMap<string, TokenOwner>,
): Promise<ThemeGroups> {
  const groupIds = [...new Set([...owners.values()].map((o) => o.group))];
  const res = await frame.evaluate(themeFactsInPage, {
    root,
    groupIds,
    themeIdAttr: THEME_ID_ATTR,
    setAttr: THEME_SET_TOKENS_ATTR,
    stylePrefixes: [...THEME_STYLE_ID_PREFIXES],
    scopeStyleId: themeStyleId("{group}", "{scope}"),
    rootStyleId: themeStyleId("{group}"),
  });
  const fileOf = new Map([...owners.values()].map((o) => [o.group, o.file]));
  const read =
    res.facts === null
      ? []
      : groupsRead(
          res.facts,
          Object.fromEntries([...owners].map(([v, o]) => [v, o.group])),
        );
  const groups: GroupReading[] = read.map((g) => {
    const stamp = res.stamps[g.group];
    if (stamp?.found !== true) {
      // No block at all: the page paints no theme for this group, so every
      // var of it reads its fallback — nothing set.
      return {
        group: g.group,
        file: fileOf.get(g.group) ?? "?",
        readBy: g.readBy,
        samples: g.samples,
        varsRead: g.varsRead,
        unsetRead: g.varsRead,
        setCount: 0,
      };
    }
    if (stamp.tokens === null) {
      throw new Error(
        `theme groups: no painted block for group "${g.group}" carries ${THEME_SET_TOKENS_ATTR} — the theme painter (theme-engine) did not stamp which tokens the theme sets`,
      );
    }
    const set = new Set<string>(
      stamp.tokens
        .split(" ")
        .filter((t) => t !== "")
        .map((t) => tokenVarName(t)),
    );
    return {
      group: g.group,
      file: fileOf.get(g.group) ?? "?",
      readBy: g.readBy,
      samples: g.samples,
      varsRead: g.varsRead,
      unsetRead: g.varsRead.filter((v) => !set.has(v)),
      setCount: set.size,
    };
  });
  const anyStamp = Object.values(res.stamps).find((s) => s.themeId !== null);
  return {
    scope: res.scope,
    read: res.facts?.elements.filter((e) => e.counted).length ?? 0,
    otherThemes: res.otherThemes,
    themeId: anyStamp?.themeId ?? null,
    // Only said of an app whose boundary was found: with none, no scope's
    // blocks could be looked up at all.
    desktopTheme:
      res.scope !== null && !Object.values(res.stamps).some((s) => s.onScope),
    groups: groups.sort((a, b) => b.readBy - a.readBy),
  };
}

/** The groups the view reads that the theme sets nothing of, less those the mapping declares right at their defaults. */
export function groupsAtDefaults(
  t: ThemeGroups,
  declared: ReadonlySet<string>,
): GroupReading[] {
  return t.groups.filter((g) => g.setCount === 0 && !declared.has(g.group));
}

/** The transcript block. */
export function themeGroupsText(
  t: ThemeGroups,
  declared: ReadonlyMap<string, string>,
): string {
  const out = [
    `theme groups (app scope ${t.scope ?? "not found"}, theme ${t.themeId ?? "?"}${
      t.desktopTheme
        ? " — the DESKTOP's: the app paints no theme of its own"
        : ""
    }): ${t.groups.length} token groups read by this view, from ${t.read} visible element(s) in the app's theme${
      t.otherThemes.length > 0
        ? ` (not read, under another theme: ${t.otherThemes
            .map((o) => `${o.elements} in ${o.scope}`)
            .join(", ")})`
        : ""
    }`,
  ];
  const w = Math.max(5, ...t.groups.map((g) => g.group.length));
  for (const g of t.groups) {
    const where = `read by ${g.readBy} (${g.samples.join(", ")})`;
    if (g.setCount === 0) {
      const note = declared.get(g.group);
      out.push(
        note === undefined
          ? `  AT DEFAULTS  ${g.group.padEnd(w)}  ${where} — the theme sets none of it (${g.varsRead.slice(0, 5).join(", ")}${g.varsRead.length > 5 ? " …" : ""}): measure the mock's values and set them in the theme (${g.file}), or declare the defaults right in themeDefaults`
          : `  defaults, declared  ${g.group.padEnd(w)}  ${where} — ${note}`,
      );
    } else if (g.unsetRead.length > 0) {
      out.push(
        `  partly set   ${g.group.padEnd(w)}  ${where} — the theme sets ${g.setCount} of its tokens; read here at their defaults: ${g.unsetRead.slice(0, 6).join(", ")}${g.unsetRead.length > 6 ? ` +${g.unsetRead.length - 6} more` : ""}`,
      );
    } else {
      out.push(`  set          ${g.group.padEnd(w)}  ${where}`);
    }
  }
  return out.join("\n");
}
