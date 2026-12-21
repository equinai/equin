import { z } from "zod";
import type { ToolViewProps } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/core";
import {
  ToolCallCard,
  ToolSection,
} from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/web";
import { readCompactContextAnswer } from "@plugins/conversations/plugins/self-compact/core";
import { Markdown } from "@plugins/primitives/plugins/markdown/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";

/** `compact_context`'s input, as its card draws it. */
export const CompactContextInputSchema = z.looseObject({
  keep: z.string(),
  next: z.string(),
});
type CompactContextInput = z.infer<typeof CompactContextInputSchema>;

/**
 * One line: what the agent continues with once compacted, and whether the
 * request was recorded; inside, what the summary must keep and the
 * continuation in full.
 */
export function CompactContextView({
  event,
  input,
}: ToolViewProps<CompactContextInput>) {
  const result = event.result;
  const failed = result?.isError === true;
  const answer =
    result && !failed ? readCompactContextAnswer(result.content) : null;
  return (
    <ToolCallCard
      event={event}
      summary={input.next.split("\n", 1)[0]}
      note={answer?.kind === "queued" ? "· queued" : undefined}
      isError={failed || undefined}
      defaultOpen={failed}
    >
      <Stack gap="sm">
        {failed && (
          <Text
            as="p"
            variant="caption"
            className="text-destructive whitespace-pre-wrap"
          >
            {result.content}
          </Text>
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
        <ToolSection label="Keep" copyText={input.keep}>
          <div className="prose-xs text-caption text-muted-foreground">
            <Markdown>{input.keep}</Markdown>
          </div>
        </ToolSection>
        <ToolSection label="Then" copyText={input.next}>
          <div className="prose-xs text-caption text-muted-foreground">
            <Markdown>{input.next}</Markdown>
          </div>
        </ToolSection>
      </Stack>
    </ToolCallCard>
  );
}
