import { z } from "zod";
import type { ToolViewProps } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/core";
import { ToolCallCard } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/web";
import { IdChip } from "@plugins/active-data/plugins/id-chip/web";
import { Markdown } from "@plugins/primitives/plugins/markdown/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { readEventMessageAnswer } from "@plugins/tasks/plugins/background-supervisors/plugins/events/core";
import { Refusal } from "./target-chip";

/** `read_event_message`'s input, as its card draws it. */
export const ReadEventMessageInputSchema = z.looseObject({
  message_id: z.string(),
});
type ReadEventMessageInput = z.infer<typeof ReadEventMessageInputSchema>;

/**
 * One line: the event message read (its id, how many events and lines, and
 * its delivery when it was not sent); inside, its lines grouped by stream, as markdown. An id that
 * is not a message's, or a message no longer kept, turns the card to its error
 * tone with the tool's words.
 */
export function ReadEventMessageView({
  event,
  input,
}: ToolViewProps<ReadEventMessageInput>) {
  const result = event.result;
  const failed = result?.isError === true;
  const answer =
    result && !failed ? readEventMessageAnswer(result.content) : null;
  const missed =
    failed || answer?.kind === "not-an-id" || answer?.kind === "not-found";
  return (
    <ToolCallCard
      event={event}
      aside={<IdChip id={input.message_id.trim()} />}
      summary={
        answer?.kind === "message"
          ? `${answer.events} events · ${answer.lines} lines`
          : undefined
      }
      note={
        answer?.kind === "message" && answer.outcome !== "sent"
          ? `· ${answer.outcome}`
          : answer?.kind === "not-found"
            ? "· not found"
            : answer?.kind === "not-an-id"
              ? "· not a message id"
              : failed
                ? "· refused"
                : undefined
      }
      isError={missed || undefined}
      defaultOpen={missed}
    >
      {failed && <Refusal message={result.content} />}
      {(answer?.kind === "not-an-id" || answer?.kind === "not-found") && (
        <Refusal message={result!.content} />
      )}
      {answer?.kind === "message" && answer.body.trim() !== "" && (
        <div className="prose-xs text-caption text-muted-foreground">
          <Markdown>{answer.body}</Markdown>
        </div>
      )}
      {answer?.kind === "text" && (
        <Text
          as="p"
          variant="caption"
          tone="muted"
          className="whitespace-pre-wrap"
        >
          {answer.text}
        </Text>
      )}
    </ToolCallCard>
  );
}
