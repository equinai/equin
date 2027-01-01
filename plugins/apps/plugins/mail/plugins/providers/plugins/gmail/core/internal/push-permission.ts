import { defineOAuthPermission } from "@plugins/auth/core";
import { PUBSUB_SCOPES } from "@plugins/integrations/plugins/google-pubsub/core";

/** Gmail's push: needed while instant updates are set up. */
export const gmailPushPermission = defineOAuthPermission({
  providerId: "google",
  scopes: PUBSUB_SCOPES,
  feature: "Gmail instant updates (Pub/Sub push)",
  whenMissing: "attention",
});
