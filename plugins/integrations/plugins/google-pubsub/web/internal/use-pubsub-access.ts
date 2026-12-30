import { useScopeAccess, type ScopeAccess } from "@plugins/auth/web";
import type {
  ResourceResult,
  ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { PUBSUB_SCOPES } from "../../core";

/** Whether the Google connection carries the Pub/Sub scope: `granted`, `missing` (grant it), or no Google account (`disconnected`). */
export type PubSubAccess = ScopeAccess;

/** The Pub/Sub scope on the shared Google connection, as a read (loading and failure are states). */
export function usePubSubAccess():
  ResourceResult<PubSubAccess> | ResourceUnavailable {
  return useScopeAccess("google", PUBSUB_SCOPES);
}
