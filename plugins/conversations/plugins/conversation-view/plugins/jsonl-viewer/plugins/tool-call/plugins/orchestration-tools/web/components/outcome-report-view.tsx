import { z } from "zod";
import type { ToolViewProps } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/core";
import { ToolCallCard } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/web";
import { Markdown } from "@plugins/primitives/plugins/markdown/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import {
  readSubmitOutcomeReportAnswer,
  type SubmittedReportStanding,
} from "@plugins/tasks/plugins/outcome-report/plugins/capability/core";
import { Refusal } from "./target-chip";

/** `submit_outcome_report`'s input (a retired tool), as its card draws it. */
export const SubmitOutcomeReportInputSchema = z.looseObject({
  body: z.string(),
  question: z.string().optional(),
  answers: z.array(z.string()).optional(),
});
type SubmitOutcomeReportInput = z.infer<typeof SubmitOutcomeReportInputSchema>;

/** The work's standing when the report was saved, in a word. */
const STANDING: Record<SubmittedReportStanding, string> = {
  landed: "· pushed",
  pending: "· waiting for its push",
  none: "· nothing to push",
};

/** The report's first line of prose, markdown markers stripped. */
function headline(body: string): string {
  for (const raw of body.split("\n")) {
    const line = raw
      .replace(/^[\s>#*-]+/, "")
      .replace(/\*\*|__|`/g, "")
      .trim();
    if (line !== "") return line;
  }
  return "Outcome report";
}

/**
 * One line: the report's headline and where the work stood when it was saved
 * (pushed, waiting for its push, nothing to push); inside, the report as
 * markdown and the question it asked. The tool was retired on 2026-11-25 —
 * nothing else draws these reports any more, so the body stays here, folded.
 */
export function SubmitOutcomeReportView({
  event,
  input,
}: ToolViewProps<SubmitOutcomeReportInput>) {
  const result = event.result;
  const failed = result?.isError === true;
  const answer =
    result && !failed ? readSubmitOutcomeReportAnswer(result.content) : null;
  const answers = input.answers ?? [];
  return (
    <ToolCallCard
      event={event}
      summary={headline(input.body)}
      note={
        failed
          ? "· refused"
          : answer?.kind === "saved"
            ? STANDING[answer.standing]
            : undefined
      }
      isError={failed || undefined}
      defaultOpen={failed}
    >
      <Stack gap="sm">
        {failed && <Refusal message={result.content} />}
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
        <div className="prose-xs text-caption text-muted-foreground">
          <Markdown>{input.body}</Markdown>
        </div>
        {input.question !== undefined && (
          <Stack gap="xs">
            <Text as="p" variant="label">
              {input.question}
            </Text>
            {answers.length > 0 && (
              <Text as="p" variant="caption" tone="muted">
                {answers.join(" · ")}
              </Text>
            )}
          </Stack>
        )}
      </Stack>
    </ToolCallCard>
  );
}
