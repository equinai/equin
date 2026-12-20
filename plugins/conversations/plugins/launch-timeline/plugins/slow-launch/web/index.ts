import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ConfigV2 } from "@plugins/config_v2/web";
import { slowLaunchConfig } from "../core";

export default {
  description:
    "Slow-launch web presence: registers the launch budgets (request → first token, request → setup done) for Settings → Config. The reports are slow-op reports (operation kind `launch`) — no renderer of its own.",
  contributions: [ConfigV2.WebRegister({ descriptor: slowLaunchConfig })],
} satisfies PluginDefinition;
