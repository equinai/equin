import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { unpkgService } from "../core";

export default {
  description:
    "Lists unpkg (unpkg.com, where a prototype's frame loads React, ReactDOM and Babel) in the external-service catalogue.",
  contributions: [ExternalService(unpkgService)],
} satisfies ServerPluginDefinition;
