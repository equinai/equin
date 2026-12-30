import type { ReactElement } from "react";
import {
  Pane,
  PaneChrome,
  defineRoute,
  resolveRow,
  useOpenPane,
  type ResolveResult,
} from "@plugins/primitives/plugins/pane/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { billingMeters } from "@plugins/integrations/plugins/billing/core";
import { debugApp } from "@plugins/apps/plugins/debug/plugins/shell/core";
import { BillingView } from "./components/billing-view";
import { MeterDetail } from "./components/meter-detail";

export const billingRoute = defineRoute({
  id: "debug-billing",
  segment: "billing",
});

export const billingPane = Pane.define({
  title: "Subscriptions & quotas",
  route: billingRoute,
  app: debugApp,
  component: BillingBody,
});

function BillingBody(): ReactElement {
  const openPane = useOpenPane();
  const open = meterPane.useRouteEntry()?.params;
  return (
    <PaneChrome pane={billingPane} layout="flow">
      <BillingView
        selectedId={open?.id}
        linkTo={(id) => openPane.to(meterPane, { id }, { mode: "push" })}
      />
    </PaneChrome>
  );
}

// Detail (/debug/billing/meter/<service.meter>): one meter — its reading, the
// period's pace against its cap, where its value comes from, and its actions.
export const meterPane = Pane.define({
  title: "Meter",
  route: defineRoute({
    id: "debug-billing-meter",
    segment: "meter/:id",
    parent: billingRoute,
  }),
  app: debugApp,
  useResolve: useResolveMeter,
  component: MeterBody,
});

function useResolveMeter({ id }: { id: string }): ResolveResult {
  // The by-id row read (`billing.meters:rows`).
  return resolveRow(useLive(billingMeters, { id }));
}

function MeterBody(): ReactElement {
  const { id } = meterPane.useParams();
  return (
    <PaneChrome pane={meterPane} layout="flow">
      <MeterDetail id={id} />
    </PaneChrome>
  );
}
