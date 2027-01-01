import { useScopeAccess, type ScopeAccess } from "@plugins/auth/web";
import type {
  ResourceResult,
  ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import type { OAuthPermission } from "@plugins/auth/core";
import type { PubSubScope } from "../../core";

/** Whether the Google connection carries the Pub/Sub scope: `granted`, `missing` (grant it), or no Google account (`disconnected`). */
export type PubSubAccess = ScopeAccess;

/** The Pub/Sub scope on the shared Google connection, for the caller's feature, as a read (loading and failure are states). */
export function usePubSubAccess(
  permission: OAuthPermission<PubSubScope>,
): ResourceResult<PubSubAccess> | ResourceUnavailable {
  return useScopeAccess(permission);
}
