import type { IntegrationStatus } from "@plugins/auth/web";
import {
  useBigQueryAccess,
  type BigQueryAccess,
} from "@plugins/integrations/plugins/google-bigquery/web";
import {
  mapResource,
  type ResourceResult,
  type ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { cloudSpendPermission } from "./permission";

/** The Accounts row's badge: it tells the access only — nothing here has read the export. */
function statusOf(access: BigQueryAccess): IntegrationStatus {
  return access === "granted"
    ? { tone: "success", label: "Access granted" }
    : { tone: "muted", label: "Not set up" };
}

export function useCloudSpendStatus():
  ResourceResult<IntegrationStatus> | ResourceUnavailable {
  return mapResource(useBigQueryAccess(cloudSpendPermission), statusOf);
}
