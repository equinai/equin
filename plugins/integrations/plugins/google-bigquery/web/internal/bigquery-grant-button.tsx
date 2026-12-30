import type { ReactElement } from "react";
import { GrantAccessButton } from "@plugins/auth/web";
import { BIGQUERY_SCOPES } from "../../core";

/** Asks Google for the read-only BigQuery scope on the connected account, in a popup (other granted scopes are kept). */
export function BigQueryGrantButton({
  label = "Grant read-only BigQuery access",
}: {
  label?: string;
}): ReactElement {
  return (
    <GrantAccessButton
      providerId="google"
      scopes={[...BIGQUERY_SCOPES]}
      label={label}
      variant="default"
    />
  );
}
