import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { eventField, Trigger } from "@plugins/infra/plugins/events/server";
import { launchMarked } from "@plugins/conversations/plugins/launch-timeline/server";
import { slowLaunchConfig } from "../core";
import { judgeLaunchJob } from "./internal/judge-job";

export default {
  description:
    "Judges every agent launch once its record holds a check's marks (conversations.launchMarked: prompt-typed, first-token, prepare-ended, in any order): request → first token over firstTokenMs (only a launch that typed a prompt, once its checkout ended), or request → setup done over setupMs, on awake time, files one slow-op item (operation kind `launch`, operation `first-token (<checkout source>)` / `setup (<checkout source>)`) whose waits are the launch's stretches and checkout steps — so the report names the slowest — through the slow-op funnel (dark wakes off, deduped per operation). Each check filed once (claimed first-wins on the record). Skips an abandoned spawn (its failure is its report) and a launch across a reboot.",
  register: [judgeLaunchJob],
  contributions: [
    ConfigV2.Register({ descriptor: slowLaunchConfig }),
    Trigger({
      on: launchMarked,
      do: judgeLaunchJob,
      with: {
        conversationId: eventField("conversationId"),
        instant: eventField("instant"),
      },
      oneShot: false,
    }),
  ],
} satisfies ServerPluginDefinition;
