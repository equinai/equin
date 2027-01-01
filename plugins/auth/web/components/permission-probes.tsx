import { useEffect, type ReactNode } from "react";
import type { Hook } from "@plugins/framework/plugins/hook-value/core";
import {
  OnScreenScope,
  type ResourceResult,
  type ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { Auth, type AuthPermissionContribution } from "../slots";
import {
  declaredRequirements,
  requirementPublications,
  type DeclaredPermissions,
  type RequirementEnabled,
} from "../internal/declared-permissions";

/** A requirement's `useEnabled` read, as what its probe publishes. */
function enabledOf(
  read: ResourceResult<boolean> | ResourceUnavailable,
): RequirementEnabled {
  switch (read.status) {
    case "ready":
      return read.data;
    // Read off a computer this subtree has none of (the demo): the feature is off here.
    case "unavailable":
      return false;
    case "loading":
      return { state: "pending" };
    case "error":
      return { state: "failed", message: read.error.message };
  }
}

/** One gated requirement's always-on reader: its own component, so its hook is called once, unconditionally. */
function RequirementProbe({
  requirement,
  useEnabled,
}: {
  requirement: AuthPermissionContribution;
  useEnabled: Hook<() => ResourceResult<boolean> | ResourceUnavailable>;
}): ReactNode {
  // Keyed by value (small plain data): a read building an equal answer each
  // render re-publishes nothing.
  const key = JSON.stringify(enabledOf(useEnabled()));
  useEffect(
    () =>
      requirementPublications.publish(
        requirement,
        JSON.parse(key) as RequirementEnabled,
      ),
    [requirement, key],
  );
  return null;
}

/**
 * Mounted at `Core.Root` (each plugin scope): one probe per gated
 * `Auth.Permission`, each publishing whether its feature is on into the
 * page's publication store, read by `useDeclaredPermissions`. A
 * requirement added later (a deferred plugin tier) adds a probe.
 *
 * Like the health report's own probes they hold no page (live-state's
 * `OnScreenScope`): their readers draw their own not-known-yet state.
 */
export function PermissionProbes(): ReactNode {
  const requirements = Auth.Permission.useContributions();
  return (
    <OnScreenScope onScreen={false}>
      {requirements.map((r, i) =>
        r.useEnabled ? (
          <RequirementProbe
            key={`${r._pluginId ?? ""}#${i}`}
            requirement={r}
            useEnabled={r.useEnabled}
          />
        ) : null,
      )}
    </OnScreenScope>
  );
}

/**
 * Every enabled `Auth.Permission` (declared at push, whatever has run
 * yet), `pending` until each gated one's probe has answered, or `failed`
 * naming the requirement whose read failed.
 */
export function useDeclaredPermissions(): DeclaredPermissions {
  const contributions = Auth.Permission.useContributions();
  const publications = requirementPublications.usePublications();
  return declaredRequirements(contributions, publications);
}
