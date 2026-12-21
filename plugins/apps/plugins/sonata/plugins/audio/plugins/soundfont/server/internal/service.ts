import { defineExternalService } from "@plugins/integrations/plugins/billing/server";
import { SOUNDFONT_SAMPLES } from "../../shared/service";

/** The client the asset mirror downloads through on a cache miss. */
export const soundfontService = defineExternalService(SOUNDFONT_SAMPLES);
