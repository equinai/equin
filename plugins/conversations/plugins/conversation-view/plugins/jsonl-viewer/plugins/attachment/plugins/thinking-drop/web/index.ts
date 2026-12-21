import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { attachmentRenderer } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/attachment/web";
import { ThinkingDropView } from "./components/thinking-drop-view";

export default {
  description:
    "Renders the thinking_drop attachment — a model request that dropped earlier thinking blocks from the context — as one quiet line in the context fold: how many blocks were dropped and from how many turns, why (prefix mismatch, other…), and how many the request still sent.",
  contributions: [
    ...attachmentRenderer({
      match: "thinking_drop",
      component: ThinkingDropView,
      role: "context",
    }),
  ],
} satisfies PluginDefinition;
