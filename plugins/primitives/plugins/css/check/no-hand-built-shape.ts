import { defineFoldCheck } from "@plugins/framework/plugins/tooling/plugins/checks/core";
import {
  loadExemptions,
  type LocalPartExemption,
  type ResolvedExemption,
  type TriedPart,
} from "@plugins/framework/plugins/tooling/plugins/exempt/core";
import { pluginDirOfRepoPath } from "@plugins/framework/plugins/plugin-id/core";
import { HAND_BUILT_SHAPES, type HandBuiltShapeId } from "../core";
import { handBuiltShapeFold, type ShapeHit } from "./hand-built-shape.scan";

/** The check's id; each shape is exempted on its own `<id>:<shape>`. */
export const NO_HAND_BUILT_SHAPE = "css:no-hand-built-shape" as const;

/** The exemptable id of one shape: `css:no-hand-built-shape:grid`, … */
export function shapeRuleId<S extends HandBuiltShapeId>(
  shape: S,
): `${typeof NO_HAND_BUILT_SHAPE}:${S}` {
  return `${NO_HAND_BUILT_SHAPE}:${shape}`;
}

const SHAPE_IDS = Object.keys(HAND_BUILT_SHAPES) as HandBuiltShapeId[];
/** This check's exemptable ids. */
const OWN_IDS: ReadonlySet<string> = new Set(SHAPE_IDS.map(shapeRuleId));

/**
 * The shapes each file may hand-build on the word of a local part declared
 * under ANOTHER rule id, by file. A local part whose `tried` names a shape's
 * part has made the claim this check asks for — it weighed the part and says
 * what it lacks, or the task moving it there — whichever rule it was written
 * for, and `css:local-part-tried-what-it-hand-builds` holds that claim to the
 * file. A local part names one file (the loader refuses a directory), so the
 * target is the file.
 *
 * A local part declared for the shape's own id is an exemption of this check,
 * and is answered by `ctx.exempt` like any other: answered here, it would be
 * reported as one that suppressed nothing. So a claim made for another of
 * this check's shapes stands aside for such a local part (not for a debt entry,
 * which a local part replaces) — a file with an entry per shape
 * has each entry suppress its own hit, though each one's `tried` names every
 * shape the file builds. A claim made for a rule outside this check (a
 * spacing rule) does not: an entry added beside it is redundant, and reported.
 */
export function shapesClaimedElsewhere(
  entries: readonly ResolvedExemption[],
): Record<string, HandBuiltShapeId[]> {
  const localParts = entries.filter((e) => e.kind === "local-part");
  const out: Record<string, HandBuiltShapeId[]> = {};
  for (const file of new Set(localParts.map((e) => e.target))) {
    const here = localParts.filter((e) => e.target === file);
    out[file] = SHAPE_IDS.filter((shape) => {
      const claims = here.filter((e) =>
        e.tried.some((t) => t.part === HAND_BUILT_SHAPES[shape].part),
      );
      return (
        claims.some((e) => !OWN_IDS.has(e.rule)) ||
        (claims.length > 0 && !here.some((e) => e.rule === shapeRuleId(shape)))
      );
    });
  }
  return out;
}

/** The `tried` entry a local part names a shape's part with. */
function suggestedTried(shape: HandBuiltShapeId): TriedPart {
  return {
    part: HAND_BUILT_SHAPES[shape].part,
    lacks: "<what it does not do here>",
  };
}

/** The manifest of the plugin holding a repo path, and the path as it spells it. */
function ownManifest(path: string): { manifest: string; path: string } {
  const plugin = pluginDirOfRepoPath(path);
  if (plugin === null) throw new Error(`${path} is in no plugin`);
  return {
    manifest: `${plugin}/exempt/index.ts`,
    path: path.slice(plugin.length + 1),
  };
}

/**
 * What to declare for the file of an offending hit, one line each, naming the
 * manifest it goes in: a new entry, or what the `tried` of each local part it
 * already has is missing (a second entry beside one would be refused: every
 * local part of a file names every shape the file builds). Built from every
 * shape the file builds, not only the offending ones, for the same reason.
 *
 * What the file's other entries become is said too. A local part for a rule
 * outside this check, once it names every shape, answers for the file alone,
 * so it is the one to extend and this check's own entries for the file go. A
 * local part for a shape the file no longer builds is no entry to extend, and
 * is reported as stale on its own. An entry covering a whole directory is not
 * mentioned (other files may need it); when it no longer suppresses anything,
 * the next run says so.
 *
 * The new entry is typed as a manifest entry, so a field the manifest refuses
 * is a tsc error here, and printed as JSON, which a manifest takes as written;
 * the suite runs the checks on what is printed.
 */
function suggestions(
  hit: ShapeHit,
  entries: readonly ResolvedExemption[],
): string[] {
  const builtIds = new Set<string>(hit.builds.map(shapeRuleId));
  const ofFile = entries.filter((e) => e.target === hit.path);
  const localParts = ofFile.filter((e) => e.kind === "local-part");
  const outside = localParts.filter((e) => !OWN_IDS.has(e.rule));
  const kept =
    outside.length > 0
      ? outside
      : localParts.filter((e) => builtIds.has(e.rule));
  const extend = kept.flatMap((e) => {
    const missing = hit.builds.filter(
      (s) => !e.tried.some((t) => t.part === HAND_BUILT_SHAPES[s].part),
    );
    if (missing.length === 0) return [];
    return [
      `in ${e.manifest}, add to \`tried\` of ${e.path}'s entry for ${e.rule}: ${missing.map((s) => JSON.stringify(suggestedTried(s))).join(", ")}`,
    ];
  });
  const own = ownManifest(hit.path);
  const entry: LocalPartExemption = {
    rule: shapeRuleId(hit.shape),
    paths: [own.path],
    kind: "local-part",
    part: "<Name>",
    tried: [
      suggestedTried(hit.shape),
      ...hit.builds.filter((s) => s !== hit.shape).map(suggestedTried),
    ],
    reason: "<why this file draws it itself>",
  };
  const redundant = ofFile.filter((e) =>
    e.kind === "local-part"
      ? outside.length > 0 && OWN_IDS.has(e.rule)
      : builtIds.has(e.rule),
  );
  return [
    ...(extend.length > 0
      ? extend
      : [`in ${own.manifest}, add: ${JSON.stringify(entry)}`]),
    ...redundant.map(
      (e) =>
        `in ${e.manifest}, drop ${e.path} from the ${e.kind} entry for ${e.rule} (delete the entry when it is its only path)`,
    ),
  ];
}

/** A stylesheet, or a module that may carry CSS strings. */
function isShapeSource(path: string): boolean {
  return (
    path.endsWith(".css") || (/\.tsx?$/.test(path) && !path.endsWith(".d.ts"))
  );
}

/**
 * `css:no-hand-built-shape` — no feature stylesheet, and no CSS string in a
 * feature module, builds a grid, a sideways scroller or a hover reveal: the
 * shapes `Grid`, `Scroll axis="x"` and `hover-reveal` draw
 * (`HAND_BUILT_SHAPES`, read by `findHandBuiltShapesInCss`). Each shape is
 * its own exemptable id (`css:no-hand-built-shape:grid`, `…:sideways-scroll`,
 * `…:hover-reveal`): `plugins/primitives` and `plugins/ui` own the shapes and
 * exempt themselves; an app not moved onto the parts yet carries a debt
 * entry (held by `surface-parts:debt-only-shrinks`); a component none of the
 * parts draws is a local part whose `tried` names the part — for this id or
 * for a spacing rule, the claim is the same and
 * `css:local-part-tried-what-it-hand-builds` holds it to the file.
 *
 * The class-name half is lint: `layout/no-adhoc-layout` refuses `grid*` and
 * `overflow-*` classes, `hover-reveal-safety/no-hand-hover-reveal` a class
 * set that hides at rest and shows on hover or focus-within.
 *
 * No flaw: a stylesheet is free text, so no API can stop a declaration from
 * being written; what feature CSS may not build is checked, as
 * `surface-parts:no-spacing-in-feature-css` checks its spacing.
 */
export const noHandBuiltShape = defineFoldCheck<
  null,
  ShapeHit[],
  readonly ResolvedExemption[]
>({
  id: NO_HAND_BUILT_SHAPE,
  // Like the lint rules: test and e2e files are not part of the app.
  outOfScope: ["test", "e2e"],
  description:
    'no feature stylesheet, or CSS string in a feature module, hand-builds a grid, a sideways scroller or a hover reveal (Grid, Scroll axis="x", hover-reveal draw them)',
  exemptable: {
    [shapeRuleId("grid")]:
      "hand-builds a grid in CSS (display: grid with tracks, grid-template*) — a primitive that owns it, a declared local part, or an app not moved onto <Grid> yet",
    [shapeRuleId("sideways-scroll")]:
      'hand-builds a sideways scroller in CSS (overflow-x, two-value overflow, x scroll snap) — a primitive that owns it, a declared local part, or an app not moved onto <Scroll axis="x"> yet',
    [shapeRuleId("hover-reveal")]:
      "hand-builds a hover reveal in CSS (opacity / visibility / display under a hovered or focus-within ancestor) — a primitive that owns it, a declared local part, or an app not moved onto hover-reveal yet",
  },
  context: () => null,
  files: (repo) => repo.under("plugins").filter(isShapeSource),
  // The local parts' claims: read from the manifests, never from the files.
  facts: async (ctx) => loadExemptions(await ctx.repo()),
  fold: handBuiltShapeFold,
  async verdict(hits, { facts: entries }, ctx) {
    const claimed = shapesClaimedElsewhere(entries);
    const exempt = new Map(
      await Promise.all(
        SHAPE_IDS.map(
          async (id) => [id, await ctx.exempt(shapeRuleId(id))] as const,
        ),
      ),
    );
    const offenders: string[] = [];
    /** Each offending file's first hit. */
    const firstHit = new Map<string, ShapeHit>();
    for (const hit of hits) {
      const shape = HAND_BUILT_SHAPES[hit.shape];
      if (claimed[hit.path]?.includes(hit.shape) === true) continue;
      if (exempt.get(hit.shape)!.skips(hit.path)) continue;
      if (!firstHit.has(hit.path)) firstHit.set(hit.path, hit);
      offenders.push(
        `${hit.path}:${hit.line} hand-builds ${shape.label} (${hit.text}) — ${shape.spelling}`,
      );
    }
    if (offenders.length === 0) return { ok: true };
    return {
      ok: false,
      message: `${offenders.length} hand-built shape(s) in feature CSS that a shared part draws:\n    ${offenders.sort().join("\n    ")}`,
      hint:
        'Draw it with the part: <Grid minCellWidth> (primitives/css/grid), <Scroll axis="x"> (primitives/css/scroll), useHoverReveal() / hoverRevealGroup + hoverRevealTarget (primitives/hover-reveal) — or a DataView view, which draws a gallery, a masonry and a row\'s hover actions. ' +
        "Only a component none of them draws keeps its CSS, declared a local part in its plugin's exempt/index.ts whose `tried` names the part — one entry per file, added to when the file already has one (for any rule). Here:\n    " +
        [...firstHit]
          .sort(([a], [b]) => a.localeCompare(b))
          .flatMap(([, hit]) => suggestions(hit, entries))
          .join("\n    "),
    };
  },
});
