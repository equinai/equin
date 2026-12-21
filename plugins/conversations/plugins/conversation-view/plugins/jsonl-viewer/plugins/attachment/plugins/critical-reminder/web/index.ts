import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { attachmentRenderer } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/attachment/web";
import { CriticalReminderView } from "./components/critical-reminder-view";

export default {
  description:
    "Renders the critical_system_reminder attachment — an instruction Claude Code gave the agent as a system message mid-session, such as after a slow command — as one collapsed row in the context fold: what triggered it, opening to the text.",
  contributions: [
    ...attachmentRenderer({
      match: "critical_system_reminder",
      component: CriticalReminderView,
      role: "context",
    }),
  ],
} satisfies PluginDefinition;
