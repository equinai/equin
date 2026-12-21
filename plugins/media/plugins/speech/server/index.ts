import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { huggingFaceModelsService, speechVoiceConfig } from "../core";

export default {
  description:
    "Registers the preferred voice per language (speechVoiceConfig) and the speaking pace (the pace field of speechVoiceConfig) for Settings → Config, and lists the huggingface-models download service (the speech engines' pinned models) in the external-service catalogue.",
  contributions: [
    ConfigV2.Register({ descriptor: speechVoiceConfig }),
    ExternalService(huggingFaceModelsService),
  ],
} satisfies ServerPluginDefinition;
