// `core/` here means RUNTIME-NEUTRAL NODE, not web-safe: the binding is
// `bun:ffi` (as packages/proc-rusage). Never import it from `web/`.
export {
  GroupSignalRefusedError,
  signalProcessGroup,
} from "./internal/group-signal";
export type { GroupSignalOutcome } from "./internal/group-signal";
export {
  BACKGROUND_PRIORITY,
  demoteToBackground,
  listProcesses,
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
  ListedProcess,
  ProcessEntry,
  ProcessGroup,
  ProcessList,
  ProcessTable,
} from "./internal/proc-table";
