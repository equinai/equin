export type {
  DebtExemption,
  Exemption,
  ExemptionCoverage,
  ExemptionKind,
  Exemptions,
  ResolvedExemption,
  LocalPartExemption,
  ResolvedTriedPart,
  SanctionedExemption,
  TriedPart,
} from "./types";
export type { SharedPart } from "./shared-parts.generated";
export {
  SHARED_PART_BARREL_GLOBS,
  SHARED_PART_UMBRELLAS,
  sharedPartOfBarrel,
  sharedPartsIn,
} from "./shared-parts";
export type { ExemptableRuleId } from "./rule-ids.generated";
export {
  FILE_CATEGORIES,
  FILE_CATEGORY_GLOBS,
  NON_APP_FILE_CATEGORIES,
  categoryGlobs,
  isInAnyCategory,
  isInCategory,
} from "./file-category";
export type { FileCategory } from "./file-category";
export {
  covers,
  manifestPathError,
  manifestPathOf,
  readManifestCoverage,
  resolveManifest,
  resolveTarget,
} from "./resolve";
export {
  exemptManifestPaths,
  isLintRuleId,
  loadExemptions,
  ruleIdProblems,
  triedPartProblems,
} from "./load";
export type { ManifestSource } from "./load";
export {
  createExemptionIndex,
  describeExemption,
  describeKind,
} from "./matcher";
export type { ExemptionIndex, ExemptionMatcher } from "./matcher";
