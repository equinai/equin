// Which shared part an app's call draws an element with, and what that part
// says of itself. The build stamps each element with the JSX that draws it
// (`PlayerBar@…/player-bar.tsx:158`, `data-ui-owner`); the source at that line
// says the rest: the tag (`IconButton`), the plugin it is imported from
// (`primitives/icon-button`), what the call passes. A claim that no shared
// part draws a difference (./gap-claims.ts) is held against these.
//
// `callsAt`, `partsDrawnWith` and `descriptionOf` are pure over a source
// text, tested in ./call-sites.test.ts; the readers below read a checkout.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { listCandidateSources } from "@plugins/framework/plugins/tooling/plugins/checks/core";
import { sharedPartOfBarrel } from "@plugins/framework/plugins/tooling/plugins/exempt/core";
import { tokenVarsUsedBy } from "@plugins/plugin-meta/plugins/token-usage/core";
import { APP_STYLESHEET_PATH } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";

/** One JSX call, as its source writes it. */
export interface CallSite {
  /** `IconButton`, `Part.Card`, `div`. */
  tag: string;
  /** The shared part it is imported from (`primitives/icon-button`); null: another component (the app's own). */
  part: string | null;
  /** The props it passes, by name (a spread names none). */
  passes: string[];
  /** What it writes between its tags: nothing, words (text, an expression), or elements. */
  children: "none" | "words" | "elements";
  /** Not a shared part itself: the shared parts its own source draws with; "unknown": that source was not found. */
  draws: string[] | "unknown";
  /** It states the distance between its children itself (a `gap` prop, a `gap-…` class). */
  statesGap: boolean;
}

/** The shared part a module specifier names (`@plugins/primitives/plugins/icon-button/web`), or null. */
const partOfSpecifier = (spec: string): string | null =>
  spec.startsWith("@plugins/")
    ? sharedPartOfBarrel(`${spec.slice(1)}/index.ts`)
    : null;

const parse = (src: string, file: string): ts.SourceFile =>
  ts.createSourceFile(
    file,
    src,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

/** Local name → the shared part it is imported from. */
function importedParts(sf: ts.SourceFile): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier))
      continue;
    const part = partOfSpecifier(s.moduleSpecifier.text);
    const names = s.importClause?.namedBindings;
    if (part === null || !names) continue;
    if (ts.isNamespaceImport(names)) out.set(names.name.text, part);
    else for (const e of names.elements) out.set(e.name.text, part);
  }
  return out;
}

function eachCall(
  sf: ts.SourceFile,
  visit: (
    call: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
    children: CallSite["children"],
  ) => void,
): void {
  const walk = (n: ts.Node): void => {
    if (ts.isJsxSelfClosingElement(n)) visit(n, "none");
    else if (ts.isJsxElement(n))
      visit(
        n.openingElement,
        n.children.some(holdsElement)
          ? "elements"
          : n.children.some((c) => !ts.isJsxText(c) || c.text.trim() !== "")
            ? "words"
            : "none",
      );
    ts.forEachChild(n, walk);
  };
  walk(sf);
}

const holdsElement = (n: ts.Node): boolean =>
  ts.isJsxElement(n) ||
  ts.isJsxSelfClosingElement(n) ||
  ts.forEachChild(n, (c) => holdsElement(c) || undefined) === true;

/** Where the component a file calls `name` is written: this file, or the module it is imported from. */
function writtenIn(sf: ts.SourceFile, name: string): string | "here" {
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier))
      continue;
    const c = s.importClause;
    const names = c?.namedBindings;
    if (
      c?.name?.text === name ||
      (names !== undefined &&
        (ts.isNamespaceImport(names)
          ? names.name.text === name
          : names.elements.some((e) => e.name.text === name)))
    )
      return s.moduleSpecifier.text;
  }
  return "here";
}

/** The component a call is written in, as the build's stamp names it: the nearest enclosing function with a capitalized name, or "". */
function componentAround(n: ts.Node): string {
  for (let p = n.parent; !ts.isSourceFile(p); p = p.parent) {
    const name = ts.isFunctionDeclaration(p)
      ? p.name?.text
      : (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) &&
          ts.isVariableDeclaration(p.parent) &&
          ts.isIdentifier(p.parent.name)
        ? p.parent.name.text
        : undefined;
    if (name !== undefined && /^[A-Z]/.test(name)) return name;
  }
  return "";
}

/**
 * The component calls a stamp can name: opening on its line (1-based) in the
 * component it names. Plain elements and dotted tags (`<Part.Card>`) are
 * never stamped as owners. None: the source is not the one built.
 */
export function callsAt(
  src: string,
  at: { name: string; file: string; line: string },
  /** The sources of a module this file imports; null: not found. */
  sourcesOf: (specifier: string) => { file: string; src: string }[] | null,
): CallSite[] {
  const sf = parse(src, at.file);
  const parts = importedParts(sf);
  const out: CallSite[] = [];
  eachCall(sf, (n, children) => {
    const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    const tag = n.tagName.getText(sf);
    if (line !== Number(at.line) || !/^[A-Z][\w$]*$/.test(tag)) return;
    if (at.name !== "" && componentAround(n) !== at.name) return;
    const attrs = n.attributes.properties.filter((a) => ts.isJsxAttribute(a));
    const part = parts.get(tag) ?? null;
    const module = writtenIn(sf, tag);
    const own =
      part !== null
        ? []
        : module === "here"
          ? [{ file: at.file, src }]
          : sourcesOf(module);
    out.push({
      tag,
      part,
      draws:
        own === null
          ? "unknown"
          : [
              ...new Set(
                own.flatMap((f) => partsDrawnWith(f.src, f.file).map(partIn)),
              ),
            ],
      passes: attrs.map((a) => a.name.getText(sf)),
      children,
      statesGap: attrs.some((a) => {
        const name = a.name.getText(sf);
        return (
          name === "gap" ||
          (name === "className" &&
            /(^|[\s"'`:])gap-/.test(a.initializer?.getText(sf) ?? ""))
        );
      }),
    });
  });
  return out;
}

/** The part a `drawsWith` line names. */
export const partIn = (drawn: string): string =>
  /\(([^()]*)\)$/.exec(drawn)![1]!;

/** The shared parts a source draws with, as `Button (primitives/css/ui-kit)`. */
export function partsDrawnWith(src: string, file: string): string[] {
  const sf = parse(src, file);
  const parts = importedParts(sf);
  const out = new Set<string>();
  eachCall(sf, (n) => {
    const tag = n.tagName.getText(sf);
    const part = parts.get(tag.split(".")[0]!);
    if (part !== undefined) out.add(`${tag} (${part})`);
  });
  return [...out];
}

/** The `description` a barrel's default export states, or "". */
export function descriptionOf(src: string): string {
  const sf = parse(src, "index.ts");
  const text = (e: ts.Expression): string =>
    ts.isStringLiteralLike(e)
      ? e.text
      : ts.isBinaryExpression(e)
        ? text(e.left) + text(e.right)
        : "";
  let found = "";
  const walk = (n: ts.Node): void => {
    if (found !== "") return;
    if (ts.isPropertyAssignment(n) && n.name.getText(sf) === "description")
      found = text(n.initializer);
    else ts.forEachChild(n, walk);
  };
  for (const s of sf.statements) if (ts.isExportAssignment(s)) walk(s);
  return found;
}

// --- reading a checkout ---------------------------------------------------------

/** What a shared part says of itself. */
export interface PartFacts {
  /** Its plugin's description. */
  says: string;
  /** The parts it draws with, by component. */
  drawsWith: string[];
  /**
   * The theme tokens no other shared part reads: its own settings. The app
   * stylesheet registers every colour as a class, so the part holding it
   * (ui-kit) neither counts as a reader nor has settings told apart here.
   */
  settings: string[];
}

export type PartCatalog = ReadonlyMap<string, PartFacts>;

/** The shared part a plugin source belongs to, by its `web/` folder. */
function partOfSource(rel: string): string | null {
  const dir = /^(.*?)\/(?:web|core)\//.exec(rel)?.[1];
  return dir === undefined ? null : sharedPartOfBarrel(`${dir}/web/index.ts`);
}

const isBarrel = (rel: string): boolean => /^.*?\/web\/index\.tsx?$/.test(rel);

/** Every shared part of the checkout, read from its web sources. */
export async function readPartCatalog(root: AppPath): Promise<PartCatalog> {
  const files = await listCandidateSources({
    root,
    grepArg: "",
    fixed: true,
    pathspecs: ["primitives", "ui"].flatMap((u) =>
      ["ts", "tsx", "css"].map((x) => `plugins/${u}/*/web/*.${x}`),
    ),
  });
  const byPart = new Map<string, { rel: string; src: string }[]>();
  for (const f of files) {
    if (/\/__tests__\/|\/testing\/|\.test\.tsx?$/.test(f.rel)) continue;
    const part = partOfSource(f.rel);
    if (part !== null) byPart.set(part, [...(byPart.get(part) ?? []), f]);
  }
  if (byPart.size === 0)
    throw new Error("part catalog: no shared part's web sources were found");
  const parts = [...byPart].flatMap(([part, sources]) => {
    const barrel = sources.find((f) => isBarrel(f.rel));
    return barrel === undefined ? [] : [{ part, sources, barrel }];
  });
  const used = await tokenVarsUsedBy(
    root,
    parts.map(({ sources }) =>
      sources.map((f) => ({ file: f.rel, content: f.src, classes: true })),
    ),
  );
  const stylesheet = partOfSource(APP_STYLESHEET_PATH);
  const readers = new Map<string, number>();
  parts.forEach(({ part }, i) => {
    if (part === stylesheet) return;
    for (const v of used[i]!) readers.set(v, (readers.get(v) ?? 0) + 1);
  });
  return new Map(
    parts.map(({ part, sources, barrel }, i) => {
      const inside = sources
        .filter((f) => f.rel.endsWith(".tsx"))
        .flatMap((f) => partsDrawnWith(f.src, f.rel));
      return [
        part,
        {
          says: descriptionOf(barrel.src),
          drawsWith: [...new Set(inside)].filter(
            (x) => !x.endsWith(`(${part})`),
          ),
          settings:
            part === stylesheet
              ? []
              : [...used[i]!].filter((v) => readers.get(v) === 1).sort(),
        },
      ];
    }),
  );
}

/** The component sources a module specifier names, seen from `from`; null: not found. */
function moduleSources(
  root: string,
  from: string,
  spec: string,
): { file: string; src: string }[] | null {
  const read = (rel: string) => ({
    file: rel,
    src: readFileSync(join(root, rel), "utf8"),
  });
  if (spec.startsWith(".")) {
    const base = join(dirname(from), spec);
    const rel = [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`].find(
      (f) => /\.tsx?$/.test(f) && existsSync(join(root, f)),
    );
    return rel === undefined ? null : [read(rel)];
  }
  // Another plugin's barrel: which file of it writes the component is not
  // followed, so every part its web half draws with counts.
  const dir = /^@(plugins\/.*\/web)$/.exec(spec)?.[1];
  if (dir === undefined || !existsSync(join(root, dir))) return null;
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx") && !f.includes("__tests__"))
    .map((f) => read(`${dir}/${f}`));
}

/** The calls a stamp can name, in the checkout the app was built from; none: that source is not the one built. */
export function readCallSites(
  root: string,
  at: { name: string; file: string; line: string },
): CallSite[] {
  const path = join(root, at.file);
  return existsSync(path)
    ? callsAt(readFileSync(path, "utf8"), at, (spec) =>
        moduleSources(root, at.file, spec),
      )
    : [];
}
