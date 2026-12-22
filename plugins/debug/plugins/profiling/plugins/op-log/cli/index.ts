// The op log's CLI half: the writer an op process records itself with
// (`createOpProfiler`, writing synchronously — an event must be on disk before
// the process can die) and the direct fold of the file `./equin await` reads,
// which must never depend on the DB. A backend reads ops from op-store's rows
// and writes through `appendOpLog` (the server barrel), never from here.
export { appendOpLogSync } from "./internal/jsonl";
export { createOpProfiler, PROGRESS_INTERVAL_MS } from "./internal/profiler";
export type {
  OpenStepOptions,
  OpProfiler,
  OpProfilerOptions,
  StepHandle,
} from "./internal/profiler";
export {
  readOpenWait,
  readOpenWaitInLine,
  readOpRecords,
  readOpStates,
} from "./internal/read";
export {
  judgeOpProgress,
  OP_QUIET_MS,
  opLastProgress,
  readOpStall,
} from "./internal/progress";
export type { OpProgress, OpStall } from "./internal/progress";
