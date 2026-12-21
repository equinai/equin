import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import {
  describeExemption,
  loadExemptions,
  readManifestCoverage,
  type ExemptionCoverage,
} from "@plugins/framework/plugins/tooling/plugins/exempt/core";
import type {
  Check,
  CheckResult,
} from "@plugins/framework/plugins/tooling/core";
import {
  addedExemptions,
  followMoves,
  heldExemptions,
  pathBeforeMoves,
} from "./debt";
import {
  PLUGIN_MOVES_FILE,
  parsePluginMoves,
  pluginMoveKey,
  readPluginMovesSync,
  type PluginMove,
} from "@plugins/plugin-meta/plugins/relocate/core";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { RATCHETED_RULES } from "./rules";

// Wedge-breaker for metadata-only git reads; see format/core's
// `GIT_TIMEOUT_MS` for why it is generous.
const GIT_TIMEOUT_MS = 60_000;

/** A git read that must succeed: its stdout, or a throw naming the failure. */
async function git(root: string, args: string[]): Promise<string> {
  const result = await spawnCaptured(["git", ...args], {
    cwd: root,
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (result.exitCode !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed in ${root} (${result.ended}): ${result.stderr.trim()}`,
    );
  }
  return result.stdout;
}

/** The plugin a manifest path belongs to (`plugins/<plugin>/exempt/index.ts`). */
function pluginOf(manifest: string): string {
  return manifest.slice("plugins/".length, -"/exempt/index.ts".length);
}

/**
 * The manifests that could cover `target` (a repo-relative path): the one of
 * every plugin the path is in or under. A base entry covers a target only
 * from a manifest of such a plugin, since a manifest exempts its own files.
 */
export function manifestsAbove(target: string): string[] {
  const segments = target.split("/");
  const out: string[] = [];
  // `plugins/a`, `plugins/a/plugins/b`, …: every prefix ending on a plugin.
  for (let i = 2; i <= segments.length; i += 2) {
    if (segments[i - 2] !== "plugins") break;
    out.push(`${segments.slice(0, i).join("/")}/exempt/index.ts`);
  }
  return out;
}

/**
 * The entries of one base-side manifest (its evaluated default export) the
 * ratchet holds. Read for coverage alone (`readManifestCoverage`): a field
 * today's schema requires and the base's manifest predates (`tried` on a
 * local part, 9593bf7bc5) must not make the base unreadable.
 */
export function heldInManifest(
  plugin: string,
  value: unknown,
): ExemptionCoverage[] {
  return heldExemptions(readManifestCoverage(plugin, value), RATCHETED_RULES);
}

/**
 * The exemptions the ratchet holds that could cover one of `targets`, as the
 * manifests declared them at commit `base`, and the ratcheted rules those
 * manifests name. Each manifest is evaluated, not text-scanned: it is plain
 * data whose only imports are types. It is read for its coverage only
 * ({@link heldInManifest}), never judged by today's schema: the base may
 * predate it. A manifest the base lacks contributes nothing; any other
 * failure to read one throws.
 *
 * A rule has a baseline at that base once this ratchet listed it there
 * (`rules.ts` at the base names it) or a manifest there named it. The
 * commit that adds a rule to the ratchet also adds its first entries, so
 * that commit is judged against nothing; every later one against the base,
 * even after the rule's last entry is gone.
 */
async function heldAtBase(
  root: string,
  base: string,
  dir: string,
  targets: readonly string[],
  moves: readonly PluginMove[],
): Promise<{ held: ExemptionCoverage[]; baselined: Set<string> }> {
  // A target under a plugin moved since the base was declared by the
  // manifests above where it lived then.
  const candidates = [
    ...new Set(
      targets.flatMap((t) => [
        ...manifestsAbove(t),
        ...manifestsAbove(pathBeforeMoves(t, moves)),
      ]),
    ),
  ].sort();
  // One listing: which of the candidates exist at the base.
  const manifests = (
    await git(root, ["ls-tree", "-r", "--name-only", base, "--", ...candidates])
  )
    .split("\n")
    .filter((line) => line.length > 0);
  const held: ExemptionCoverage[] = [];
  const baselined = new Set<string>();
  for (const manifest of manifests) {
    const text = await git(root, ["show", `${base}:${manifest}`]);
    // Cheap pre-filter: a manifest naming none of the rules holds nothing of ours.
    if (![...RATCHETED_RULES].some((rule) => text.includes(rule))) continue;
    const plugin = pluginOf(manifest);
    const file = join(dir, `${plugin.replace(/[^a-z0-9]+/gi, "_")}.ts`);
    await writeFile(file, text);
    const mod = (await import(file)) as { default: unknown };
    const entries = heldInManifest(plugin, mod.default);
    for (const e of entries) baselined.add(e.rule);
    held.push(...entries);
  }
  // A rule this ratchet already listed at the base is held there even when
  // no manifest named it (its last debt paid, no umbrella entry): nothing
  // exempt is its baseline, not "no baseline".
  const rulesFile = relative(
    root,
    fileURLToPath(new URL("./rules.ts", import.meta.url)),
  );
  const listed = (
    await git(root, ["ls-tree", "--name-only", base, "--", rulesFile])
  ).trim();
  if (listed.length > 0) {
    const rulesAtBase = await git(root, ["show", `${base}:${rulesFile}`]);
    for (const rule of RATCHETED_RULES) {
      if (rulesAtBase.includes(`"${rule}"`)) baselined.add(rule);
    }
  }
  return { held: followMoves(held, moves), baselined };
}

/**
 * The plugin moves made since `base`: the ledger's entries now that the
 * base's ledger lacks, in the order they were made (`./equin plugin move`
 * appends one in the same change as the move).
 */
async function movesSince(root: string, base: string): Promise<PluginMove[]> {
  const listed = (
    await git(root, ["ls-tree", "--name-only", base, "--", PLUGIN_MOVES_FILE])
  ).trim();
  const atBase =
    listed.length === 0
      ? []
      : parsePluginMoves(
          await git(root, ["show", `${base}:${PLUGIN_MOVES_FILE}`]),
        );
  const known = new Set(atBase.map(pluginMoveKey));
  return readPluginMovesSync(asAppPath(root)).filter(
    (m) => !known.has(pluginMoveKey(m)),
  );
}

/**
 * `surface-parts:debt-only-shrinks` — an exemption from the spacing rules,
 * or from the hand-built shape rules
 * (`css:no-hand-built-shape:*`, `hover-reveal-safety/no-hand-hover-reveal`)
 * (`kind: "debt"` or `"sanctioned"`) covers
 * nothing the merge base with `main` did not already exempt, rule by rule.
 * A plugin moved since the
 * base (relocate's ledger) carries its base entries to its new path.
 *
 * The debt entries were generated once, one per app that hand-picks spacing
 * today; the sanctioned ones are the two umbrellas that own spacing. They are
 * how an unmigrated app keeps building. A migration narrows or deletes its
 * app's entry; adding or widening one would be the way around the rule, so it
 * is refused: new feature code uses parts, or declares a local part (one file,
 * by the manifest schema).
 *
 * Not held: a per-site `eslint-disable` of the lint rule, and an entry that
 * outlived its app's migration (a directory exemption of a lint rule is not
 * reported unused).
 *
 * No flaw: an exemption manifest is the exempted plugin's own file, and "this
 * list may only lose coverage" is a fact about two commits, which no type can
 * state.
 */
export const debtOnlyShrinks: Check = {
  id: "surface-parts:debt-only-shrinks",
  description:
    "no new exemption from the surface-parts spacing rules or the hand-built shape rules (css:no-hand-built-shape:*, hover-reveal-safety/no-hand-hover-reveal): a debt or sanctioned entry must be covered by one at the merge base with main",

  // The verdict reads `git merge-base`, a ref read the working-tree hash does
  // not cover: main advancing must re-run this. Same shape as
  // `lint-directives-stable`'s.
  cacheSignature() {
    try {
      const proc = Bun.spawnSync(["git", "merge-base", "HEAD", "main"], {
        cwd: process.cwd(),
        stdout: "pipe",
        stderr: "pipe",
      });
      if (!proc.success) return null;
      const base = proc.stdout.toString().trim();
      return base.length > 0 ? base : null;
      // eslint-disable-next-line promise-safety/no-bare-catch, promise-safety/no-absorbed-failure -- a signature is a pure best-effort optimization; any failure (no git, no main ref) safely degrades to "never cache" (return null), which only re-runs the check
    } catch {
      return null;
    }
  },

  async run(ctx): Promise<CheckResult> {
    const repo = await ctx.repo();
    const root = repo.root;
    const base = (await git(root, ["merge-base", "HEAD", "main"])).trim();
    if (base.length === 0) {
      throw new Error(`git merge-base HEAD main produced no sha in ${root}`);
    }
    const now = heldExemptions(await loadExemptions(repo), RATCHETED_RULES);
    if (now.length === 0) return { ok: true };

    const dir = await mkdtemp(join(tmpdir(), "surface-parts-debt-"));
    try {
      const { held, baselined } = await heldAtBase(
        root,
        base,
        dir,
        now.map((e) => e.target),
        await movesSince(root, base),
      );
      const added = addedExemptions(
        now.filter((e) => baselined.has(e.rule)),
        held,
      );
      if (added.length === 0) return { ok: true };
      return {
        ok: false,
        message: `${added.length} exemption(s) from the spacing and hand-built shape rules cover what the merge base ${base.slice(0, 10)} did not exempt:\n    ${added.map(describeExemption).join("\n    ")}`,
        hint: 'These exemptions only shrink: an entry may be narrowed or deleted, never added or widened. New feature code states no inset: put it in a surface (PaneChrome layout, Part.Panel, Part.Card) and draw its content with a shared component (a DataView view, Grid, Scroll, hover reveal, IconButton), or, last, declare the one component that needs its own spacing a local part (`kind: "local-part"`, `part: "<Name>"`, `tried`, its file) in the plugin\'s exempt/index.ts. A local part is for padding or a shape no shared part draws (its `tried` names the part). See plugins/primitives/plugins/css/plugins/surface-parts/CLAUDE.md.',
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
};
