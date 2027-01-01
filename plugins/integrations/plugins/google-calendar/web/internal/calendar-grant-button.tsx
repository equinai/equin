import type { ReactElement } from "react";
import { GrantAccessButton } from "@plugins/auth/web";
import type { OAuthPermission } from "@plugins/auth/core";
import type { CalendarScope } from "../../core";

/** Asks Google for the calendar scope on the connected account, in a popup (other granted scopes are kept). */
export function CalendarGrantButton({
  permission,
  label = "Grant Google Calendar access",
  variant = "default",
}: {
  permission: OAuthPermission<CalendarScope>;
  label?: string;
  variant?: "default" | "outline";
}): ReactElement {
  return (
    <GrantAccessButton
      permission={permission}
      label={label}
      variant={variant}
    />
  );
}
