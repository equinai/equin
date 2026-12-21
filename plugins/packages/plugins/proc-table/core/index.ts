// `core/` here means RUNTIME-NEUTRAL NODE, not web-safe: the binding is
// `bun:ffi` (as packages/proc-rusage). Never import it from `web/`.
export {
  BACKGROUND_PRIORITY,
  demoteToBackground,
  processArgv,
  processArgv0,
  processPath,
  schedulingPriority,
  readProcessGroup,
  readProcessTable,
} from "./internal/proc-table";
export type {
  Demotion,
  GroupProcess,
  ProcessEntry,
  ProcessGroup,
  ProcessTable,
} from "./internal/proc-table";
