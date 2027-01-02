// `OpKind` is NOT re-exported here: it is `infra/worktree/core`'s declaration,
// and a barrel surfacing another plugin's symbol hides the real dependency.
export type {
  LegacyOpenWait,
  OpClosedBy,
  OpCount,
  OpEvent,
  OpEventKind,
  OpFoldState,
  OpIdentity,
  OpLine,
  OpLiveTimes,
  OpOutcome,
  OpRecord,
  OpSleep,
  OpSleepStamp,
  OpStep,
  OpSummary,
  OpWait,
  OpWaitSpan,
  OpenStep,
  OpenWait,
  OutcomeByKind,
  RawOpRecord,
  SleepStamp,
  TerminalOutcome,
  WaitKind,
  WaitKindMeta,
  WaitResult,
} from "./internal/types";
export { BEHIND_LONE_BUILD_REASON, WAIT_KINDS } from "./internal/types";
export {
  compareInLine,
  grantPoolOf,
  linePosition,
  linePositionText,
  ordinal,
  waitLineOf,
  waitersAhead,
  yieldsTo,
} from "./internal/wait-line";
export type { LineOp, LinePosition, YieldsTo } from "./internal/wait-line";
export { parseOpLine, parseOpLines } from "./internal/parse";
export type { ParsedOpLine } from "./internal/parse";
export {
  advanceSleeps,
  applyOpEvent,
  awakeWithin,
  emptyOpState,
  foldOpLines,
  isOpEvent,
  isTerminalState,
  liveTimes,
  opOwner,
  orphanedOps,
  reconcilerCompletedEvent,
  stepPlacement,
  sumWaits,
  toOpRecord,
  toOpRecords,
} from "./internal/fold";
export { accountOf } from "./internal/account";
export type { OpAccount, OpGap } from "./internal/account";
export {
  buildStepName,
  checkStepName,
  hasPhases,
  isDetailStep,
  OP_PHASES,
  phasesOf,
  waitingStepName,
} from "./internal/phases";
export type {
  BuildSpanPhase,
  OpPhase,
  OpPhaseId,
  OpPhaseState,
  OpStepName,
} from "./internal/phases";
