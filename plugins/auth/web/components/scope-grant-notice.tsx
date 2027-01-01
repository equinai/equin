import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import {
  missingScopes,
  type AuthAccountState,
  type OAuthPermission,
} from "@plugins/auth/core";
import { useDeclaredPermissions } from "./permission-probes";
import { GrantAccessButton } from "./grant-access-button";

/**
 * Surfaces a "Grant access" affordance for every enabled consumer-declared
 * scope requirement against this provider that is missing from the account's
 * granted scopes. Reads the same declared set as the health report's Accounts
 * row (`useDeclaredPermissions`), so the pane and the row agree; draws
 * nothing until that set is known, and says which feature's switch failed to
 * read when one did.
 */
export function ScopeGrantNotice({
  providerId,
  status,
}: {
  providerId: string;
  status: AuthAccountState;
}) {
  const declared = useDeclaredPermissions();
  // Only OAuth accounts have grantable scopes.
  if (status.kind !== "oauth2" || declared.state === "pending") return null;
  if (declared.state === "failed")
    return (
      <Text as="div" variant="caption" className="text-warning">
        Couldn&apos;t read whether &ldquo;{declared.reason}&rdquo; is on:{" "}
        {declared.message}
      </Text>
    );

  const reqs = declared.requirements.filter(
    (r) => r.permission.providerId === providerId,
  );
  if (reqs.length === 0) return null;

  return (
    <Stack gap="sm">
      {reqs.map((r, i) => (
        <ActiveNotice key={i} permission={r.permission} status={status} />
      ))}
    </Stack>
  );
}

function ActiveNotice({
  permission,
  status,
}: {
  permission: OAuthPermission;
  status: AuthAccountState;
}) {
  // Only surface when something is actually missing. The button itself requests
  // the granted+requested union, so it never needs the missing diff.
  const missing = missingScopes(permission.scopes, status.scopes);
  if (missing.length === 0) return null;

  const providerLabel =
    permission.providerId.charAt(0).toUpperCase() +
    permission.providerId.slice(1);

  return (
    <Stack direction="row" gap="sm" align="center">
      <Fill>
        <Stack gap="2xs">
          <Text as="div" variant="label" className="text-foreground">
            {permission.feature}
          </Text>
          <Text as="div" variant="caption" className="text-muted-foreground">
            Needs additional {providerLabel} access
          </Text>
        </Stack>
      </Fill>
      <Stack direction="row" gap="sm" align="center" className={rigidClass()}>
        <GrantAccessButton permission={permission} />
      </Stack>
    </Stack>
  );
}
