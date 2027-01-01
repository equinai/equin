import { z } from "zod";
import type { DateFormatter } from "@plugins/fields/plugins/date/plugins/format/core";
import {
  listProcesses,
  processArgv,
  type ListedProcess,
} from "@plugins/packages/plugins/proc-table/core";

/** How many processes one request may name: the user reads each. */
export const PIDS_MAX = 20;
/** How much of a command line is shown; the rest is counted, never dropped silently. */
const COMMAND_SHOWN = 400;

/** One process to stop: `pid` and its start time are its identity, the rest is what the user was shown. */
export const StopTargetSchema = z.strictObject({
  pid: z.number().int().min(2),
  startUs: z.number().int(),
  command: z.string(),
  /** The conversation whose agent runs it, when one does. */
  conversation: z.string().optional(),
});
export type StopTarget = z.infer<typeof StopTargetSchema>;

/** The kernel's list, and one process's command line: what a test replaces. */
export interface ProcessReads {
  list(): ListedProcess[];
  argv(pid: number): string[] | null;
  selfPid: number;
  uid: number;
  /** The app's data folder: a database server naming it is the app's own. */
  dataRoot: string;
}

/** The kernel's list, or a throw where it cannot be read: a caller has checked the platform. */
export function listNow(): ListedProcess[] {
  const all = listProcesses();
  if (all.kind === "unsupported") throw new Error(all.reason);
  return all.processes;
}

export const readArgv = (pid: number): string[] | null => processArgv(pid);

const DATABASE = new Set(["postgres", "pgbouncer"]);
const CONVERSATION = /\bconv-\d+-[a-z0-9]+\b/;

/** `p` and everything above it, nearest first. */
function lineage(
  byPid: ReadonlyMap<number, ListedProcess>,
  p: ListedProcess,
): ListedProcess[] {
  const line: ListedProcess[] = [];
  for (
    let at: ListedProcess | undefined = p;
    at !== undefined && at.pid > 1 && !line.includes(at);
    at = byPid.get(at.ppid)
  )
    line.push(at);
  return line;
}

/** A command line as one line the user can read: no character that hides or reorders text. */
function shownCommand(argv: readonly string[] | null, name: string): string {
  const whole = (
    argv === null || argv.length === 0 ? `(${name})` : argv.join(" ")
  )
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .trim();
  return whole.length > COMMAND_SHOWN
    ? `${whole.slice(0, COMMAND_SHOWN)}… (${whole.length - COMMAND_SHOWN} more characters)`
    : whole;
}

export type FoundTargets =
  { kind: "found"; targets: StopTarget[] } | { kind: "refused"; why: string };

/**
 * The processes `pids` name now, described by the kernel and never by the
 * agent; or why one of them cannot be asked for.
 */
export function findTargets(
  pids: readonly number[],
  reads: ProcessReads,
): FoundTargets {
  const byPid = new Map(reads.list().map((p) => [p.pid, p]));
  const self = byPid.get(reads.selfPid);
  const own = new Set(
    self === undefined
      ? [reads.selfPid]
      : lineage(byPid, self).map((p) => p.pid),
  );
  const isDatabase = (p: ListedProcess) =>
    DATABASE.has(p.name) &&
    (reads.argv(p.pid) ?? []).some((a) => a.includes(reads.dataRoot));
  const targets: StopTarget[] = [];
  for (const pid of new Set(pids)) {
    const p = byPid.get(pid);
    if (p === undefined || p.zombie)
      return {
        kind: "refused",
        why: `process ${pid} has already ended. Ask again without it.`,
      };
    if (p.uid !== reads.uid)
      return {
        kind: "refused",
        why: `process ${pid} (${p.name}) belongs to another account of this Mac.`,
      };
    const line = lineage(byPid, p);
    if (own.has(pid) || line.some(isDatabase))
      return {
        kind: "refused",
        why: `process ${pid} (${p.name}) is equin's own server, gateway or database: stopping it would stop the app.`,
      };
    const conversation = line
      .map((a) => CONVERSATION.exec(reads.argv(a.pid)?.[0] ?? "")?.[0])
      .find((c) => c !== undefined);
    targets.push({
      pid,
      startUs: p.startUs,
      command: shownCommand(reads.argv(pid), p.name),
      ...(conversation === undefined ? {} : { conversation }),
    });
  }
  return { kind: "found", targets };
}

/** One process as the user reads it before approving. */
export function describeTarget(t: StopTarget, fmt: DateFormatter): string {
  const started = fmt.dateTime(t.startUs / 1000, { seconds: true });
  return `${t.pid}, started ${started}${t.conversation === undefined ? "" : `, run by the agent of ${t.conversation}`}\n  ${t.command}`;
}
