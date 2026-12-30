import { useScopeAccess, type ScopeAccess } from "@plugins/auth/web";
import type {
  ResourceResult,
  ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { BIGQUERY_SCOPES } from "../../core";

/** Whether the Google connection carries the read-only BigQuery scope: `granted`, `missing` (grant it), or no Google account (`disconnected`). */
export type BigQueryAccess = ScopeAccess;

/** The read-only BigQuery scope on the shared Google connection, as a read (loading and failure are states). */
export function useBigQueryAccess():
  ResourceResult<BigQueryAccess> | ResourceUnavailable {
  return useScopeAccess("google", BIGQUERY_SCOPES);
}
