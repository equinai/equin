import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { JsonlViewerTool } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/web";
import {
  CompactContextInputSchema,
  CompactContextView,
} from "./components/compact-context-view";

export default {
  description:
    "Renders compact_context MCP tool calls as one line: what the agent continues with once compacted, and · queued once the request was recorded; inside, what the summary must keep and the continuation, as markdown.",
  contributions: [
    JsonlViewerTool.Renderer({
      match: /__compact_context$/,
      icon: symbol("compress"),
      input: CompactContextInputSchema,
      component: CompactContextView,
    }),
  ],
} satisfies PluginDefinition;
