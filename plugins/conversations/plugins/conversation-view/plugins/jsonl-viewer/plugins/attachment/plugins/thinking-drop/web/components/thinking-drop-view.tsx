import { EventLine } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/web";
import type { AttachmentRendererProps } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/attachment/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { readThinkingDrop } from "../../core";

const thinkingIcon = symbol("lightbulb");

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * A model request that dropped earlier thinking blocks from the context. Few
 * facts, so a line: how many blocks were dropped (from how many turns), why,
 * and how many the request still sent.
 */
export function ThinkingDropView({ event }: AttachmentRendererProps) {
  const drop = readThinkingDrop(event.attachment);
  const why = drop.reasons
    .map((r) =>
      drop.reasons.length === 1 ? r.reason : `${r.reason} ${r.blocks}`,
    )
    .join(", ");
  return (
    <EventLine
      icon={<Icon icon={thinkingIcon} className="size-3.5" />}
      label="Thinking dropped"
    >
      <span className="truncate text-foreground">
        {plural(drop.blocksDropped, "block")} from{" "}
        {plural(drop.turnsDropped, "turn")}
      </span>
      {why !== "" && <span className="truncate">· {why}</span>}
      <span className="truncate">· {drop.blocksSent} still sent</span>
    </EventLine>
  );
}
