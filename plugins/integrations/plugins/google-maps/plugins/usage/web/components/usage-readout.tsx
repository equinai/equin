import type { ReactElement } from "react";
import {
  DataView,
  defineDataView,
  type FieldDef,
} from "@plugins/primitives/plugins/data-view/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Meter } from "@plugins/primitives/plugins/css/plugins/meter/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import { useUsageReadout } from "../internal/use-usage-rows";
import {
  USAGE_STATES,
  type UsageRow,
  type UsageState,
} from "../internal/usage-rows";

// Marker scraped by codegen (data-views.generated.ts). Must live in web/**.
const MAPS_USAGE_VIEW = defineDataView("google-maps.usage");

const NO_ROWS: UsageRow[] = [];

const STATE_LABEL: Record<UsageState, string> = {
  ok: "Within budget",
  near: "Near allowance",
  "stepped-down": "Stepped down",
  billed: "Billed",
  stopped: "Stopped",
};
const STATE_VARIANT = {
  ok: "success",
  near: "attention",
  "stepped-down": "attention",
  billed: "failed",
  stopped: "failed",
} as const satisfies Record<UsageState, string>;

const FIELDS: FieldDef<UsageRow>[] = [
  {
    id: "label",
    label: "Call",
    type: "text",
    primary: true,
    value: (r) => r.label,
    cell: (r) => (
      <Stack gap="none">
        <Text variant="body" tone="strong" className="truncate">
          {r.label}
        </Text>
        <Text
          variant="caption"
          tone="muted"
          className="truncate"
          title={r.description}
        >
          {r.description}
        </Text>
      </Stack>
    ),
    width: "minmax(0,1fr)",
  },
  {
    id: "calls",
    label: "This month",
    type: "number",
    value: (r) => r.calls,
    cell: (r) => <UsageMeter row={r} />,
    sortable: true,
    width: "11rem",
  },
  {
    id: "state",
    label: "State",
    type: "enum",
    value: (r) => r.state,
    options: USAGE_STATES.map((s) => ({ value: s, label: STATE_LABEL[s] })),
    cell: (r) => (
      <Badge variant={STATE_VARIANT[r.state]}>{STATE_LABEL[r.state]}</Badge>
    ),
    drawnValue: (r) => r.state,
    filterable: true,
    width: "8rem",
  },
];

/**
 * The Google Maps usage pane: this month's Places calls per SKU against its
 * step-down line (Google's free allowance minus a margin, declared in
 * `PLACES_SKU_BUDGETS`), live, with when the month resets. A stepped-down SKU
 * is one its callers make a cheaper call in place of (the search drops
 * ratings, a place card its summary); a billed one went past the allowance.
 */
export function UsageReadout(): ReactElement {
  const readout = useUsageReadout();
  const rows = foldResource(readout, {
    loading: () => NO_ROWS,
    error: () => NO_ROWS,
    ready: (d) => d.rows,
  });
  const resets = foldResource(readout, {
    loading: () => null,
    error: () => null,
    ready: (d) => d.resetsAt,
  });
  const fmt = useDateFormatter();
  return (
    <Stack gap="md">
      <Text variant="caption" tone="muted">
        {resets === null
          ? "Places calls this month against Google's free allowance."
          : `Places calls this month against Google's free allowance · resets ${fmt.date(new Date(resets), { year: "never" })} (Pacific time). Near the allowance calls step down to a cheaper one; Autocomplete and Place Details Pro have none, so they are billed up to the overage budget (Settings → Config), then stop.`}
      </Text>
      <DataView<UsageRow>
        rows={rows}
        fields={FIELDS}
        rowKey={(r) => r.sku}
        storageKey={MAPS_USAGE_VIEW}
        views={["table", "list"]}
        defaultView="table"
        readiness={readout}
        emptyState="No Places calls are budgeted."
      />
    </Stack>
  );
}

/** Calls against the step-down line (else the allowance): a bar and the counts. */
function UsageMeter({ row }: { row: UsageRow }): ReactElement {
  const fraction = row.calls / (row.stepDownAt ?? row.allowance);
  return (
    <Stack gap="2xs">
      <Meter
        // A non-zero count always shows a sliver.
        value={row.calls > 0 ? Math.max(fraction, 0.015) : 0}
        label={
          row.stepDownAt === null
            ? "Calls this month, of the free allowance"
            : "Calls this month, of the step-down line"
        }
        tone={
          row.state === "billed" || row.state === "stopped"
            ? "destructive"
            : row.state === "ok"
              ? "default"
              : "warning"
        }
      />
      <Text variant="caption" tone="muted">
        {row.stepDownAt === null
          ? `${row.calls.toLocaleString()} / ${row.allowance.toLocaleString()} free`
          : `${row.calls.toLocaleString()} / ${row.stepDownAt.toLocaleString()} · free to ${row.allowance.toLocaleString()}`}
      </Text>
    </Stack>
  );
}
