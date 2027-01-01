import { db } from "@plugins/database/server";
import {
  deliverEventTurn,
  latestAgentConversation,
} from "@plugins/tasks/plugins/orchestration/plugins/message/server";
import {
  releaseCall,
  type AnyPermission,
  type GrantRecord,
  type OpenedWindow,
} from "../../server";

/** A line about a grant typed into the agent that asked, or why it could not be. */
export type Told =
  | { kind: "delivered" }
  | {
      kind: "not-delivered";
      message: string;
      /** Its agent is still there, waiting, and could not be resumed. */
      waiting?: true;
    };

/**
 * Type `text` into the conversation that asked for `grant` — only when it is
 * still its task's agent (the conversation an event turn reaches): a token
 * goes to the conversation it was granted to, never to a successor.
 */
export async function tellAgent(
  grant: Pick<GrantRecord, "conversationId" | "taskId">,
  text: string,
): Promise<Told> {
  const latest = await latestAgentConversation(db, grant.taskId);
  if (latest?.id !== grant.conversationId)
    return {
      kind: "not-delivered",
      message: `${grant.conversationId} is no longer its task's agent: nobody to hand the window to.`,
    };
  const out = await deliverEventTurn(
    grant.taskId,
    { userText: {}, text: () => text },
    { ifClosed: "leave" },
  );
  switch (out.kind) {
    case "delivered":
      return out.conversationId === grant.conversationId
        ? { kind: "delivered" }
        : {
            kind: "not-delivered",
            message: `the turn reached ${out.conversationId}, not ${grant.conversationId}`,
          };
    case "finished":
      return {
        kind: "not-delivered",
        message: `${grant.conversationId} has closed.`,
      };
    case "no-agent":
      return {
        kind: "not-delivered",
        message: "its task has no agent any more.",
      };
    case "resume-blocked":
      return { kind: "not-delivered", message: out.message, waiting: true };
  }
}

/**
 * A grant's lines to its agent: one tag for every permission, naming it. The
 * permission's own words fill in how to use it (`opened`) and what holds once
 * it is closed (`afterClose`); the rest is the same for all.
 */
function wrap(grant: GrantRecord, state: string, attrs: string, body: string) {
  return `<permission-grant grant="${grant.id}" permission="${grant.permission}" state="${state}"${attrs}>
${body}
</permission-grant>`;
}

export function openedText(
  permission: AnyPermission,
  grant: GrantRecord,
  opened: OpenedWindow,
): string {
  const until = opened.expiresAt.toISOString();
  return wrap(
    grant,
    "open",
    ` until="${until}"`,
    `The user approved your request to ${grant.subject} (${grant.reason}), until ${until}.
${permission.opened(grant, permission.scopeOf(grant), { until, token: opened.token })}${permission.atNextStart === undefined ? "" : `\n${RESTARTED}`}
Call ${releaseCall(grant.permission)} the moment you are done.`,
  );
}

/** The wake-up turn of a `once` grant that ended: what came of it. Nothing to hand back. */
export function doneText(grant: GrantRecord): string {
  return wrap(
    grant,
    "done",
    "",
    `${grant.closeReason === "user" ? "The user approved, then stopped," : "The user approved"} your request to ${grant.subject} (${grant.reason}). equin did it once, for you:
${grant.result ?? ""}
It is closed: there is nothing to hand back, and doing it again takes a new request.`,
  );
}

/** What taking up a launcher-applied grant cost the agent. */
const RESTARTED =
  "You were restarted to take this up: any command, monitor or subagent you had running in the background was ended. Start again what you still need.";

/** The wake-up turn of a request the user answered "Always allow". */
export function alwaysText(
  permission: AnyPermission,
  grant: GrantRecord,
): string {
  const always = permission.atNextStart?.always ?? null;
  if (always === null)
    throw new Error(
      `grant ${grant.id} was allowed for good, which ${grant.permission} does not offer`,
    );
  return wrap(
    grant,
    "always",
    "",
    `The user always allows agents to ${grant.subject}, from now on (${grant.reason}).
${always.opened(permission.scopeOf(grant))}
${RESTARTED}
There is nothing to hand back, and nothing to ask next time.`,
  );
}

/** An approved grant whose time ran out before its agent's turn ended: it never had it. */
export function ranOutText(grant: GrantRecord): string {
  return wrap(
    grant,
    "expired",
    "",
    `The user approved your request to ${grant.subject} (${grant.reason}), but its ${grant.minutes} min ran out before your turn ended: you may not. If you still need it, ask again and end your turn at once.`,
  );
}

export function deniedText(grant: GrantRecord): string {
  return wrap(
    grant,
    "denied",
    "",
    `The user denied your request to ${grant.subject}.${grant.denyNote ? `\nTheir note: ${grant.denyNote}` : ""}
Do not work around it. Carry on without it, or ask the user how they want it done.`,
  );
}

export function closedByUserText(
  permission: AnyPermission | null,
  grant: GrantRecord,
): string {
  if (permission?.atNextStart !== undefined)
    return wrap(
      grant,
      "closed",
      "",
      `The user closed what they granted you (to ${grant.subject}): you may not any more, and must not work around it.
You were restarted without it: any command, monitor or subagent you had running in the background was ended.`,
    );
  return wrap(
    grant,
    "closed",
    "",
    `The user closed what they granted you (to ${grant.subject}).${permission === null ? "" : ` ${permission.afterClose(permission.scopeOf(grant))}`}`,
  );
}
