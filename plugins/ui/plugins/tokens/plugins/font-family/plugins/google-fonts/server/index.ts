import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { googleFontsService } from "../core";

export default {
  description:
    "Lists Google Fonts (google-fonts: fonts.googleapis.com and fonts.gstatic.com, loaded by the page) in the external-service catalogue.",
  contributions: [ExternalService(googleFontsService)],
} satisfies ServerPluginDefinition;
