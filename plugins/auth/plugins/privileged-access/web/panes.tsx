import {
  Pane,
  PaneChrome,
  defineRoute,
  resolveRow,
  type ResolveResult,
} from "@plugins/primitives/plugins/pane/web";
import { rowOrStale, useLive } from "@plugins/network/plugins/live/web";
import { privilegedGrants } from "../core";
import { settingsApp } from "@plugins/apps/plugins/settings/plugins/shell/core";
import { PrivilegedAccessView } from "./components/privileged-access-view";
import { GrantCard } from "./components/grant-card";

const privilegedAccessRoute = defineRoute({
  id: "privileged-access",
  segment: "privileged-access",
});

/** Settings → Permissions: requests and grants, the declared permissions, approvers, the audit and main's write gate. */
export const privilegedAccessPane = Pane.define({
  route: privilegedAccessRoute,
  app: settingsApp,
  component: PrivilegedAccessBody,
  title: "Permissions",
});

function PrivilegedAccessBody() {
  return (
    <PaneChrome pane={privilegedAccessPane} layout="flow">
      <PrivilegedAccessView />
    </PaneChrome>
  );
}

const privilegedGrantRoute = defineRoute({
  id: "privileged-grant",
  segment: "grant/:grantId",
  parent: privilegedAccessRoute,
});

/**
 * One grant's card beside Permissions: what a `pgr-…` id opens (its
 * chip, the box audit's window column).
 */
export const privilegedGrantPane = Pane.define({
  route: privilegedGrantRoute,
  app: settingsApp,
  component: PrivilegedGrantBody,
  useResolve: useResolveGrant,
  title: { useText: useGrantTitle, fallback: "Request" },
});

function useResolveGrant({ grantId }: { grantId: string }): ResolveResult {
  return resolveRow(useLive(privilegedGrants, { id: grantId }));
}

/** Its permission's title ("Write to main") once the grant is read. */
function useGrantTitle({ grantId }: { grantId: string }): string | undefined {
  const grant = rowOrStale(useLive(privilegedGrants, { id: grantId }));
  return grant === undefined ? undefined : grant.title;
}

function PrivilegedGrantBody() {
  const { grantId } = privilegedGrantPane.useParams();
  return (
    <PaneChrome pane={privilegedGrantPane} layout="flow">
      <GrantCard grantId={grantId} />
    </PaneChrome>
  );
}
