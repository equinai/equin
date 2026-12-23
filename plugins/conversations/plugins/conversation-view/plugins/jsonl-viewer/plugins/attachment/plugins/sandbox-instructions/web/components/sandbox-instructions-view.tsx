import { formatTokenCount } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/web";
import { CollapsibleCard } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/collapsible-card/web";
import type { AttachmentRendererProps } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/attachment/core";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { readSandboxInstructions } from "../../core";

const sandboxIcon = symbol("shield");

/**
 * What Claude Code told the agent about the sandbox its Bash commands run in.
 * The text is drawn as written, not as markdown: it carries the sandbox's
 * settings as raw JSON, whose path globs would read as emphasis.
 */
export function SandboxInstructionsView({ event }: AttachmentRendererProps) {
  const text = readSandboxInstructions(event.attachment);
  return (
    <CollapsibleCard
      icon={<Icon icon={sandboxIcon} className="size-3.5" />}
      label="Sandbox instructions"
      note={`· ${formatTokenCount(text.length)} characters`}
    >
      <Scroll className="max-h-64">
        <Text
          as="p"
          variant="caption"
          className="whitespace-pre-wrap break-words text-muted-foreground"
        >
          {text}
        </Text>
      </Scroll>
    </CollapsibleCard>
  );
}
