/**
 * The data a parts mapping's scenes need, put in the build by the mapping
 * itself: a mapping's `seeds` entry names a module (`<plugin>/e2e/<name>.ts`,
 * from the repo root) whose default export is a `MappingSeed`, and
 * compare-diff runs it before each state the entry applies to — before that
 * state's session opens, so the app loads on the seeded data.
 *
 * Without it a mapping's setup clicks found the data only on a build that
 * happened to hold it (someone ran the seed script by hand first): on any
 * other build the state failed unmeasured, a click matching nothing.
 *
 * A seed writes the deploy the run targets — never main: the run refuses
 * every seed unless it targets a local worktree deploy, and `openDeployDb`
 * refuses main as well. It throws when it cannot seed (the state then fails
 * under its own name), and is safe to run again: it runs once per state.
 *
 * The module has no top-level effects (compare-diff imports it by path); a
 * script that seeds the same data by hand imports it and calls `run`.
 */
export interface MappingSeed {
  /** What it leaves in the build, in a few words: printed with each run. */
  readonly what: string;
  /** Seed the build for this state; answers one line saying where it left it. */
  run(ctx: MappingSeedContext): Promise<string>;
}

export interface MappingSeedContext {
  /** The mock's state about to be measured: a scene's name, or `start`. */
  readonly state: string;
}
