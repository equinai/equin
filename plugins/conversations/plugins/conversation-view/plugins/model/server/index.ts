import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { switchConversationsModel } from "../core";
import { handleSwitchModel } from "./internal/handle-switch-model";

export default {
  description:
    "Switches conversations to another model (one, or every open one of a family): writes the model their agents' next start runs, which the runtime applies at the next message.",
  httpRoutes: {
    [switchConversationsModel.route]: handleSwitchModel,
  },
} satisfies ServerPluginDefinition;
