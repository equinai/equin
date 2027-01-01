import type { ReactElement } from "react";
import { GrantAccessButton } from "@plugins/auth/web";
import type { OAuthPermission } from "@plugins/auth/core";
import type { BigQueryScope } from "../../core";

/** Asks Google for the read-only BigQuery scope on the connected account, in a popup (other granted scopes are kept). */
export function BigQueryGrantButton({
  permission,
  label = "Grant read-only BigQuery access",
}: {
  permission: OAuthPermission<BigQueryScope>;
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
