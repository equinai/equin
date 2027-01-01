import { defineOAuthPermission } from "@plugins/auth/core";
import { BIGQUERY_SCOPES } from "@plugins/integrations/plugins/google-bigquery/core";

/** `info`: an install with a Google account and no Cloud billing must not be put on attention. */
export const cloudSpendPermission = defineOAuthPermission({
  providerId: "google",
  scopes: BIGQUERY_SCOPES,
  feature: "Read your Google Cloud billing export",
  whenMissing: "info",
});
