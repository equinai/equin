import { renameSync, writeFileSync } from "node:fs";
import {
  existsSync,
  readFileSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { tmpdir } from "node:os";
import { hashHex } from "@plugins/packages/plugins/string-hash/core";
import { bypassId } from "@plugins/framework/plugins/tooling/plugins/guards/plugins/bypass/core";
import {
  joinAppPath,
  type AppPath,
  asAppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";

/**
 * What each agent of a session has already been told, so it is not told twice:
 * the `once` guards' informs (`Guard.once`, keyed by guard name) and the
 * repeatable denials it has seen (`DenyVerdict.allowOnRepeat`, keyed by
 * `repeatKey` — seen once, the identical call goes through). A bypass asked
 * for carries its reason, so it has its own file (`recordBypass`).
 *
 * Kept here rather than looked up in the transcript: a subagent's hook context
 * is not in the transcript the payload names (that is the parent's), so a
 * transcript search would re-send the hint to a subagent on every call.
 * Session-scoped in tmpdir like `agent-ops`: worthless once the session ends.
 */
function stateFile(sessionId: string): AppPath {
  return joinAppPath(
    asAppPath(tmpdir()),
    `guard-informed-once-${sessionId}.json`,
  );
}

function read(sessionId: string): string[] {
  const path = stateFile(sessionId);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch (err) {
    // A torn state file costs one repeated message, never a tool call.
    if (!(err instanceof SyntaxError)) throw err;
    return [];
  }
}

/**
 * The identity of a refused call: which guard refused which call, where. Keys a
 * repeatable denial, and is the call's bypass id (`guards/bypass`).
 * The call is its whole input but `description` — the label the agent writes
 * for the user, which never changes what runs — and the cwd, which resolves
 * every relative path in it.
 */
export function repeatKey(
  guard: string,
  tool: string,
  cwd: string,
  input: Readonly<Record<string, unknown>>,
): string {
  const { description: _label, ...call } = input;
  return bypassId(guard, hashHex(JSON.stringify([tool, cwd, call])));
}

const keyOf = (agent: string, what: string) => `${agent}\u0000${what}`;

/** `what`: a `once` guard's name, or a `repeatKey`. */
export function wasInformed(
  sessionId: string,
  agent: string,
  what: string,
): boolean {
  return read(sessionId).includes(keyOf(agent, what));
}

export function recordInformed(
  sessionId: string,
  agent: string,
  told: readonly string[],
): void {
  if (told.length === 0) return;
  const shown = new Set(read(sessionId));
  for (const w of told) shown.add(keyOf(agent, w));
  write(sessionId, [...shown]);
}

/**
 * The bypasses each agent of the session has asked for and not used yet, with
 * the reason it gave: recorded when the hook sees the `guard bypass` call,
 * used up (once) by the call it lets through — which is when the bypass is
 * noted for the user, reason included (`BypassSink` in the runner).
 *
 * A file of its own beside the keys above: those are bare, and a bypass
 * without its reason could not be recorded.
 */
function bypassFile(sessionId: string): AppPath {
  return joinAppPath(asAppPath(tmpdir()), `guard-bypasses-${sessionId}.json`);
}

type AskedBypasses = Record<string, string>;

function readBypasses(sessionId: string): AskedBypasses {
  const path = bypassFile(sessionId);
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as AskedBypasses)
      : {};
  } catch (err) {
    // A torn state file costs one bypass asked again, never a tool call.
    if (!(err instanceof SyntaxError)) throw err;
    return {};
  }
}

function writeBypasses(sessionId: string, asked: AskedBypasses): void {
  // Write-then-rename, for the reason `write` below gives.
  const path = bypassFile(sessionId);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(asked));
  renameSync(tmp, path);
}

/** The agent asked to bypass the call `id` names, for `reason`. */
export function recordBypass(
  sessionId: string,
  agent: string,
  id: string,
  reason: string,
): void {
  writeBypasses(sessionId, {
    ...readBypasses(sessionId),
    [keyOf(agent, id)]: reason,
  });
}

/**
 * The bypass this agent asked for the call `id` names, left in place: its
 * reason, or `null` when it asked for none. The runner uses it up
 * (`spendBypasses`) only once the call really goes through.
 */
export function askedBypass(
  sessionId: string,
  agent: string,
  id: string,
): { reason: string } | null {
  const reason = readBypasses(sessionId)[keyOf(agent, id)];
  return typeof reason === "string" ? { reason } : null;
}

/** Use up the bypasses the call just let through: one call per bypass. */
export function spendBypasses(
  sessionId: string,
  agent: string,
  ids: readonly string[],
): void {
  if (ids.length === 0) return;
  const asked = readBypasses(sessionId);
  for (const id of ids) delete asked[keyOf(agent, id)];
  writeBypasses(sessionId, asked);
}

function write(sessionId: string, keys: readonly string[]): void {
  // Write-then-rename: parallel tool calls run the hook as concurrent
  // processes, and a reader catching a half-written file would read it as
  // empty — and its own write would then drop every key recorded so far.
  const path = stateFile(sessionId);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(keys));
  renameSync(tmp, path);
}
