import { defineExternalService } from "@plugins/integrations/plugins/billing/server";
import { PIANO_SAMPLES } from "../../shared/service";

/** The client the asset mirror downloads through on a cache miss. */
export const pianoService = defineExternalService(PIANO_SAMPLES);
