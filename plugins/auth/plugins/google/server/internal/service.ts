import { defineExternalService } from "@plugins/integrations/plugins/billing/server";
import { GOOGLE_APIS } from "../../shared";

/** Google's APIs on the user's Google connection: the client over the shared spec (`GOOGLE_APIS`). */
export const googleApisService = defineExternalService(GOOGLE_APIS);
