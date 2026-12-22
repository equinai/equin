export {
  APT_SESSION_GAP_MS,
  BOX_OS_PACKAGE_NAMES_MAX,
  BOX_OS_SCOPES,
  BOX_OS_UNREADABLE_REASONS,
  BoxOsFactsSchema,
  BoxOsReadSchema,
} from "./internal/facts";
export type { BoxOsFacts, BoxOsRead, BoxOsScope } from "./internal/facts";
export {
  BoxOsFailingSchema,
  boxOsFailureWords,
  lastReading,
  nextFailing,
} from "./internal/failing";
export type {
  BoxOsFailing,
  BoxOsFailureWords,
  BoxOsReading,
} from "./internal/failing";
export {
  BOX_OS_PROBE_COMMAND,
  BoxOsProbeParseError,
  parseBoxOsProbe,
} from "./internal/probe";
export {
  BOX_OS_PROBLEM_KINDS,
  BOX_OS_THRESHOLDS,
  boxOsProblems,
  nextSince,
  oldestSecuritySeen,
  spanWords,
  worstLevel,
} from "./internal/verdict";
export type {
  BoxOsLevel,
  BoxOsProblem,
  BoxOsProblemKind,
  BoxOsSince,
} from "./internal/verdict";
export {
  BoxOsRowSchema,
  boxOsRows,
  boxOsShape,
  checkBoxOs,
} from "./internal/resources";
export type { BoxOsRow } from "./internal/resources";
export {
  boxOsReadCommand,
  boxOsRemedy,
  BOX_OS_REPORT_KIND,
  BOX_OS_REPORT_TAG,
  BoxOsReportPayloadSchema,
  boxOsReportFingerprint,
  boxOsReportSummary,
} from "./internal/report";
export type { BoxOsReportPayload } from "./internal/report";
export {
  BOX_DEPLOY_LOCK,
  BOX_REBOOT_WINDOW,
  BOX_REBOOT_WINDOW_PERIOD_MS,
  REBOOT_WINDOW_UNIT,
  rebootWindowCalendar,
  rebootWindowConvergeSh,
  rebootWindowServiceUnit,
  rebootWindowTimerUnit,
} from "./internal/reboot-window";
export {
  BOX_MAINTENANCE_REFUSED_EXIT,
  BoxMaintenanceParseError,
  REBOOT_PROGRESS_COMMAND,
  boxMaintenanceSh,
  judgeRebootProgress,
  parseBoxMaintenanceOutcome,
} from "./internal/maintenance";
export type {
  BoxMaintenanceOutcome,
  RebootProgress,
} from "./internal/maintenance";
export { UBUNTU_PRO_TOKEN, ubuntuProConvergeSh } from "./internal/ubuntu-pro";
