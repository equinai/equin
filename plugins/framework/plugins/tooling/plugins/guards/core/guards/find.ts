import { defineGuard } from "../define-guard";
import { findCall } from "../parse-shell";
import type { BashInput } from "../types";

export const findGuard = defineGuard<BashInput>({
  name: "find",
  matcher: "Bash",
  check(input) {
    const cmd = input.command;
    if (!cmd) return null;
    const unscoped = findCall(
      cmd,
      (c) =>
        c.name === "find" &&
        !c.args.includes("-prune") &&
        !c.args.includes("-maxdepth"),
    );
    if (!unscoped) return null;
    return {
      blocked:
        "`find` without -maxdepth or -prune also walks gitignored folders (node_modules, .claude/worktrees).",
      why: "In a worktree that is about 5x the files, and the matches in node_modules bury the useful ones. From the main checkout it walks every agent's worktree: millions of files.",
      hint: "Use `rg --files -g '<glob>'` or `fd '<regex>'`: they skip gitignored files. If you need find's predicates (-mtime/-size/-perm/etc.), scope with -maxdepth N or -prune (e.g. `find . \\( -name node_modules -o -name .git -o -name .claude \\) -prune -o -name '*.ts' -print`).",
    };
  },
});
