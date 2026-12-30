import type { ReportRow } from "@plugins/reports/server";
import {
  ScrollAnchorMovedPayloadSchema,
  type ScrollAnchorMovedFrame,
  type ScrollAnchorMovedPayload,
} from "../../core";

// Re-arm the bell every 6h: a press that moves its element is on a path the
// reader takes again. Same policy as popover-anchor-lost.
export const SCROLL_ANCHOR_MOVED_NOTIF_COOLDOWN_MS = 6 * 60 * 60 * 1000;

// Rows drawn in the task's trace table; the whole trace is in the report.
const TABLE_HEAD = 60;
const TABLE_TAIL = 60;

type ElementInfo = ScrollAnchorMovedPayload["pressed"];

function describe(label: string, info: ElementInfo): string[] {
  return [
    `- **${label}:** ${info.element}`,
    ...(info.path ? [`  - lineage: \`${info.path}\``] : []),
    ...(info.source ? [`  - source: \`${info.source}\``] : []),
    ...(info.owner ? [`  - owner: \`${info.owner}\``] : []),
    ...(info.selector ? [`  - selector: \`${info.selector}\``] : []),
  ];
}

function row(f: ScrollAnchorMovedFrame, first: ScrollAnchorMovedFrame): string {
  return `| ${f.t} | ${(f.top - first.top).toFixed(2)} | ${f.visualTop} | ${f.viewTop ?? ""} | ${f.viewLayoutTop ?? ""} | ${f.scrollTop} | ${f.scrollHeight} | ${f.clientHeight} | ${f.height} | ${f.overflowAnchor} |`;
}

export function traceTable(frames: ScrollAnchorMovedFrame[]): string[] {
  const first = frames[0];
  if (first === undefined) return [];
  const head = [
    "| t (ms) | moved | visual top | scroller top | scroller layout top | scrollTop | scrollHeight | clientHeight | height | overflow-anchor |",
    "|---|---|---|---|---|---|---|---|---|---|",
  ];
  if (frames.length <= TABLE_HEAD + TABLE_TAIL)
    return [...head, ...frames.map((f) => row(f, first))];
  return [
    ...head,
    ...frames.slice(0, TABLE_HEAD).map((f) => row(f, first)),
    `| … ${frames.length - TABLE_HEAD - TABLE_TAIL} frames (in the report's data) | | | | | | | | | |`,
    ...frames.slice(-TABLE_TAIL).map((f) => row(f, first)),
  ];
}

export function renderScrollAnchorMovedTask(row: ReportRow): {
  title: string;
  description: string;
} {
  // Validated at ingest: a failure here is a corrupted row, loudly.
  const data = ScrollAnchorMovedPayloadSchema.parse(row.data);
  const noisePrefix = row.noise ? "[noise] " : "";
  const rawTitle = `${noisePrefix}[scroll-anchor-moved] ${data.pressed.element} moved ${Math.round(data.peakBy)} px after a press`;
  const title =
    rawTitle.length > 120 ? `${rawTitle.slice(0, 117)}...` : rawTitle;
  const lines = [
    `**The element the reader pressed moved on screen, with no scroll input from them.** ${data.message} What the reader acts on must stay where they acted on it (plan: \`research/2026-12-15-global-single-scroll-owner.md\`, task 2).`,
    "",
    `**Fault**`,
    ...describe("Pressed", data.pressed),
    ...describe("Scroller", data.scroller),
    `- **Moved:** ${data.peakBy} px at its furthest (${data.peakAt} ms after the press), ${data.finalBy} px where it ended (positive: down) — only what the scroller could have prevented with the scroll it had left; the trace shows the whole move`,
    `- **Released:** ${data.releasedAt === null ? "still pressed" : `${data.releasedAt} ms after the press`}`,
    `- **Ended:** ${data.ended === "settled" ? "settled" : "still moving when the watch stopped"} — ${data.framesWatched} frames watched, ${data.frames.length} recorded${data.truncated ? " (truncated)" : ""}`,
    `- **devicePixelRatio:** ${data.devicePixelRatio}`,
    "",
    `**Trace** (frames that changed; \`moved\` is the layout top's change in the scroller, \`visual top\` its drawn top there, \`scroller top\` where the scroller's box is on screen: \`visual top\` + \`scroller top\` is where the reader saw it, and that sum is what is judged, as far as the layout (\`moved\` + the change of \`scroller layout top\`) moved the same way; \`overflow-anchor\` its inline value)`,
    "",
    ...traceTable(data.frames),
    "",
    `**Report**`,
    `- **Source:** ${row.source}`,
    `- **Worktree:** ${row.worktree}`,
    `- **Fingerprint:** ${row.fingerprint}`,
    `- **Count:** ${row.count}`,
    `- **First seen:** ${row.firstSeenAt.toISOString()}`,
    `- **Last seen:** ${row.lastSeenAt.toISOString()}`,
    ...(row.url ? [`- **URL:** ${row.url}`] : []),
    ...(row.userAgent ? [`- **User-Agent:** ${row.userAgent}`] : []),
    "",
    `**How to read it**`,
    `A \`scrollTop\` that changes frame after frame with no input is a scroll writer (the scroll owner, a follower, a funnel in \`primitives/dom/auto-scroll\`) or the browser clamping or anchoring. A \`scrollHeight\` falling while \`scrollTop\` follows it is a clamp. A \`moved\` with \`scrollTop\` still is content above the element changing size. A \`scroller top\` that changes with \`scrollTop\` still is something above the scroller changing size, or a scroller around it scrolling, with nothing making up for it. Fix the owner of the move, never the detector.`,
  ];
  return { title, description: lines.join("\n") };
}
