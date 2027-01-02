import ts from "typescript";
import type { FileFold } from "@plugins/plugin-meta/plugins/plugin-records/core";
import {
  findHandBuiltShapes,
  findHandBuiltShapesInCss,
  firstPerShape,
  type HandBuiltShapeHit,
  type HandBuiltShapeId,
} from "../core";

// The per-file half of `css:no-hand-built-shape`, as a fold kept along the
// directory tree: each stylesheet or module read on its own bytes, so a pass
// after an edit reads only the edited files.

/**
 * A cheap pre-filter for a module: text that could hold a CSS declaration
 * of one of the shapes. Only a module it matches is parsed for strings.
 */
const MAY_HOLD_SHAPE_CSS =
  /display\s*:\s*(?:inline-)?grid|grid(?:-template[\w-]*)?\s*:|overflow(?:-x|-inline)?\s*:|scroll-snap-type|:hover|:focus-within/;

/**
 * The CSS a module carries as string literals (a shadow root's stylesheet, an
 * injected `<style>`): each string or template literal holding a rule block,
 * read with the stylesheet detector as its source spells it (so its lines are
 * the file's), each `${…}` hole blanked — a hole is never a declaration —
 * and every hole's own expression visited for literals of its own.
 */
export function findHandBuiltShapesInModule(
  path: string,
  text: string,
): HandBuiltShapeHit[] {
  if (!MAY_HOLD_SHAPE_CSS.test(text)) return [];
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    false,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const hits: HandBuiltShapeHit[] = [];
  /** Read source[start, end) as CSS, the ranges in `holes` blanked. */
  const read = (
    start: number,
    end: number,
    holes: readonly (readonly [number, number])[] = [],
  ): void => {
    let css = text.slice(start, end);
    for (const [from, to] of holes) {
      const a = from - start;
      const b = to - start;
      css =
        css.slice(0, a) + css.slice(a, b).replace(/[^\n]/g, "_") + css.slice(b);
    }
    if (!css.includes("{")) return;
    const startLine = source.getLineAndCharacterOfPosition(start).line;
    for (const hit of findHandBuiltShapesInCss(css)) {
      hits.push({ ...hit, line: startLine + hit.line });
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      // Between the quotes, as written: an escaped newline stays one line.
      read(node.getStart(source) + 1, node.end - 1);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      // Each hole from its `${` to its `}`: the expression between them.
      const holes = node.templateSpans.map(
        (span) =>
          [
            span.expression.getFullStart() - 2,
            span.literal.getStart(source) + 1,
          ] as const,
      );
      read(node.getStart(source) + 1, node.end - 1, holes);
      for (const span of node.templateSpans) visit(span.expression);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

/** Every shape a feature file hand-builds: a stylesheet, or a module's CSS strings. */
export function handBuiltShapesOf(
  path: string,
  text: string,
): HandBuiltShapeHit[] {
  return firstPerShape(
    path.endsWith(".css")
      ? findHandBuiltShapesInCss(text)
      : findHandBuiltShapesInModule(path, text),
  );
}

/**
 * Every shape a file hand-builds in any spelling: its CSS (a stylesheet, or a
 * module's CSS strings), and a module's class names and style keys. What a
 * local part of the file must name in `tried`.
 */
export function allHandBuiltShapesOf(
  path: string,
  text: string,
): HandBuiltShapeHit[] {
  return firstPerShape([
    ...handBuiltShapesOf(path, text),
    ...findHandBuiltShapes(path, text),
  ]);
}

/** One place a feature file hand-builds a shape. */
export interface ShapeHit extends HandBuiltShapeHit {
  /** Repo-relative path. */
  path: string;
  /** Every shape the file builds, class names included ({@link allHandBuiltShapesOf}). */
  builds: HandBuiltShapeId[];
}

export const handBuiltShapeFold: FileFold<null, ShapeHit[]> = {
  url: import.meta.url,
  scan: (src, rel) => {
    const hits = handBuiltShapesOf(rel, src);
    if (hits.length === 0) return [];
    const builds = allHandBuiltShapesOf(rel, src).map((h) => h.shape);
    return hits.map((hit) => ({ ...hit, path: rel, builds }));
  },
  combine: (parts) => parts.flat(),
};
