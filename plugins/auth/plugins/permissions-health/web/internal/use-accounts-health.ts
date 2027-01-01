import type { HealthStatus } from "@plugins/shell/plugins/health-report/web";
import { Auth, useAuthState, useDeclaredPermissions } from "@plugins/auth/web";
import type { AuthStateValue } from "@plugins/auth/core";
import type {
  ResourceResult,
  ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { accountsHealth, accountGaps, type AccountGap } from "./gaps";

/** A provider's display name, from its Accounts row (its id when it has none here). */
export function useProviderName(): (providerId: string) => string {
  const providers = Auth.Provider.useContributions();
  return (providerId) =>
    providers.find((p) => p.id === providerId)?.name ?? providerId;
}

/** The Accounts row's `useStatus`: the pushed auth state, judged against what is declared and asked. */
export function useAccountsHealth(): HealthStatus {
  return accountsHealth(
    useAuthState(),
    useDeclaredPermissions(),
    useProviderName(),
  );
}

/** The accounts that need reconnecting, or null while the state is not known. */
export function useAccountGaps(): AccountGap[] | null {
  const read: ResourceResult<AuthStateValue> | ResourceUnavailable =
    useAuthState();
  const declared = useDeclaredPermissions();
  const nameOf = useProviderName();
  return read.status === "ready" && declared.state === "known"
    ? accountGaps(read.data, declared.requirements, nameOf)
    : null;
}
