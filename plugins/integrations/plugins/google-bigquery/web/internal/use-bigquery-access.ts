import { useScopeAccess, type ScopeAccess } from "@plugins/auth/web";
import type {
  ResourceResult,
  ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import type { OAuthPermission } from "@plugins/auth/core";
import type { BigQueryScope } from "../../core";

/** Whether the Google connection carries the read-only BigQuery scope: `granted`, `missing` (grant it), or no Google account (`disconnected`). */
export type BigQueryAccess = ScopeAccess;

/** The read-only BigQuery scope on the shared Google connection, for the caller's feature, as a read (loading and failure are states). */
export function useBigQueryAccess(
  permission: OAuthPermission<BigQueryScope>,
): ResourceResult<BigQueryAccess> | ResourceUnavailable {
  return useScopeAccess(permission);
}
