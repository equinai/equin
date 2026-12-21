import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@plugins/database/server";
import { Mcp } from "@plugins/infra/plugins/mcp/server";
import { granted } from "@plugins/tasks/plugins/orchestration/plugins/mandate/server";
import { backgroundSupervisor } from "@plugins/tasks/plugins/background-supervisors/core";
import { roleOfConversation } from "@plugins/tasks/plugins/background-supervisors/server";
import {
  MESSAGES_KEPT_PER_ROLE,
  eventMessageIdKind,
  formatEventMessageAnswer,
  renderEventLine,
} from "../../core";
import { _supervisorEventMessages } from "./tables";
import { streamLabel } from "./streams";

function text(t: string) {
  return { content: [{ type: "text" as const, text: t }] };
}

/**
 * Every line of one of the caller's role's event messages — the message text
 * shows the most frequent ones and sums the rest in a `+N more` line.
 */
export const readEventMessageTool = Mcp.tool({
  name: "read_event_message",
  when: granted(backgroundSupervisor),
  description: `Read every line of an event message your background supervisor received (\`sevmsg-…\`, named at the foot of a message whose lines did not all fit): each event's stream, count, kind, title and ref (a report id — read the whole report from there). Only your own background supervisor's messages; the last ${MESSAGES_KEPT_PER_ROLE} are kept.`,
  inputSchema: {
    message_id: z.string().min(1).describe("The message id (sevmsg-…)."),
  },
  async handler(input, { conversationId }) {
    const role = await roleOfConversation(conversationId);
    if (role === null)
      throw new Error(
        "This conversation is not a background supervisor's session.",
      );
    const messageId = input.message_id.trim();
    if (!eventMessageIdKind.is(messageId))
      return text(
        formatEventMessageAnswer({ kind: "not-an-id", id: messageId }),
      );
    const m = _supervisorEventMessages;
    const [row] = await db
      .select()
      .from(m)
      .where(and(eq(m.id, messageId), eq(m.roleId, role.roleId)));
    if (!row)
      return text(
        formatEventMessageAnswer({
          kind: "not-found",
          id: input.message_id,
          kept: MESSAGES_KEPT_PER_ROLE,
        }),
      );
    const byStream = new Map<string, string[]>();
    for (const l of row.lines) {
      const label = streamLabel(l.streamId);
      byStream.set(label, [
        ...(byStream.get(label) ?? []),
        `- ${renderEventLine(l)}`,
      ]);
    }
    return text(
      formatEventMessageAnswer({
        kind: "message",
        id: row.id,
        events: row.events,
        lines: row.lines.length,
        sentAt: row.sentAt.toISOString(),
        outcome: row.outcome,
        body: [...byStream]
          .flatMap(([s, ls]) => ["", `## ${s}`, ...ls])
          .join("\n"),
      }),
    );
  },
});
