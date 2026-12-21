import type { ReactElement } from "react";
import {
  DataView,
  defineDataView,
  fieldOverrides,
  liveDataSource,
} from "@plugins/primitives/plugins/data-view/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { RelativeTime } from "@plugins/primitives/plugins/relative-time/web";
import { privilegedNoted, type PrivilegedNotedRow } from "../../core";

// Marker scraped by codegen (data-views.generated.ts). Must live in web/**.
const NOTED = defineDataView("settings.privileged-access.noted");

// A bounded live window over privileged_noted, newest first; grouping by
// permission counts every kept row in SQL, not just the window's.
const notedSource = liveDataSource(privilegedNoted, {
  surface: NOTED,
  searchable: ["subject", "reason", "permission"],
});

const mono = (value: string): ReactElement => (
  <Text
    as="span"
    variant="caption"
    className="truncate font-mono"
    title={value}
  >
    {value}
  </Text>
);

const overrides = fieldOverrides(privilegedNoted, {
  at: { cell: (r) => <RelativeTime date={r.at} />, width: "7rem" },
  permission: { cell: (r) => mono(r.permission), width: "minmax(0,12rem)" },
  subject: { cell: (r) => mono(r.subject), width: "minmax(0,1fr)" },
  reason: { width: "minmax(0,1fr)" },
  checkout: { cell: (r) => mono(r.checkout), width: "minmax(0,10rem)" },
});

/**
 * Settings → Privileged access, the Noted log: every guard bypass an agent
 * used, grouped by guard with counts.
 */
export function NotedView(): ReactElement {
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Text as="h2" variant="heading">
          Guard bypasses
        </Text>
        <Text as="p" variant="caption" tone="muted">
          Each time an agent let one call through a guard on its own word (
          <code>guard bypass</code> with a reason, then the call). Nobody was
          asked. A guard bypassed often is a guard that is often wrong. Kept 90
          days.
        </Text>
      </Stack>
      <DataView<PrivilegedNotedRow>
        overrides={overrides}
        source={notedSource}
        views={["table", "list"]}
        defaultView="table"
        emptyState="No agent has bypassed a guard"
      />
    </Stack>
  );
}
