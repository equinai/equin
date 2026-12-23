import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { attachmentRenderer } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/attachment/web";
import { TaskStatusView } from "./components/task-status-view";

export default {
  description:
    "Renders the task_status attachment — the state of a background task, told to the agent again after a compaction — as one collapsed row in the context fold: the kind of task, its state and what it does, opening to the whole command and its output file.",
  contributions: [
    ...attachmentRenderer({
      match: "task_status",
      component: TaskStatusView,
      role: "context",
    }),
  ],
} satisfies PluginDefinition;
