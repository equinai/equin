import { z } from "zod";
import { db } from "@plugins/database/server";
import { databaseForkedAt } from "@plugins/database/plugins/fork-point/server";
import { Mcp } from "@plugins/infra/plugins/mcp/server";
import { isMain } from "@plugins/infra/plugins/runtime-identity/core";
import {
  conversationIdKind,
  taskIdKind,
} from "@plugins/tasks/plugins/task-ids/core";
import { recordNotification } from "@plugins/shell/plugins/notifications/server";
import { conversationRoute } from "@plugins/conversations/core";
import { agentManagerApp } from "@plugins/apps/plugins/agent-manager/plugins/shell/core";
import {
  getAttempt,
  getConversation,
} from "@plugins/tasks/plugins/tasks-core/server";
import {
  formatReleaseGrantAnswer,
  GRANT_REASON_MAX,
  GrantScopeSchema,
  type GrantScope,
} from "../../core";
import { closeConversationGrants, releaseCall, requestGrant } from "./grants";
import {
  findPermission,
  listPermissions,
  notifyGrantsChanged,
  type AnyPermission,
  type GrantRecord,
  type PermissionAsker,
  type ResolvedScope,
} from "./permissions";

export const REQUEST_PERMISSION_TOOL = "request_permission";
export const RELEASE_PERMISSION_TOOL = "release_permission";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

/** Who asks, read from the conversation: its task and its checkout. Null when it works on no task of this instance. */
async function askerOf(
  conversationId: string,
): Promise<PermissionAsker | null> {
  const conversation = await getConversation(conversationId);
  // A copy the fork brought from main's: its agent is main's, which reads no
  // grant of this instance.
  const forkedAt = await databaseForkedAt(db);
  if (
    conversation !== null &&
    forkedAt !== null &&
    conversation.createdAt <= forkedAt
  )
    return null;
  const attempt =
    conversation === null ? null : await getAttempt(conversation.attemptId);
  if (attempt === null) return null;
  return {
    conversationId: conversationIdKind.parse(conversationId),
    taskId: taskIdKind.parse(attempt.taskId),
    checkout: attempt.id,
  };
}

/**
 * The bell line for a new request: who asks for what, for how long, linking
 * to the conversation whose card answers it.
 */
export async function notifyGrantRequested(g: GrantRecord): Promise<void> {
  await recordNotification({
    type: "main-write-request",
    category: "confirmations",
    variant: "info",
    title: `An agent asks to ${g.subject}`,
    description: `${g.uses === "once" ? "Once" : `For up to ${g.minutes} min`}: ${g.reason}`,
    linkTo: conversationRoute.link(agentManagerApp, {
      convId: g.conversationId,
    }),
    subjectId: g.conversationId,
    metadata: { grantId: g.id, conversationId: g.conversationId },
    dedupeKey: `main-write-request:${g.id}`,
  });
}

/** The declared permissions' ids, as a refusal lists them. */
function permissionIds(): string {
  return listPermissions()
    .map((p) => p.id)
    .join(", ");
}

/** Where the grant a repeated request answers stands, and what to do about it. */
function alreadyState(g: GrantRecord): string {
  if (g.state !== "open")
    return "waiting for the user. End your turn; you are woken when the user answers.";
  return g.uses === "once"
    ? "approved and running now. End your turn; you are woken with the result."
    : `open (use it as you were told when it opened). Hand it back with ${releaseCall(g.permission)} when done.`;
}

/** One permission's paragraph of the request tool's description. */
function describePermission(p: AnyPermission): string {
  const level = typeof p.level === "function" ? "by scope" : p.level;
  const life =
    p.lifetime.kind === "window"
      ? `a window of minutes, default ${p.lifetime.defaultMinutes}, at most ${p.lifetime.maxMinutes}`
      : p.lifetime.kind === "once"
        ? `done once by equin as it is approved; minutes: the longest it may run, default ${p.lifetime.defaultMinutes}, at most ${p.lifetime.maxMinutes}`
        : `one ${p.lifetime.kind}`;
  return `- \`${p.id}\` (${level}; ${life}): ${p.guidance}`;
}

/**
 * What the agent passed as `scope`, resolved into the scope the grant stores:
 * parsed by the permission's input schema, then filled with what the agent
 * must not choose (`ask.resolve`). Without `ask`, the scope itself (validated
 * by `requestGrant`).
 */
async function resolveScope(
  permission: AnyPermission,
  input: GrantScope,
  asker: PermissionAsker,
): Promise<ResolvedScope<GrantScope>> {
  if (permission.ask === undefined) return { kind: "scope", scope: input };
  const parsed = permission.ask.input.safeParse(input);
  if (!parsed.success)
    return {
      kind: "refused",
      message: `that is not a ${permission.id} scope: ${parsed.error.issues.map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ` : "") + i.message).join("; ")}`,
    };
  return permission.ask.resolve(parsed.data, asker);
}

/**
 * Ask the user for a permission. The grant id leads the answer
 * (`grant_id: pgr-…`): the transcript's card reads it to draw the request
 * live, with Approve / Deny.
 */
export const requestPermissionTool = Mcp.tool({
  name: REQUEST_PERMISSION_TOOL,
  description: `Ask the user for a permission: something an agent cannot do by default (change main, write live to a real account, change a server, write in a folder outside its own, stop a process, run a command outside the sandbox). Never hand the user a command to run instead: ask here. One tool for every permission; the list below says what each unlocks, when to ask, and what its scope holds.

A permission has a level, which is its own (you cannot ask for a lower one): an "approved" one the user approves with a click; a "signed" one with Touch ID, over the exact request (what, who asked, why, until when); a "noted" one is not asked through this tool at all (the answer says what to run instead).

After calling it, END YOUR TURN: you are woken when the user answers. One request per conversation and permission at a time; asking while one waits or is open answers that one (asking for another scope is refused until you hand the first back). Call ${RELEASE_PERMISSION_TOOL} as soon as you are done. A grant also closes when your session ends, when its time runs out, or when the user closes it. One "done once" is different: equin does it itself the moment it is approved, the turn that wakes you holds the result, and there is nothing to hand back.`,
  liveDescription: () =>
    Promise.resolve(
      `## Permissions\n\n${listPermissions().map(describePermission).join("\n")}`,
    ),
  inputSchema: {
    permission: z
      .string()
      .describe('The permission\'s id, from the list: "main.write".'),
    scope: GrantScopeSchema.describe(
      "What you ask it for, as the permission's entry in the list describes: an object, {} when it has nothing to choose.",
    ),
    // No .max here: requestGrant refuses a longer one in words that say how
    // to shorten it, which a schema error would not.
    reason: z
      .string()
      .describe(
        `What you will do with it, as ONE short line (at most ${GRANT_REASON_MAX} characters) the user reads at a glance before approving. A headline, not a list of steps: the detail goes in your message.`,
      ),
    minutes: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        "How long it stays open, for a permission granted as a window (its default and cap are in the list). Ask for what you need: you hand it back early anyway.",
      ),
  },
  async handler(args, { conversationId }) {
    const permission = findPermission(args.permission);
    if (permission === null)
      return text(
        `Refused: no permission "${args.permission}". Declared: ${permissionIds()}.`,
      );
    // Grants are main's records: one asked of a worktree's backend (an MCP
    // pointed at it) would wait in a list the user never sees, and nothing
    // that enforces a permission reads it there. But what the launcher applies
    // is the launching backend's own: a worktree's build asks for its agents.
    if (!isMain() && permission.atNextStart === undefined)
      return text(
        "Refused: this is not main's backend. Permissions are granted on main only; on your own build you may already write.",
      );
    const asker = await askerOf(conversationId);
    if (asker === null)
      return text(
        `Refused: ${conversationId} works on no task of this instance, so nobody could deliver the grant to it.`,
      );
    const resolved = await resolveScope(permission, args.scope, asker);
    if (resolved.kind === "refused")
      return text(`Refused: ${resolved.message}`);
    if (resolved.kind === "held") return text(resolved.message);
    const out = await requestGrant(db, {
      permission,
      scope: resolved.scope,
      asker,
      reason: args.reason,
      minutes: args.minutes,
      now: new Date(),
    });
    if (out.kind === "refused") return text(`Refused: ${out.message}`);
    const g = out.grant;
    if (out.kind === "already")
      return text(
        `grant_id: ${g.id}\nYou already asked to ${g.subject}: it is ${alreadyState(g)}`,
      );
    await notifyGrantRequested(g);
    return text(
      `grant_id: ${g.id}\nAsked the user to let you ${g.subject} ${g.uses === "once" ? "once" : `for ${g.minutes} min`} (${g.level === "signed" ? "approved with Touch ID" : "approved with a click"}). END YOUR TURN now: you are woken ${g.uses === "once" ? "with the result once the user approved and it is done" : "when the user approves"} (or told when they deny).`,
    );
  },
});

/** Hand a grant back as soon as the work is done. */
export const releasePermissionTool = Mcp.tool({
  name: RELEASE_PERMISSION_TOOL,
  description: `Hand back a permission you were granted (from ${REQUEST_PERMISSION_TOOL}) the moment you are done, or withdraw a request still waiting. The answer says when it stops working (at once, for most).`,
  inputSchema: {
    permission: z
      .string()
      .describe('The permission\'s id, as you asked for it: "main.write".'),
  },
  async handler(args, { conversationId }) {
    const closed = await closeConversationGrants(
      db,
      conversationIdKind.parse(conversationId),
      "released",
      new Date(),
      args.permission,
    );
    notifyGrantsChanged(closed);
    const permission = findPermission(args.permission);
    const first = closed[0];
    return text(
      formatReleaseGrantAnswer(
        args.permission,
        closed.map((g) => g.id),
        first === undefined || permission === null
          ? "It is closed."
          : permission.afterClose(permission.scopeOf(first)),
      ),
    );
  },
});
