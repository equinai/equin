import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { googleMapConfig } from "../shared/config";
import { googleMapsJsService } from "../shared/service";

export default {
  description:
    "Stores the Google map's settings (Scroll zoom speed) so Settings can edit them, and lists the Maps JavaScript API the page loads (google-maps-js) in the external-service catalogue.",
  contributions: [
    ConfigV2.Register({ descriptor: googleMapConfig }),
    ExternalService(googleMapsJsService),
  ],
} satisfies ServerPluginDefinition;
