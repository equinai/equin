import type { DebtableRuleId, ExemptableRuleId } from "./rule-ids.generated";
import type { SharedPart } from "./shared-parts.generated";

/**
 * One exemption, as a plugin declares it in its own `exempt/index.ts`: these
 * of MY files may violate `rule`, and why.
 *
 * `paths` are relative to the declaring plugin's directory. Each is a file or
 * a directory (its whole subtree, child plugins included); `"."` is the whole
 * plugin. No globs, and no `..` or absolute path: a plugin can only exempt its
 * own files, which is what makes the exemption the exempted plugin's to own.
 */
export type Exemption =
  SanctionedExemption | DebtExemption | LocalPartExemption;

interface ExemptionBase {
  /** A contributed lint rule (`<ns>/<rule>`) or an id a check declares `exemptable`. */
  rule: ExemptableRuleId;
  paths: readonly string[];
  /** Why these files may violate the rule — the sentence a reviewer reads. */
  reason: string;
}

/** A permanent, legitimate use: the one sanctioned home of an idiom. */
export interface SanctionedExemption extends ExemptionBase {
  kind: "sanctioned";
}

/** A violation that should not exist and is tracked for removal. */
export interface DebtExemption extends ExemptionBase {
  kind: "debt";
  /** Any exemptable id but one its owner declares `noDebt` (sanctioned-only). */
  rule: DebtableRuleId;
  /** The task that removes it. */
  task: string;
}

/**
 * A component this plugin wrote for a shape the shared vocabulary lacks: a
 * permanent exemption like `sanctioned`, kept a kind of its own so the census
 * of local parts is one filter (`./equin exempt list --local-parts`), not a
 * reason prefix lost among the sanctioned entries. `part` names the shape, so
 * the same shape declared in several apps can be seen (and promoted).
 *
 * `tried` is the claim that the shape is missing, made checkable: the shared
 * parts this file was weighed against, each with what it lacks — or, when one
 * does fit, the task moving the file onto it. A name that is no shared part is
 * a tsc error (`SharedPart`, generated from the plugin tree), and the list
 * cannot be empty.
 */
export interface LocalPartExemption extends ExemptionBase {
  kind: "local-part";
  /** The part's name: the shape, in a word or two (`Block`, `DeviceFrame`). */
  part: string;
  /** The shared parts tried, at least one. */
  tried: readonly [TriedPart, ...TriedPart[]];
}

/**
 * One shared part a local part was weighed against. Either it `lacks`
 * something this shape needs (what, in a sentence: a reviewer reads it, and
 * the part's owner reads the census of them to see what to add), or it
 * `fits` and the file is debt toward it: the task that moves the file onto
 * the part.
 */
export type TriedPart =
  | { part: SharedPart; lacks: string; fits?: never }
  | { part: SharedPart; fits: `task-${string}`; lacks?: never };

export type ExemptionKind = Exemption["kind"];

/** What an `exempt/index.ts` default-exports: `[...] satisfies Exemptions`. */
export type Exemptions = readonly Exemption[];

/**
 * One path of one declared exemption, resolved against the repo. Matching is
 * by repo-relative prefix: `target` covers itself and, when it is a
 * directory, everything under it.
 */
export type ResolvedExemption =
  | (ResolvedBase & { kind: "sanctioned" })
  | (ResolvedBase & { kind: "debt"; task: string })
  | (ResolvedBase & {
      kind: "local-part";
      part: string;
      tried: readonly ResolvedTriedPart[];
    });

/**
 * A {@link TriedPart} as loaded. `part` is a string here: the loader checks the
 * entry's shape, `exempt:manifests-valid` checks the name against the parts on
 * disk (as it does rule ids against the live rules).
 */
export type ResolvedTriedPart =
  { part: string; lacks: string } | { part: string; fits: string };

interface ResolvedBase {
  /** The rule id exactly as declared (validated against the live rule set by `exempt:manifests-valid`). */
  rule: string;
  /** The declaring plugin, relative to `plugins/` (`infra/plugins/jobs`). */
  plugin: string;
  /** Repo-relative path of the declaring manifest (`plugins/<plugin>/exempt/index.ts`). */
  manifest: string;
  /** The path as written in the manifest (`server/internal/x.ts`, `"."`). */
  path: string;
  /** Repo-relative resolved path (`plugins/<plugin>/server/internal/x.ts`). */
  target: string;
  reason: string;
}

/**
 * What one path of one exemption covers, read from a manifest of any schema
 * version (`readManifestCoverage`): the base side of a ratchet. A
 * {@link ResolvedExemption} is one too; `kind` is a string because an older
 * manifest may name a kind that no longer exists.
 */
export interface ExemptionCoverage {
  rule: string;
  kind: string;
  plugin: string;
  manifest: string;
  path: string;
  target: string;
}
