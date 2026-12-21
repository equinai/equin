import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { googleAuthConfig } from "../shared";
import { googleApisService } from "./internal/service";

// Worktree-side registration carrier. The OAuth runtime (descriptor, refresh
// loop, token store) lives in `../central/`. This half registers the Google
// credentials section in the per-worktree Settings UI (ConfigV2.Register),
// and declares the Google APIs the connection reaches in the external-service
// catalogue: the client over the spec in `../shared` that central's
// descriptor names too (central cannot import integrations/billing's server
// barrel).
// No HTTP routes, no onReady.
export { googleApisService };

export default {
  contributions: [
    ConfigV2.Register({ descriptor: googleAuthConfig }),
    ExternalService(googleApisService),
  ],
} satisfies ServerPluginDefinition;
