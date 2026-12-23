import { CollapsibleCard } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/collapsible-card/web";
import { FilePath } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/file-path/web";
import type { AttachmentRendererProps } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/attachment/core";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { readTaskStatus } from "../../core";

const taskIcon = symbol("terminal");

/**
 * The state of a background task as Claude Code told it to the agent again
 * after a compaction. It is what was true then, not live.
 */
export function TaskStatusView({ event }: AttachmentRendererProps) {
  const task = readTaskStatus(event.attachment);
  return (
    <CollapsibleCard
      icon={<Icon icon={taskIcon} className="size-3.5" />}
      label={task.kind}
      note={`· ${task.status}`}
      summary={task.description}
    >
      <Scroll className="max-h-64">
        <Text
          as="p"
          variant="code"
          tone="muted"
          className="whitespace-pre-wrap break-words"
        >
          {task.detail}
        </Text>
      </Scroll>
      {task.progress !== null && (
        <Text as="p" variant="caption" tone="muted">
          {task.progress}
        </Text>
      )}
      {task.outputPath !== null && <FilePath filePath={task.outputPath} />}
    </CollapsibleCard>
  );
}
