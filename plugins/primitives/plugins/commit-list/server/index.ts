import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";

export { LOG_FORMAT, parseGitLog } from "./internal/parse-git-log";
export {
  GitError,
  WorktreeGoneError,
  containsCommit,
  runGit,
  tryRunGit,
} from "./internal/run-git";
export type { GitResult } from "./internal/run-git";
export {
  committedPaths,
  diffWorktree,
  underOneHead,
} from "./internal/diff-worktree";
export type { ChangedPaths, HeadRead } from "./internal/diff-worktree";
export {
  parseDiffNameStatusZ,
  parseDiffNumstatZ,
  parseDiffRawNumstatZ,
} from "./internal/parse-diff-z";
export type {
  NameStatusRecord,
  RawNumstatRecord,
} from "./internal/parse-diff-z";

export default {
  description:
    "Git log parser, `git diff -z` name-status / numstat / raw+numstat parsers, the runGit invocation, diffWorktree (a checkout's diff against a commit, limited to the paths that can differ) and commit row types for reuse across plugins.",
} satisfies ServerPluginDefinition;
