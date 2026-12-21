import { CollapsibleCard } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/collapsible-card/web";
import type { AttachmentRendererProps } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/attachment/core";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { readCriticalReminder } from "../../core";

const reminderIcon = symbol("campaign");

/**
 * An instruction Claude Code gave the agent as a system message mid-session.
 * The closed row says what triggered it; opening it shows the full text.
 */
export function CriticalReminderView({ event }: AttachmentRendererProps) {
  const { text, trigger } = readCriticalReminder(event.attachment);
  return (
    <CollapsibleCard
      icon={<Icon icon={reminderIcon} className="size-3.5" />}
      label="System reminder"
      note={trigger === null ? undefined : `· ${trigger}`}
    >
      <Text
        as="p"
        variant="caption"
        className="whitespace-pre-wrap break-words text-muted-foreground"
      >
        {text}
      </Text>
    </CollapsibleCard>
  );
}
