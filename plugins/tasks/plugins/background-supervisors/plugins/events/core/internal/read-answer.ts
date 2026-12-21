import { MESSAGE_OUTCOMES, type MessageOutcome } from "./entities";

/**
 * The text of `read_event_message`'s answer, written by the tool (server) and
 * read back by its transcript card, from this one place so the two cannot
 * drift. A text the reader does not recognise stays text.
 */
export type EventMessageAnswer =
  /** The message, every line of it. */
  | {
      kind: "message";
      id: string;
      events: number;
      lines: number;
      /** ISO instant the message was sent. */
      sentAt: string;
      outcome: MessageOutcome;
      /** The lines grouped by stream, as markdown (`## <stream>`, `- <line>`). */
      body: string;
    }
  /** The id given is not an event message id. */
  | { kind: "not-an-id"; id: string }
  /** No such message for the caller's role (or no longer kept). */
  | { kind: "not-found"; id: string; kept: number };

export type ReadEventMessageAnswer =
  EventMessageAnswer | { kind: "text"; text: string };

export function formatEventMessageAnswer(answer: EventMessageAnswer): string {
  switch (answer.kind) {
    case "message":
      return `${answer.id} · ${answer.events} events · ${answer.lines} lines · sent ${answer.sentAt} (${answer.outcome})${answer.body === "" ? "" : `\n${answer.body}`}`;
    case "not-an-id":
      return `"${answer.id}" is not an event message id (sevmsg-…).`;
    case "not-found":
      return `No event message "${answer.id}" for your background supervisor (only the last ${answer.kept} are kept).`;
  }
}

const HEAD = /^(\S+) · (\d+) events · (\d+) lines · sent (\S+) \((\w+)\)$/;

function isOutcome(s: string): s is MessageOutcome {
  return (MESSAGE_OUTCOMES as readonly string[]).includes(s);
}

export function readEventMessageAnswer(text: string): ReadEventMessageAnswer {
  const nl = text.indexOf("\n");
  const head = HEAD.exec(nl === -1 ? text : text.slice(0, nl));
  if (head && isOutcome(head[5]!))
    return {
      kind: "message",
      id: head[1]!,
      events: Number(head[2]),
      lines: Number(head[3]),
      sentAt: head[4]!,
      outcome: head[5],
      body: nl === -1 ? "" : text.slice(nl + 1),
    };
  const notAnId =
    /^"([\s\S]*)" is not an event message id \(sevmsg-…\)\.$/.exec(text);
  if (notAnId) return { kind: "not-an-id", id: notAnId[1]! };
  const notFound =
    /^No event message "([\s\S]*)" for your background supervisor \(only the last (\d+) are kept\)\.$/.exec(
      text,
    );
  if (notFound)
    return { kind: "not-found", id: notFound[1]!, kept: Number(notFound[2]) };
  return { kind: "text", text };
}
