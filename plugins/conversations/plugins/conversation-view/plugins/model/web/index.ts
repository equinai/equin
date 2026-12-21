import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { conversationPane } from "@plugins/conversations/plugins/conversation-view/web";
import { ModelChip } from "./components/model-chip";

export default {
  description:
    "The conversation's model as a header chip whose menu switches it, and upgrades every open conversation of its family to the family's current version.",
  contributions: [
    conversationPane.Actions({ id: "model", component: ModelChip }),
  ],
} satisfies PluginDefinition;
