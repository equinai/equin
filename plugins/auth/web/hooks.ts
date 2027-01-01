import {
  mapResource,
  type ResourceResult,
  type ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { useLive } from "@plugins/network/plugins/live/web";
import type {
  AuthAccountState,
  AuthStateValue,
  OAuthPermission,
} from "@plugins/auth/core";
import { authState, missingScopes } from "@plugins/auth/core";

/**
 * The shared auth state — `unavailable` on a host without the computer (the
 * browser demo): accounts live on its central runtime.
 */
export function useAuthState():
  ResourceResult<AuthStateValue> | ResourceUnavailable {
  return useLive(authState);
}

/**
 * One provider's account state, as a read: loading until the auth state
 * arrives, error when it could not be read, and on the ready arm the account
 * state — or `null` when the auth state arrived and names no such provider
 * (normal in an agent worktree: central runs main's code, so it does not know
 * a provider added on a branch). The three are never the same value, so a
 * failed read cannot pass for "no account".
 */
export function useAccountStatus(
  providerId: string,
): ResourceResult<AuthAccountState | null> | ResourceUnavailable {
  return mapResource(
    useAuthState(),
    (state) => state.providers[providerId] ?? null,
  );
}

/** Whether a connected account carries a scope set: `granted`, `missing` (grant it), or no account (`disconnected`). */
export type ScopeAccess = "granted" | "missing" | "disconnected";

/** A permission on its provider's account, as a read (loading and failure are states). */
export function useScopeAccess(
  permission: OAuthPermission,
): ResourceResult<ScopeAccess> | ResourceUnavailable {
  return mapResource(useAccountStatus(permission.providerId), (account) => {
    if (account === null || !account.connected) return "disconnected";
    return missingScopes(permission.scopes, account.scopes).length === 0
      ? "granted"
      : "missing";
  });
}
