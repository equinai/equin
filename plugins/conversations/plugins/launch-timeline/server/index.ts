import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { conversationLaunchesServed } from "./internal/resource";
import { launchMarked } from "./internal/tables-launch-marked";

export {
  abandonLaunch,
  announceCheckoutEnded,
  claimLaunchCheck,
  markAgentLaunchPhase,
  markCheckoutBooted,
  markCheckoutEnded,
  markLaunchPromptTyped,
  openLaunch,
  readLaunch,
} from "./internal/record";
export { launchMarked } from "./internal/tables-launch-marked";
export type { LaunchMarkedPayload } from "./internal/tables-launch-marked";

export default {
  description:
    "One record per agent launch (conversations_ext_launch): from the request to the first streamed token and the first complete message — the spawn job opens it (openLaunch), the worktree.prepare child marks its start, boot, every checkout step and its end (markCheckoutBooted / markCheckoutEnded), the sdk runtime marks what the agent's events report (markAgentLaunchPhase: started, CLI ready, first token, first message), and the spawn job marks the launch prompt typed (markLaunchPromptTyped). First-wins marks; served as the conversations.launches window. Announces, from the backend only, each mark that can complete a judgement (conversations.launchMarked: prompt typed, first token, checkout ended) and holds each judgement's first-wins claim (claimLaunchCheck) for slow-launch.",
  register: [launchMarked],
  contributions: [...conversationLaunchesServed.declare],
} satisfies ServerPluginDefinition;
