import type { ReactElement } from "react";
import { GrantAccessButton } from "@plugins/auth/web";
import type { OAuthPermission } from "@plugins/auth/core";
import type { PubSubScope } from "../../core";

/** Asks Google for the Pub/Sub scope on the connected account, in a popup (other granted scopes are kept). */
export function PubSubGrantButton({
  permission,
  label = "Grant Pub/Sub access",
}: {
  permission: OAuthPermission<PubSubScope>;
  label?: string;
}): ReactElement {
  return (
    <GrantAccessButton
      permission={permission}
      label={label}
      variant="default"
    />
  );
}
