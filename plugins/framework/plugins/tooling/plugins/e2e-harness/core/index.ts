// The runtime-neutral half of the e2e harness: what OTHER runtimes need to know
// about e2e scripts without running one. The path convention (the `run` command
// reads it to decide whether a script is an `e2e` op), a script's declaration,
// and whether a sleep of the machine cut a run. The
// harness itself (browser, target, report) stays in `e2e/`, which only e2e
// scripts import.
export { isE2eScriptPath } from "./internal/e2e-path";
export { MANUAL_REASONS, e2eScriptSchema } from "./internal/declaration";
export type { E2eScript, ManualReason } from "./internal/declaration";
export {
  RUN_CUTTING_SLEEP_MS,
  sleepThatCutRun,
} from "./internal/slept-through";
