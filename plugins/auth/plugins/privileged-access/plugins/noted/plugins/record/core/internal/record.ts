import { z } from "zod";

/**
 * A Noted permission, as the process that noted it writes it: an agent did
 * something it may do alone once it has said why (the "Noted" level of
 * research/2026-12-20-global-agent-permissions-one-system.md). Today the one
 * writer is the guard hook, for each guard bypass an agent used.
 *
 * The writer has no server, so the record rides the report outbox as an entry
 * of {@link NOTED_OUTBOX_KIND} (written by the guard hook's `bin/bypass-sink`);
 * main's drain hands it to `privileged-access/noted`, which keeps it in
 * `privileged_noted`. Plain data and zod only: the reader's `server/` imports
 * this too, and must stay portable.
 */
export const NOTED_OUTBOX_KIND = "permission.noted";

/** The longest of each text kept; a longer one is cut by {@link notedRecord}. */
export const NOTED_SUBJECT_MAX = 300;
export const NOTED_REASON_MAX = 500;
const ID_MAX = 200;

/**
 * The most outbox entries OF ANY KIND a note may be written on top of (the
 * writer's `maxPending`): half the outbox's own cap, so at least the other
 * half is always left to reports while main is down.
 */
export const NOTED_MAX_PENDING = 500;

export const NotedRecordSchema = z.strictObject({
  /** The permission noted: `guard.<guard name>` for a bypass. */
  permission: z.string().min(1).max(ID_MAX),
  /** The one call it covers: a bypass id, `<guard>#<hash of the call>`. */
  call: z.string().min(1).max(ID_MAX),
  /** The line the user reads: what was let through (the tool and its call). */
  subject: z.string().min(1).max(NOTED_SUBJECT_MAX),
  /** Why the agent said it was safe, in its words. */
  reason: z.string().min(1).max(NOTED_REASON_MAX),
  /** The permission's scope, the value a declared permission's schema will read. */
  scope: z.strictObject({
    call: z.string().min(1).max(ID_MAX),
    tool: z.string().min(1).max(ID_MAX),
    cwd: z.string().max(1024),
  }),
  /** The conversation the agent runs as (`conv-…`); null in a session no app launched. */
  conversationId: z.string().min(1).max(ID_MAX).nullable(),
  /** The Claude Code session the hook judged the call in. */
  sessionId: z.string().min(1).max(ID_MAX),
  /** The subagent that made the call; null for the conversation's own agent. */
  agentId: z.string().min(1).max(ID_MAX).nullable(),
});
export type NotedRecord = z.infer<typeof NotedRecordSchema>;

const cut = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

/** One line: what a tool call was, as its input says it. */
function callLine(
  tool: string,
  input: Readonly<Record<string, unknown>>,
): string {
  const what =
    typeof input.command === "string"
      ? input.command
      : typeof input.file_path === "string"
        ? input.file_path
        : JSON.stringify(input);
  // NUL too: Postgres refuses it in text, and the whole row with it.
  return `${tool}: ${what}`.replace(/[\s\u0000]+/g, " ").trim();
}

/** A guard bypass an agent used, as a record: its texts cut to their bounds. */
export function guardBypassRecord(bypass: {
  guard: string;
  /** The bypass id, `<guard>#<hash>`. */
  id: string;
  reason: string;
  tool: string;
  input: Readonly<Record<string, unknown>>;
  cwd: string;
  conversationId: string | null;
  sessionId: string;
  agentId: string | null;
}): NotedRecord {
  return NotedRecordSchema.parse({
    permission: cut(`guard.${bypass.guard}`, ID_MAX),
    call: cut(bypass.id, ID_MAX),
    subject: cut(callLine(bypass.tool, bypass.input), NOTED_SUBJECT_MAX),
    reason: cut(bypass.reason.replace(/\u0000/g, " "), NOTED_REASON_MAX),
    scope: {
      call: cut(bypass.id, ID_MAX),
      tool: cut(bypass.tool, ID_MAX),
      cwd: cut(bypass.cwd, 1024),
    },
    conversationId:
      bypass.conversationId === null
        ? null
        : cut(bypass.conversationId, ID_MAX),
    sessionId: cut(bypass.sessionId, ID_MAX),
    agentId: bypass.agentId === null ? null : cut(bypass.agentId, ID_MAX),
  } satisfies NotedRecord);
}
