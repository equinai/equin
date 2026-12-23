import type { ReactElement } from "react";
import { z } from "zod";
import type { ToolViewProps } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/core";
import { ToolCallCard } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { GrantCard } from "@plugins/auth/plugins/privileged-access/web";

/** `request_permission`'s input, as its card draws it. */
export const RequestPermissionInputSchema = z.looseObject({
  permission: z.string(),
  reason: z.string(),
  minutes: z.number().optional(),
});
type RequestPermissionInput = z.infer<typeof RequestPermissionInputSchema>;

/**
 * A retired per-permission tool's input (`request_box_window`…) as
 * `request_permission`'s: its name said the permission, the rest is the same.
 */
export function retiredRequestInput(permission: string) {
  return RequestPermissionInputSchema.omit({ permission: true }).transform(
    (input): RequestPermissionInput => ({ ...input, permission }),
  );
}

/** The grant id the tool's answer leads with (`grant_id: pgr-…`). */
function grantIdOf(content: string | undefined): string | null {
  return /^grant_id: (pgr-\S+)/.exec(content ?? "")?.[1] ?? null;
}

/**
 * An agent asking for a permission: the request drawn live where it was asked
 * (the grant's card — Approve / Deny, then what happens under it and Close
 * now). The summary names the permission as the agent asked for it; the card
 * says what it is for in the permission's own words.
 */
export function RequestPermissionView({
  event,
  input,
}: ToolViewProps<RequestPermissionInput>): ReactElement {
  const grantId = grantIdOf(event.result?.content);
  return (
    <ToolCallCard
      event={event}
      summary={
        <Text as="span">
          Asks for <span className="font-mono">{input.permission}</span>:{" "}
          {input.reason}
        </Text>
      }
      defaultOpen
    >
      {grantId !== null ? (
        <GrantCard grantId={grantId} />
      ) : (
        <Text as="p" variant="caption" tone="muted">
          {event.result?.content ?? "Waiting for the request to be recorded…"}
        </Text>
      )}
    </ToolCallCard>
  );
}
