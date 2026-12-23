import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Conversation } from "@plugins/conversations/plugins/conversation-view/web";
import { Item } from "@plugins/conversations/plugins/conversation-ui/plugins/item/web";
import { ThemeEngine } from "@plugins/ui/plugins/theme-engine/web";
import {
  OpQueueItemActions,
  OpenConversationAction,
  activityRowPresentation,
} from "./components/activity-panel";
import { OpStatusBanner } from "./components/op-status-banner";
import { OpStatusChip } from "./components/op-status-chip";
import { opStatusTheme } from "./internal/theme";

export default {
  description:
    "The activity panel above the prompt input, while the conversation has an op in flight: where that op stands (its place in the push queue, its phases, when it lands), expandable into a table (DataView) of everything running on the machine in groups — the push queue, the builds, the checks, the tests, the rest, and equin's own background work — each row with its phases as segments, a few words of status and its time, opening its op detail pane or its conversation. Also a sidebar row chip flagging the same op (hourglass while parked in a wait).",
  contributions: [
    Conversation.AbovePromptInput({
      id: "op-status",
      // A checkout's ops: an equin worktree's builds and pushes, a repo
      // workspace's project runs (`run_project_command`, land checks).
      requires: ["git"],
      component: OpStatusBanner,
    }),
    Item.Chips({ id: "op-status", component: OpStatusChip }),
    activityRowPresentation,
    ThemeEngine.SubTheme(opStatusTheme),
    OpQueueItemActions({
      id: "open-conversation",
      component: OpenConversationAction,
    }),
  ],
  slots: { queueActions: OpQueueItemActions },
} satisfies PluginDefinition;
