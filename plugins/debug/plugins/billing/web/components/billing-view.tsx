import { useMemo, type ReactElement } from "react";
import {
  billingMeters,
  METER_KINDS,
  METER_SOURCES,
  METER_STATUSES,
  type MeterRow,
} from "@plugins/integrations/plugins/billing/core";
import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  DataView,
  defineDataView,
  type FieldDef,
} from "@plugins/primitives/plugins/data-view/web";
import type { LinkTarget } from "@plugins/primitives/plugins/link-gesture/core";
import { activationProps } from "@plugins/primitives/plugins/link-gesture/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Part } from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { useNow } from "@plugins/primitives/plugins/relative-time/web";
import {
  billingItems,
  formatDay,
  KIND_LABEL,
  readingText,
  SOURCE_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  summarize,
  type BillingItem,
} from "../internal/present";
import { MeterCell, SourceTag, sourceTagDrawn, WhenCell } from "./meter-cells";
import { AddCustomItemButton } from "./entry-dialog";

// Marker scraped by codegen (data-views.generated.ts). Its views — Needs
// attention (the default), All by provider, Subscriptions, Credits, Free
// tiers, Spend — are filters over the one collection, in
// `config/debug/billing/debug.billing.jsonc`.
const BILLING_VIEW = defineDataView("debug.billing");

const NO_ROWS: MeterRow[] = [];

/** How often the page re-reads its clock: a period ending moves a meter back to zero. */
const CLOCK_MS = 60_000;

/** The meters the page reads, at its clock. */
export function useBillingItems() {
  const result = useLive(billingMeters);
  // The clock to the minute: a period ending moves a meter back to zero.
  const minute = Math.floor(useNow(CLOCK_MS) / CLOCK_MS);
  const now = useMemo(() => new Date(minute * CLOCK_MS), [minute]);
  const rows = foldResource(result, {
    loading: () => NO_ROWS,
    error: () => NO_ROWS,
    ready: (r) => r,
  });
  const items = useMemo(() => billingItems(rows, now), [rows, now]);
  return { result, items, now };
}

/**
 * Debug → Subscriptions & quotas: the per-currency totals, then every meter
 * (`billing.meters`) as a DataView whose views slice it by what needs a look
 * and by kind. A pure consumer of the generic collection: it never names a
 * provider.
 */
export function BillingView({
  selectedId,
  linkTo,
}: {
  selectedId: string | undefined;
  linkTo: (id: string) => LinkTarget;
}): ReactElement {
  const { result, items, now } = useBillingItems();
  const dates = useDateFormatter();

  const providerOptions = useMemo(
    () =>
      [...new Set(items.map((i) => i.row.provider))]
        .sort()
        .map((p) => ({ value: p, label: p })),
    [items],
  );

  const fields = useMemo<FieldDef<BillingItem>[]>(
    () => [
      {
        id: "label",
        label: "Meter",
        type: "text",
        primary: true,
        value: (i) => i.row.label,
        sortable: true,
      },
      {
        id: "provider",
        label: "Provider",
        type: "enum",
        value: (i) => i.row.provider,
        options: providerOptions,
        filterable: true,
        groupable: true,
        width: "8rem",
      },
      {
        id: "kind",
        label: "Kind",
        type: "enum",
        value: (i) => i.row.kind,
        options: METER_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] })),
        filterable: true,
        groupable: true,
        visible: false,
      },
      {
        id: "status",
        label: "Status",
        type: "enum",
        value: (i) => i.status,
        options: METER_STATUSES.map((s) => ({
          value: s,
          label: STATUS_LABEL[s],
          variant: STATUS_TONE[s],
        })),
        cell: (i) =>
          i.status === "ok" ? null : (
            <Badge variant={STATUS_TONE[i.status]}>
              {STATUS_LABEL[i.status]}
            </Badge>
          ),
        drawnValue: (i) => i.status,
        filterable: true,
        groupable: true,
        width: "8rem",
      },
      {
        id: "reading",
        label: "Reading",
        type: "text",
        value: (i) =>
          i.state.kind === "reading" ? readingText(i.state.reading) : "",
        cell: (i) => <MeterCell item={i} />,
        sortable: false,
        filterable: false,
        width: "minmax(10rem,1.6fr)",
      },
      {
        id: "when",
        label: "Resets / renews",
        type: "text",
        value: () => "",
        cell: (i) => <WhenCell item={i} now={now} dates={dates} />,
        sortable: false,
        filterable: false,
        width: "9rem",
      },
      {
        id: "source",
        label: "Source",
        type: "enum",
        value: (i) => i.row.meter.source,
        options: METER_SOURCES.map((s) => ({
          value: s,
          label: SOURCE_LABEL[s],
        })),
        cell: (i) => <SourceTag item={i} />,
        drawnValue: sourceTagDrawn,
        filterable: true,
        width: "9rem",
      },
    ],
    [providerOptions, now, dates],
  );

  return (
    <Stack gap="md">
      <SummaryStrip
        items={items}
        ready={result.status === "ready"}
        now={now}
        linkTo={linkTo}
      />
      <Part.Full>
        <DataView<BillingItem>
          rows={items}
          fields={fields}
          rowKey={(i) => i.row.id}
          views={["list", "table"]}
          storageKey={BILLING_VIEW}
          readiness={result}
          selectedRowId={selectedId}
          rowActivation={(i) => linkTo(i.row.id)}
          searchAccessor={(i) =>
            `${i.row.label} ${i.row.provider} ${i.row.service} ${i.row.account}`
          }
          searchPlaceholder="Search meters, providers…"
          emptyState={({ viewId }) =>
            viewId === "needs-attention" ? (
              <>Nothing needs a look: every meter is within its limits.</>
            ) : (
              <>No meters of this kind yet.</>
            )
          }
        />
      </Part.Full>
    </Stack>
  );
}

/** The totals above the list: per currency, never converted. */
function SummaryStrip({
  items,
  ready,
  now,
  linkTo,
}: {
  items: BillingItem[];
  ready: boolean;
  now: Date;
  linkTo: (id: string) => LinkTarget;
}): ReactElement {
  const s = summarize(items, now);
  const worst = s.attention[0];
  const dates = useDateFormatter();
  // Not known yet is a state: the numbers wait for the read.
  const v = (text: string | null, none: string): string =>
    !ready ? "…" : (text ?? none);
  return (
    <Stack gap="sm">
      <Stack direction="row" gap="sm" align="center">
        <Text tone="muted">
          Every plan, credit and free tier equin runs on.
        </Text>
        <Fill />
        <AddCustomItemButton />
      </Stack>
      <Grid minCellWidth="12rem" gap="sm">
        <Stat
          label="Subscriptions / month"
          value={v(s.subscriptions, "None entered")}
          hint={
            s.nextRenewal === null
              ? null
              : `Next: ${s.nextRenewal.label} · ${formatDay(dates, s.nextRenewal.at, now)}`
          }
        />
        <Stat
          label="Credits left"
          value={v(s.credits, "None entered")}
          hint={
            s.creditCount === 0
              ? null
              : `${s.creditCount} balance${s.creditCount === 1 ? "" : "s"}`
          }
        />
        <Stat
          label="Pay-as-you-go, this period"
          value={v(s.spend, "None")}
          hint={null}
        />
        {worst === undefined ? (
          <Stat
            label="Need a look"
            value={ready ? "0" : "…"}
            hint={ready ? "All clear" : null}
          />
        ) : (
          <Part.Card>
            <StatBody
              label="Need a look"
              value={String(s.attention.length)}
              hint={s.attention.map((a) => a.row.label).join(", ")}
              atLimit={worst.status === "limit"}
            />
            <Button
              variant="outline"
              {...activationProps(linkTo(worst.row.id))}
            >
              Open {worst.row.label}
            </Button>
          </Part.Card>
        )}
      </Grid>
    </Stack>
  );
}

function Stat(props: {
  label: string;
  value: string;
  hint: string | null;
}): ReactElement {
  return (
    <Part.Card>
      <StatBody {...props} />
    </Part.Card>
  );
}

function StatBody({
  label,
  value,
  hint,
  atLimit,
}: {
  label: string;
  value: string;
  hint: string | null;
  /** A meter at its limit: the count reads as a failure. */
  atLimit?: boolean;
}): ReactElement {
  return (
    <Stack gap="2xs" align="start">
      <Text variant="caption" tone="muted">
        {label}
      </Text>
      <Text variant="heading" tone={atLimit ? "destructive" : "strong"}>
        {value}
      </Text>
      {hint !== null && (
        <Text variant="caption" tone="faint">
          {hint}
        </Text>
      )}
    </Stack>
  );
}
