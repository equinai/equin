// A throwaway git repo a check's input-keyed read-set is recorded and
// revalidated against, the way the check runner drives it.
export { createReadSetRepo, type ReadSetRepo } from "./read-set-repo";
// The repo's file set as a plain sorted array, for a test that builds a
// fixture repo and runs a check's selection over it (a check reads ctx.repo()).
export { listRepoFiles } from "../repo-files";
// One check's body over such a repo, its exemptions and the verdict on unused
// ones included — what the runner answers for it.
export { runCheckOver } from "./run-check";
