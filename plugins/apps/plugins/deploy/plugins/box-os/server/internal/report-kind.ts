import { ReportKind, type ReportRow } from "@plugins/reports/server";
import {
  BOX_OS_REPORT_KIND,
  BOX_OS_REPORT_TAG,
  BoxOsReportPayloadSchema,
  boxOsReadCommand,
  boxOsRemedy,
  boxOsReportFingerprint,
  boxOsReportSummary,
} from "../../core";

/** The bell re-arms a few times a day while the problem stands, never every probe. */
const COOLDOWN_MS = 12 * 60 * 60 * 1000;

/** `box-os-behind`: a server's OS has stood behind past its grace — see this plugin's CLAUDE.md. */
export const boxOsReportKind = ReportKind({
  kind: BOX_OS_REPORT_KIND,
  schema: BoxOsReportPayloadSchema,
  fingerprint: boxOsReportFingerprint,
  meta: {
    tag: BOX_OS_REPORT_TAG,
    notif: "A server's OS is falling behind",
    variant: "error",
    category: "error",
    notifCooldownMs: COOLDOWN_MS,
  },
  renderTask: (row: ReportRow) => {
    const d = BoxOsReportPayloadSchema.parse(row.data);
    return {
      title: boxOsReportSummary(d),
      description: [
        `**${boxOsReportSummary(d)}** (${d.os}, kernel ${d.kernel}; ${d.level}).`,
        "",
        boxOsRemedy(d),
        "",
        `The health report's row for this server shows every fact the last probe read; its Check now probes again. Read the box with \`${boxOsReadCommand(d)}\` (read-only); changing it needs a box window (\`request_permission\`, permission \`box.window\`).`,
      ].join("\n"),
    };
  },
});
