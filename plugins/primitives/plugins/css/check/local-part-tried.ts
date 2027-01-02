import type {
  Check,
  CheckResult,
} from "@plugins/framework/plugins/tooling/core";
import {
  loadExemptions,
  type ResolvedExemption,
} from "@plugins/framework/plugins/tooling/plugins/exempt/core";
import { HAND_BUILT_SHAPES } from "../core";
import { allHandBuiltShapesOf } from "./hand-built-shape.scan";

/**
 * What a local part's file hand-builds that its `tried` does not name: for each
 * `local-part` exemption, each shape of `HAND_BUILT_SHAPES` the file builds
 * (a grid, a sideways scroller, a hover reveal) whose shared part is not among
 * the parts the entry says it tried. Pure over the entries and their texts.
 */
export function untriedShapes(
  entries: readonly ResolvedExemption[],
  textOf: (path: string) => string | null,
): string[] {
  const problems: string[] = [];
  for (const e of entries) {
    if (e.kind !== "local-part") continue;
    const text = textOf(e.target);
    // A local part names one file (the loader refuses a directory), so null
    // is a stale path, which exempt:manifests-valid reports.
    if (text === null) continue;
    const tried = new Set<string>(e.tried.map((t) => t.part));
    for (const hit of allHandBuiltShapesOf(e.target, text)) {
      const shape = HAND_BUILT_SHAPES[hit.shape];
      if (tried.has(shape.part)) continue;
      problems.push(
        `${e.target}:${hit.line} hand-builds ${shape.label} (${hit.text}), but local part ${e.part} (${e.manifest}, ${e.rule}) does not say it tried ${shape.part}`,
      );
    }
  }
  return problems;
}

/**
 * `css:local-part-tried-what-it-hand-builds` — a local part that hand-builds a
 * grid, a sideways scroller or a hover reveal names the shared part that
 * draws it (`Grid`, `Scroll`, `hover-reveal`) among the parts it tried, with
 * what that part lacks or the task moving the file onto it.
 *
 * No flaw: what a file builds is a fact about another file's text, which the
 * manifest's type cannot see. The type holds the rest (a real part name, a
 * non-empty list); this check holds the link between the claim and the file.
 */
export const localPartTried: Check = {
  id: "css:local-part-tried-what-it-hand-builds",
  description:
    "a local-part exemption whose file hand-builds a grid, a sideways scroller or a hover reveal names Grid, Scroll or hover-reveal among the shared parts it tried",
  async run(ctx): Promise<CheckResult> {
    const repo = await ctx.repo();
    const entries = (await loadExemptions(repo)).filter(
      (e) => e.kind === "local-part",
    );
    const texts = new Map<string, string | null>();
    await Promise.all(
      entries.map(async (e) => texts.set(e.target, await repo.read(e.target))),
    );
    const problems = untriedShapes(entries, (p) => texts.get(p) ?? null);
    if (problems.length === 0) return { ok: true };
    return {
      ok: false,
      message: `${problems.length} local part(s) hand-build a shape a shared part draws without saying they tried it:\n    ${problems.join("\n    ")}`,
      hint: 'Use the shared part, or add it to the entry\'s `tried` in its exempt/index.ts: `{ part: "primitives/css/grid", lacks: "<what this shape needs that it does not do>" }`, or `{ part, fits: "task-…" }` when it fits and a task moves the file onto it.',
    };
  },
};
