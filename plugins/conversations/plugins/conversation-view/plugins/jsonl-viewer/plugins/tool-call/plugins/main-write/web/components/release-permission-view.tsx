import type { ReactElement } from "react";
import { z } from "zod";
import type { ToolViewProps } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/core";
import { ToolCallCard } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/web";
import { IdChip } from "@plugins/active-data/plugins/id-chip/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { readReleaseGrantAnswer } from "@plugins/auth/plugins/privileged-access/core";

/** `release_permission`'s input. */
export const ReleasePermissionInputSchema = z.looseObject({
  permission: z.string(),
});
type ReleasePermissionInput = z.infer<typeof ReleasePermissionInputSchema>;

/**
 * A retired per-permission tool's input (`release_box_window`…, which took
 * none) as `release_permission`'s: its name said the permission.
 */
export function retiredReleaseInput(permission: string) {
  return z
    .looseObject({})
    .transform((): ReleasePermissionInput => ({ permission }));
}

/**
 * `release_permission`'s call, on one line: what it handed back — each
 * grant's chip, opening its card — or that it held nothing to hand back.
 */
export function ReleasePermissionView({
  event,
  input,
}: ToolViewProps<ReleasePermissionInput>): ReactElement {
  const answer = event.result
    ? readReleaseGrantAnswer(event.result.content)
    : null;
  return (
    <ToolCallCard
      event={event}
      summary={
        <Text as="span">
          Hands back <span className="font-mono">{input.permission}</span>
        </Text>
      }
      aside={
        answer?.kind === "released" ? (
          <Cluster gap="xs">
            {answer.grantIds.map((id) => (
              <IdChip key={id} id={id} />
            ))}
          </Cluster>
        ) : undefined
      }
      note={
        answer?.kind === "released"
          ? "· handed back"
          : answer?.kind === "nothing"
            ? "· nothing to hand back"
            : undefined
      }
    >
      {answer?.kind === "text" && (
        <Text as="p" variant="caption" tone="muted">
          {answer.text}
        </Text>
      )}
    </ToolCallCard>
  );
}
