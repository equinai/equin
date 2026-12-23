import { submitTurn } from "@plugins/conversations/server";
import { reportServerError } from "@plugins/framework/plugins/server-core/core";
import { crashFieldsOf } from "@plugins/packages/plugins/error-subject/core";
import { runTracked } from "@plugins/infra/plugins/runtime-profiler/core";
import { recordReport } from "@plugins/reports/plugins/engine/server";
import { ReportKind, type ReportRow } from "@plugins/reports/server";
import type {
  CpuHog,
  CpuSaturation,
} from "@plugins/debug/plugins/sentinel/plugins/status-file/core";
import {
  CPU_SATURATION_KIND,
  CpuSaturationReportPayloadSchema,
  type CpuSaturationReportPayload,
} from "../../core";
import type { SaturationEvent } from "./cpu-saturation";
import { sentinelLog } from "./log-sink";
import type { WorkerToMainFrame } from "./worker/protocol";

// Main's half of the CPU saturation backstop (cpu-saturation.ts runs on the
// sentinel worker and has already demoted the agent-owned hogs by the time a
// frame lands here): file the `cpu-saturation` report, and tell each agent
// whose processes were moved to the background what happened and why. A
// wedged main delays both (postMessage buffers); never the demotion.

const INCIDENT =
  "On 2026-12-01 54 agent-started spinners held all 18 cores at normal priority for 17 minutes: every darwinbg thread starved, one of them inside posix_spawn holding a kernel lock, launchd and then watchdogd blocked behind it, and the kernel watchdog rebooted the Mac.";

const cores = (n: number): string => n.toFixed(n < 10 ? 1 : 0);

function agentsOf(saturation: CpuSaturation): string[] {
  return saturation.owners.map((o) => o.conversationId).sort();
}

function hogLine(h: CpuHog): string {
  const owner =
    h.owner.kind === "agent" ? h.owner.conversationId : "no agent (left alone)";
  return `- \`${h.name}\` pid ${String(h.pid)}: ${cores(h.cores)} cores — ${h.action}, ${owner}`;
}

// Re-alert at most every 30 min while the same agents keep saturating it.
const NOTIF_COOLDOWN_MS = 30 * 60 * 1000;

// Fingerprint: the conversations whose processes held the cores (or none),
// so one runaway re-raising collapses to a counted row and a different agent
// gets its own. duressExempt: a saturated machine is exactly when duress may
// shed reports, and this one is the record of a near-panic.
export const cpuSaturationKind = ReportKind({
  kind: CPU_SATURATION_KIND,
  schema: CpuSaturationReportPayloadSchema,
  fingerprint: (d: CpuSaturationReportPayload) =>
    `${CPU_SATURATION_KIND}:${agentsOf(d.saturation).join(",") || "no-agent"}`,
  duressExempt: true,
  meta: {
    tag: "[cpu-saturation]",
    notif:
      "The CPU is saturated by normal-priority work — the state that can panic macOS",
    variant: "error",
    category: "slow-op",
    notifCooldownMs: NOTIF_COOLDOWN_MS,
  },
  renderTask: (row: ReportRow) => {
    const d = CpuSaturationReportPayloadSchema.parse(row.data);
    const agents = agentsOf(d.saturation);
    return {
      title: `[cpu-saturation] ${cores(d.foregroundCores)} of ${String(d.cores)} cores held at normal priority${agents.length > 0 ? ` by ${agents.join(", ")}` : ""}`,
      description: renderDescription(row, d),
    };
  },
});

function renderDescription(
  row: ReportRow,
  d: CpuSaturationReportPayload,
): string {
  const s = d.saturation;
  const lines = [
    `The machine watcher saw **${cores(d.foregroundCores)} of ${String(d.cores)} cores** held by normal-priority (not darwinbg) work over the last ${String(Math.round(d.windowMs / 1000))} s, from ${new Date(s.since).toISOString()}.`,
    "",
    `**Why it matters.** ${INCIDENT} Saturation by darwinbg work starves nothing below it; this kind is raised only for normal-priority work.`,
    "",
    `**What it did.** It moved **${String(s.demoted)}** agent-owned processes to the background tier (darwinbg: they keep running, below every normal-priority thread). Processes no agent owns — the user's apps, backends, an orphan whose parent died — are named and left alone. Each owning agent was told.`,
    "",
    "**Busiest normal-priority processes over the window:**",
    ...s.hogs.map(hogLine),
    ...(s.moreHogs > 0 ? [`- …and ${String(s.moreHogs)} more`] : []),
    "",
    "**What to do:** find what started them (the owning conversation's transcript) and fix the cause — a load generator, a loop, a hung test that never killed its children. A process left alone here (no agent owns it) is still saturating the machine: look at it now.",
    "",
    `**Occurrences:** ${String(row.count)} (first ${row.firstSeenAt.toISOString()}, last ${row.lastSeenAt.toISOString()})`,
  ];
  return lines.join("\n");
}

/** The event turn an owning agent reads. */
export function agentMessage(
  conversationId: string,
  saturation: CpuSaturation,
  foregroundCores: number,
  totalCores: number,
): string {
  const mine = saturation.hogs.filter(
    (h) =>
      h.owner.kind === "agent" && h.owner.conversationId === conversationId,
  );
  const owner = saturation.owners.find(
    (o) => o.conversationId === conversationId,
  );
  const listed =
    owner === undefined
      ? ""
      : ` (${String(owner.processes)} of them, ${cores(owner.cores)} cores in all${mine.length < owner.processes ? `; the busiest ${String(mine.length)} below` : ""})`;
  return [
    `The machine watcher found the Mac's CPU saturated: ${cores(foregroundCores)} of ${String(totalCores)} cores held by normal-priority work over the last minute. ${INCIDENT}`,
    "",
    `Processes your conversation started are among the busiest${listed}. Every one still at normal priority was moved to the background tier (darwinbg) to stop it — they keep running, slower:`,
    ...mine.map(hogLine),
    "",
    "If they are a runaway (a loop, a load generator, a hung test's children), kill them. Do not lift them back to normal priority, and do not start more normal-priority work that fills every core.",
  ].join("\n");
}

/** Conversations told during the current saturation (one message each). */
let told = new Set<string>();

function tellAgents(
  saturation: CpuSaturation,
  foregroundCores: number,
  totalCores: number,
): void {
  for (const conversationId of agentsOf(saturation)) {
    if (told.has(conversationId)) continue;
    told.add(conversationId);
    const text = agentMessage(
      conversationId,
      saturation,
      foregroundCores,
      totalCores,
    );
    void runTracked("sentinel.cpu-saturation.tell-agent", () =>
      tellAgent(conversationId, text),
    );
  }
}

/** One event turn into an owning conversation; a failure is reported, never thrown at the frame loop. */
async function tellAgent(conversationId: string, text: string): Promise<void> {
  try {
    const out = await submitTurn(conversationId, {
      from: "app",
      kind: "event",
      text,
      typedText: text,
    });
    sentinelLog.publish(
      `cpu saturation: told ${conversationId} (${out.kind === "stopped" ? out.status : out.kind})`,
    );
  } catch (err) {
    // Reported (a server error report), not thrown: the cpu-saturation report
    // already holds the finding, and the next owning agent must still be told.
    reportServerError({
      message: `cpu saturation: telling ${conversationId} failed: ${String(err)}`,
      ...crashFieldsOf(err),
    });
  }
}

export function handleCpuSaturationFrame(
  frame: Extract<WorkerToMainFrame, { type: "cpu-saturation" }>,
): void {
  const event: SaturationEvent = frame.event;
  switch (event.kind) {
    case "raised":
      told = new Set();
      sentinelLog.publish(
        `cpu saturation RAISED: ${cores(event.reading.foregroundCores)} of ${String(event.reading.cores)} cores, ${String(event.saturation.demoted)} demoted`,
      );
      // Plain `void`: recordReport runs its own writes in the background lane.
      void recordReport({
        kind: CPU_SATURATION_KIND,
        // The sentinel's own source: it is the watcher that observed it.
        source: "server-duress-monitor",
        data: {
          saturation: event.saturation,
          foregroundCores: event.reading.foregroundCores,
          cores: event.reading.cores,
          windowMs: event.reading.windowMs,
        } satisfies CpuSaturationReportPayload,
        message: `CPU saturated: ${cores(event.reading.foregroundCores)} of ${String(event.reading.cores)} cores at normal priority; ${String(event.saturation.demoted)} agent processes moved to the background`,
      });
      tellAgents(
        event.saturation,
        event.reading.foregroundCores,
        event.reading.cores,
      );
      return;
    case "demoted":
      tellAgents(
        event.saturation,
        event.reading.foregroundCores,
        event.reading.cores,
      );
      return;
    case "cleared":
      sentinelLog.publish(
        `cpu saturation CLEARED after ${String(Math.round((event.wall - event.since) / 1000))} s, ${String(event.demoted)} demoted`,
      );
      told = new Set();
      return;
  }
}
